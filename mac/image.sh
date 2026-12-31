#!/bin/zsh
# Puts a built app in the disk image people download, with the window they see when they open it.
#   zsh mac/image.sh SOME.app OUT.dmg [NODE]
# The window: mac/image-window.mjs. The picture behind it: mac/image-window.png.
set -e
set -o pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$1"; DMG="$2"; NODE="${3:-node}"
[[ -d "$APP" && -n "$DMG" ]] || { echo "Usage: zsh mac/image.sh SOME.app OUT.dmg [NODE]" >&2; exit 1; }
NAME="${APP:t:r}"
WORK="$(mktemp -d /private/tmp/abracadabra.XXXXXX)" # its place ends up in what Finder reads: nothing of yours in it
DISK=""
done_with() { [[ -z "$DISK" ]] || hdiutil detach -quiet -force "$DISK" || true; rm -rf "$WORK"; }
trap done_with EXIT

mkdir -p "$WORK/image/.background"
ditto "$APP" "$WORK/image/${APP:t}"
ln -s /Applications "$WORK/image/Applications"
# One picture for every screen: the whole one for a sharp screen, half of it for an ordinary one.
sips -s format tiff -s dpiWidth 144 -s dpiHeight 144 "$HERE/image-window.png" --out "$WORK/sharp.tiff" >/dev/null
sips -s format tiff -s dpiWidth 72 -s dpiHeight 72 -z 430 680 "$HERE/image-window.png" --out "$WORK/plain.tiff" >/dev/null
tiffutil -cathidpicheck "$WORK/plain.tiff" "$WORK/sharp.tiff" -out "$WORK/image/.background/window.tiff" >/dev/null 2>&1
[[ -f "$APP/Contents/Resources/icon.icns" ]] && cp "$APP/Contents/Resources/icon.icns" "$WORK/image/.VolumeIcon.icns"

hdiutil create -quiet -volname "$NAME" -srcfolder "$WORK/image" -fs APFS -format UDRW "$WORK/open.dmg"
MOUNTED="$(hdiutil attach -nobrowse -noautoopen -readwrite "$WORK/open.dmg" | grep "/Volumes/")"
VOLUME="/Volumes/${MOUNTED#*/Volumes/}"
DISK="$VOLUME"
clang -fobjc-arc -framework Foundation -framework CoreServices "$HERE/image-window.m" -o "$WORK/pointer"
"$NODE" "$HERE/image-window.mjs" "$VOLUME" "${APP:t}" "$WORK/pointer"
# "This volume has an icon of its own": one bit in what Finder keeps about the folder.
[[ -f "$VOLUME/.VolumeIcon.icns" ]] && xattr -wx com.apple.FinderInfo "0000000000000000040000000000000000000000000000000000000000000000" "$VOLUME"
sync
hdiutil detach -quiet "$VOLUME"
DISK=""
hdiutil convert -quiet -ov "$WORK/open.dmg" -format ULFO -o "$DMG"
