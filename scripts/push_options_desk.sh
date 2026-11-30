#!/usr/bin/env bash
# Fetch public quotes + sanitized local ledger, publish options-desk.json to the data branch.
# Usage:
#   scripts/push_options_desk.sh          # one shot
#   scripts/push_options_desk.sh loop     # 90s in Mon–Fri 6:00–12:55 PT, idle otherwise
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
PIDFILE="${PIDFILE:-/tmp/options-desk-push.pid}"

seconds_until_next_window() {
  python3 - << 'PY'
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
PT = ZoneInfo("America/Los_Angeles")
now = datetime.now(PT)
start = now.replace(hour=6, minute=0, second=0, microsecond=0)
t = start
if now >= t:
    t = t + timedelta(days=1)
while t.weekday() >= 5:
    t += timedelta(days=1)
delta = (t - now).total_seconds()
# wake a couple of minutes early
print(max(60, int(delta - 120)))
PY
}

in_window() {
  python3 - << 'PY'
from datetime import datetime
from zoneinfo import ZoneInfo
now = datetime.now(ZoneInfo("America/Los_Angeles"))
mins = now.hour * 60 + now.minute
ok = now.weekday() < 5 and (6 * 60) <= mins <= (12 * 60 + 55)
raise SystemExit(0 if ok else 1)
PY
}

run_once() {
  T="$(mktemp -d)"
  if ! python3 "$HERE/scripts/fetch_options_desk.py" "$T/options-desk.json"; then
    rm -rf "$T"
    return 1
  fi
  "$HERE/scripts/push_data_file.sh" "$T/options-desk.json" options-desk.json
  RC=$?
  rm -rf "$T"
  return $RC
}

if [ "${1:-}" = "loop" ]; then
  echo $$ > "$PIDFILE"
  trap 'rm -f "$PIDFILE"; exit 0' INT TERM
  while true; do
    run_once || true
    if in_window; then
      sleep 90
    else
      # Idle until the next weekday 6:00 AM PT window (minus 2 minutes).
      sleep "$(seconds_until_next_window)"
    fi
  done
else
  run_once
fi
