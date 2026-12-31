#!/bin/zsh
# Builds and runs the checks for the Mac window.
#   zsh mac/tests/run.sh         the checks inside the window (nothing shows on your screen)
#   zsh mac/tests/run.sh icon    also the check from the outside: a test copy of the app icon is
#                                opened twice (a small test window shows for a few seconds)
set -e
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
BUILD="$HERE/build"
mkdir -p "$BUILD"
export NODE="$(command -v node)"
export PAGE_SERVER="$HERE/mac/tests/page-server.mjs"

echo "building the checks..."
if [[ -z "$ONLY" ]]; then
  swiftc -D APP_CONTROL_TESTS -parse-as-library "$HERE/server/integrations/AppControl.swift" \
    "$HERE/server/tests/AppControlTests.swift" -o "$BUILD/app-control-tests"
  "$BUILD/app-control-tests"
fi
zsh "$HERE/mac/build-thumbnail.sh"
swiftc -parse-as-library "$HERE/mac/Shell.swift" "$HERE/mac/OwnServer.swift" "$HERE/mac/Dictation.swift" "$HERE/mac/MoveIn.swift" "$HERE/mac/tests/Tests.swift" -o "$BUILD/shell-tests"
"$BUILD/shell-tests"

[ "$1" = "icon" ] || exit 0

echo
echo "the app icon, from the outside"
swiftc "$HERE/mac/tests/windows.swift" -o "$BUILD/windows"
PORT=47$(( RANDOM % 90 + 10 ))
"$NODE" "$PAGE_SERVER" "$PORT" >/dev/null &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
TEST_APP="$BUILD/abracadabra window check.app"
zsh "$HERE/mac/build.sh" "$TEST_APP" "abracadabra window check" "ai.abracadabr.check" "http://127.0.0.1:$PORT/" "" >/dev/null
zsh "$HERE/mac/tests/one-window.sh" "$TEST_APP" "$BUILD/windows"
