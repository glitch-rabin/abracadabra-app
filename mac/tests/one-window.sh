#!/bin/zsh
# Checks an app icon from the outside, the way you use it:
#   1. opening it twice leaves ONE new window on the screen, not two
#   2. after hiding it, opening it again brings that same window back, in front
# Usage: zsh mac/tests/one-window.sh /path/to/Some.app /path/to/windows-helper
# It quits whatever owns the window when it is done.
APP="$1"
W="$2"
failed=0

ids() { "$W" list | awk '{print $1}' | sort; }
fresh() { comm -13 <(print -r -- "$before") <(ids); }   # windows that were not there before
count() { fresh | grep -c . }
pause() { sleep 0.25; }

before="$(ids)"

open -g "$APP"
for i in {1..40}; do [ "$(count)" -ge 1 ] && break; pause; done
open -g "$APP"
for i in {1..14}; do pause; done   # give a second window the time to show up, if one is coming

n="$(count)"
if [ "$n" = "1" ]; then
  echo "  ok    opening it twice leaves one window"
else
  echo "  FAIL  opening it twice leaves one window (found $n new windows)"
  failed=1
fi

first="$(fresh | head -1)"
owner="$("$W" list | awk -v id="$first" '$1 == id {print $2}')"

if [ -n "$owner" ]; then
  "$W" hide "$owner"
  for i in {1..20}; do [ "$(count)" = "0" ] && break; pause; done
  if [ "$(count)" != "0" ]; then echo "  (could not hide the app to set up the next check)"; fi

  open "$APP"
  for i in {1..24}; do [ "$(count)" -ge 1 ] && break; pause; done
  for i in {1..8}; do pause; done
  back="$(fresh | tr '\n' ' ' | sed 's/ $//')"
  if [ "$back" = "$first" ]; then
    echo "  ok    opening it again brings the same window back"
  else
    echo "  FAIL  opening it again brings the same window back (was window $first, now on screen: ${back:-none})"
    failed=1
  fi
  if [ "$("$W" front)" = "$owner" ]; then
    echo "  ok    and it comes to the front"
  else
    echo "  FAIL  and it comes to the front"
    failed=1
  fi
  "$W" quit "$owner"
else
  echo "  FAIL  no new window showed up at all"
  failed=1
fi

exit $failed
