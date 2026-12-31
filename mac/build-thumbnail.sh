#!/bin/zsh
# Build the same preview helper for app installs and local WebKit checks.
set -e
HERE="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$HERE/build"
swiftc -O -target "$(uname -m)-apple-macos14.0" "$HERE/server/Thumbnail.swift" -o "$HERE/build/thumbnail"
chmod 700 "$HERE/build/thumbnail"
