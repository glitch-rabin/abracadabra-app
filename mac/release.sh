#!/bin/zsh
# Makes the app people download: one app that carries everything it needs (the window, the server and the Node that
# runs it), in a disk image. Nobody needs a Terminal, Node or npm for it. Claude's and Codex's programs are not in it:
# the app fetches the ones you pick, from their makers (server/programs.mjs).
#
#   zsh mac/release.sh OUT_FOLDER
#
# It makes OUT_FOLDER/abracadabra.dmg (on an Intel Mac: abracadabra-intel.dmg) and a file with its fingerprint. It publishes nothing. The name holds no
# version: the page's download button names the file, and always gets the one of the newest release.
#
# As it is, the app is signed for trying out on this Mac only. Another Mac refuses it at first. For one that opens
# everywhere, Apple has to know who made it and has to have looked at it:
#   SIGN_AS         the name of your "Developer ID Application" certificate, as in your Keychain
#   NOTARY_PROFILE  the name you gave your Apple sign-in with: xcrun notarytool store-credentials NAME
# Give both or none. The app and the disk image are then signed, sent to Apple, and carry Apple's yes with them.
#
#   NODE_FILE       the Node to put in (default: the one in your PATH). It has to be the Node project's own build.
#   APP_ID          the app's id (default: ai.abracadabr.mac)
set -e
set -o pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
[[ -n "$1" ]] || { echo "Usage: zsh mac/release.sh OUT_FOLDER" >&2; exit 1; }
if [[ -n "$SIGN_AS" && -z "$NOTARY_PROFILE" ]] || [[ -z "$SIGN_AS" && -n "$NOTARY_PROFILE" ]]; then
  echo "Give SIGN_AS and NOTARY_PROFILE both, or none: an app that is signed and not looked at by Apple is refused too." >&2
  exit 1
fi
mkdir -p "$1"
OUT="$(cd "$1" && pwd)"
NAME="abracadabra"
VERSION="$(plutil -extract version raw -o - "$HERE/package.json")"
ARCH="$(uname -m)"
DMG="$OUT/$NAME.dmg"
[[ "$ARCH" == "arm64" ]] || DMG="$OUT/$NAME-intel.dmg"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/image/$NAME.app"
IN="$APP/Contents"

# The Node that goes in: the project's own, for this kind of Mac, one the app works with, and with its licence.
NODE_FILE="$(realpath "${NODE_FILE:-$(command -v node)}")"
NODE_LICENSE="$(dirname "$NODE_FILE")/../LICENSE"
codesign --verify --strict -R '=anchor apple generic and certificate leaf[subject.OU] = "HX7739G8FX"' "$NODE_FILE" 2>/dev/null || { echo "$NODE_FILE is not the Node project's own build. Get it from nodejs.org and name it in NODE_FILE." >&2; exit 1; }
[[ " $(lipo -archs "$NODE_FILE") " == *" $ARCH "* ]] || { echo "$NODE_FILE is not for this kind of Mac ($ARCH)." >&2; exit 1; }
[[ "$("$NODE_FILE" -p 'Number(process.versions.node.split(".")[0]) >= 22')" == "true" ]] || { echo "The app needs Node 22 or newer." >&2; exit 1; }
[[ -f "$NODE_LICENSE" ]] || { echo "Node's LICENSE file has to be beside its bin folder: it goes into the app with it." >&2; exit 1; }

echo "building the window"
mkdir -p "$WORK/image"
zsh "$HERE/mac/build.sh" "$APP" "$NAME" "${APP_ID:-ai.abracadabr.mac}" "http://127.0.0.1:4700/" "" "" >/dev/null
PLIST="$IN/Info.plist"
plutil -replace AbracadabraCarriesServer -bool true "$PLIST"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$PLIST"
plutil -replace CFBundleVersion -string "$VERSION" "$PLIST"
plutil -replace LSApplicationCategoryType -string "public.app-category.developer-tools" "$PLIST"
# The Mac asks before a program reads these folders. It says who wants to: this app, for the agents it starts.
for place in Documents Desktop Downloads; do
  plutil -replace "NS${place}FolderUsageDescription" -string "Your agents work in the project folders you pick. Say yes if one of them is in $place." "$PLIST"
done
plutil -replace NSAppleEventsUsageDescription -string "Abracadabra asks other apps only for what you tell it to, such as a folder window or a control you switched on." "$PLIST"

echo "putting the server in"
mkdir -p "$IN/Helpers" "$IN/Resources/app/build"
cp "$NODE_FILE" "$IN/Helpers/node"
chmod 755 "$IN/Helpers/node"
cp "$NODE_LICENSE" "$IN/Resources/Node-LICENSE.txt"
cp "$HERE/LICENSE" "$IN/Resources/LICENSE.txt"
for part in package.json package-lock.json LICENSE; do cp "$HERE/$part" "$IN/Resources/app/$part"; done
for part in bin server web; do
  (cd "$HERE" && find "$part" -type f ! -path "server/tests/*" ! -name ".DS_Store" ! -name "*.swift" -print0 | tar --null --no-xattrs --no-mac-metadata -cf - -T -) | tar -xf - -C "$IN/Resources/app"
done
for helper in app-control thumbnail; do cp "$HERE/build/$helper" "$IN/Resources/app/build/$helper"; done
chmod 755 "$IN/Resources/app/build/"*
xattr -cr "$APP"

# From the inside out: what is signed last vouches for everything in it.
AS="${SIGN_AS:--}"
STAMP=(--timestamp=none)
[[ -n "$SIGN_AS" ]] && STAMP=(--timestamp)
sign() { codesign --force --options runtime $STAMP --sign "$AS" "$@" 2>/dev/null || { echo "Could not sign ${@[-1]}." >&2; exit 1; }; }
sign --entitlements "$HERE/mac/node.entitlements" "$IN/Helpers/node"
for helper in app-control thumbnail; do sign "$IN/Resources/app/build/$helper"; done
sign --entitlements "$HERE/mac/app.entitlements" "$APP"
codesign --verify --deep --strict "$APP"

look() { # send a file to Apple, and wait for the answer
  local said
  said="$(xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --wait --output-format json)"
  [[ "$(print -r -- "$said" | plutil -extract status raw -o - -)" == "Accepted" ]] || { echo "Apple did not accept it: $said" >&2; exit 1; }
}
if [[ -n "$SIGN_AS" ]]; then
  echo "waiting for Apple to look at the app (this takes a few minutes)"
  ditto -c -k --keepParent "$APP" "$WORK/app.zip"
  look "$WORK/app.zip"
  xcrun stapler staple -q "$APP"
fi

echo "making the disk image"
zsh "$HERE/mac/image.sh" "$APP" "$DMG" "$NODE_FILE"
if [[ -n "$SIGN_AS" ]]; then
  codesign --force --timestamp --sign "$SIGN_AS" "$DMG"
  look "$DMG"
  xcrun stapler staple -q "$DMG"
  spctl --assess --type open --context context:primary-signature "$DMG"
fi
(cd "$OUT" && shasum -a 256 "${DMG:t}" > "${DMG:t}.sha256")
echo "made $DMG (version $VERSION, $(du -h "$DMG" | cut -f1 | tr -d ' '))"
[[ -n "$SIGN_AS" ]] || echo "It is for trying out on this Mac only: it is not signed for others (see the top of mac/release.sh)."
