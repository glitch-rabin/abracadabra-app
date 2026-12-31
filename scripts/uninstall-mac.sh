#!/bin/zsh
# Undoes scripts/install-mac.sh: abracadabra stops starting by itself, and the login item and the app go to the
# Trash. What another copy of abracadabra installed is left alone. Your data folder is not touched: ~/.abracadabra,
# or ~/.crosstalk on a Mac that used the app under its old name. The steps are in scripts/install-rules.mjs.
HERE="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(whence -p node)"
if [ -z "$NODE" ] || ! "$NODE" -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)'; then
  echo "This needs Node 22 or newer, as the app does. Get it at https://nodejs.org and run this again."
  exit 1
fi
exec "$NODE" "$HERE/scripts/install-rules.mjs" uninstall "$NODE"
