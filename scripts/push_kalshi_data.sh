#!/usr/bin/env bash
# Fetch PUBLIC Kalshi data (no auth) and publish kalshi.json to the `data` branch.
# Leaves sibling files (e.g. options-desk.json) in place. No Kalshi credentials involved.
# Usage: scripts/push_kalshi_data.sh [loop_seconds]
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
run_once() {
  T="$(mktemp -d)"
  if ! python3 "$HERE/scripts/fetch_kalshi.py" "$T/kalshi.json" 2>/dev/null; then
    rm -rf "$T"
    return 1
  fi
  "$HERE/scripts/push_data_file.sh" "$T/kalshi.json" kalshi.json
  RC=$?
  rm -rf "$T"
  return $RC
}
if [ "${1:-}" ]; then while true; do run_once; sleep "$1"; done; else run_once; fi
