#!/bin/zsh
# Makes abracadabra start by itself when you log in, and builds the abracadabra app: a real Mac app with one
# window of its own. Safe to run again: it replaces what it made before, and nothing that is another copy's.
# It looks first, and stops before it changes anything when something is in the way. What it looks at and what it
# does is in scripts/install-rules.mjs. Undo everything with scripts/uninstall-mac.sh.
HERE="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(whence -p node)"
if [ -z "$NODE" ] || ! "$NODE" -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)'; then
  echo "abracadabra needs Node 22 or newer. Get it at https://nodejs.org and run this again."
  exit 1
fi
exec "$NODE" "$HERE/scripts/install-rules.mjs" install "$NODE"
