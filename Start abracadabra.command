#!/bin/zsh
# Double-click this file to start abracadabra and open it in your browser.
# If it is already running, this only opens it.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo "abracadabra needs Node 22 or newer, and no 'node' was found. Get it at https://nodejs.org and open this file again."
  read -r "?Press Return to close."
  exit 1
fi
exec node bin/abracadabra.mjs
