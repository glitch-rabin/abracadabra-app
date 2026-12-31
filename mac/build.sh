#!/bin/zsh
# Builds the Mac app: a real app with one window of its own that shows a page.
# Usage: zsh mac/build.sh OUT.app NAME BUNDLE_ID PAGE_ADDRESS START_COMMAND [PASS_FILE]
#   START_COMMAND runs when the page cannot be reached (it should start the server). May be "".
#   PASS_FILE: the file in the data folder that only its owner can read ("pass"). The window signs itself in with
#   it. Only the file's place goes into the app, never what is in it.
# It needs the Swift compiler that comes with Xcode. scripts/install-mac.sh calls this.
set -e

HERE="$(cd "$(dirname "$0")/.." && pwd)"
APP="$1"
NAME="$2"
ID="$3"
ADDRESS="$4"
START="$5"
PASS="$6"
EXE="${NAME// /-}"
PLIST="$APP/Contents/Info.plist"

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# The local service runs this small helper only for scoped Mac controls.
# Build for the current Mac even when the checkout contains an older build.
mkdir -p "$HERE/build"
swiftc -O -parse-as-library -target "$(uname -m)-apple-macos14.0" \
  "$HERE/server/integrations/AppControl.swift" -o "$HERE/build/app-control"
chmod 700 "$HERE/build/app-control"
zsh "$HERE/mac/build-thumbnail.sh"

swiftc -O -parse-as-library -target "$(uname -m)-apple-macos14.0" \
  "$HERE/mac/Shell.swift" "$HERE/mac/OwnServer.swift" "$HERE/mac/Dictation.swift" "$HERE/mac/Alerts.swift" "$HERE/mac/MoveIn.swift" "$HERE/mac/App.swift" -o "$APP/Contents/MacOS/$EXE"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundleShortVersionString</key><string>0.1</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSMicrophoneUsageDescription</key><string>Abracadabra uses the microphone only while you dictate a draft.</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>Abracadabra transcribes speech on this Mac so you can review your draft before sending.</string>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
EOF
# plutil takes care of any character that would otherwise break the file.
plutil -replace CFBundleName -string "$NAME" "$PLIST"
plutil -replace CFBundleDisplayName -string "$NAME" "$PLIST"
plutil -replace CFBundleIdentifier -string "$ID" "$PLIST"
plutil -replace CFBundleExecutable -string "$EXE" "$PLIST"
plutil -replace AbracadabraURL -string "$ADDRESS" "$PLIST"
plutil -replace AbracadabraStart -string "$START" "$PLIST"
plutil -replace AbracadabraPass -string "$PASS" "$PLIST"

# The icon: web/icon.svg with the margin every Mac icon has. If this Mac cannot convert it, the app gets a plain icon.
ICONS="$(mktemp -d)"
if cp "$HERE/mac/icon.png" "$ICONS/icon.png" 2>/dev/null; then
  SET="$ICONS/icon.iconset"
  mkdir -p "$SET"
  for size in 16 32 128 256 512; do
    sips -z $size $size "$ICONS/icon.png" --out "$SET/icon_${size}x${size}.png" >/dev/null 2>&1
    sips -z $((size * 2)) $((size * 2)) "$ICONS/icon.png" --out "$SET/icon_${size}x${size}@2x.png" >/dev/null 2>&1
  done
  iconutil -c icns "$SET" -o "$APP/Contents/Resources/icon.icns" >/dev/null 2>&1 || true
fi

# Sign it for this Mac only (no account, nothing leaves the machine). macOS wants this for things like alerts.
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
touch "$APP"
echo "built $APP"
