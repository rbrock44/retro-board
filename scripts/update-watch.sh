#!/bin/sh
# One-click updates. The retro-board-update systemd timer (./launch.sh update-button) runs this every minute:
# it asks the app whether an admin pressed Update Now and, if so, runs ./launch.sh update and reports how it went.
# The app never runs anything on this computer: it can only ask, and this decides.
# Plain POSIX sh, like launch.sh.
# The update's git pull can rewrite this very file, and sh reads a script as it goes: run from a copy
if [ -z "${RB_WATCH_DIR:-}" ]; then
  dir=$(cd "$(dirname "$0")/.." && pwd) || exit 1
  copy=$(mktemp) || exit 1
  cp "$0" "$copy"
  RB_WATCH_DIR=$dir RB_WATCH_COPY=$copy exec sh "$copy"
fi
trap 'rm -f "$RB_WATCH_COPY"' EXIT
cd "$RB_WATCH_DIR" || exit 1
cli() { docker compose exec -T app node dist/cli.js update-request "$@"; }

# A report the app couldn't take last time (it was restarting, or the new version didn't start): send it first
if [ -f .update-result ]; then
  r=$(head -n 1 .update-result)
  tail -n +2 .update-result | cli done "$r" >/dev/null 2>&1 && rm -f .update-result
fi

want=$(cli take 2>/dev/null) || exit 0
[ "$want" = update ] || exit 0

# the whole run is kept in update.log; the app gets its last lines if it fails
echo "Update Now, $(date)" > update.log
if sh ./launch.sh update </dev/null >>update.log 2>&1; then r=ok; else r=failed; fi
{ echo "$r"; tail -n 60 update.log; } > .update-result

# the new version takes a moment to answer
i=0
until tail -n +2 .update-result | cli done "$r" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -gt 20 ] && exit 0 # still down: the next run sends it
  sleep 6
done
rm -f .update-result
