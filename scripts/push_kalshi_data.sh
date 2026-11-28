#!/usr/bin/env bash
# Fetch PUBLIC Kalshi data (no auth) and publish kalshi.json to the `data` branch as one fresh commit.
# Uses whatever git credentials the machine already has for this repo. No Kalshi credentials involved.
# Usage: scripts/push_kalshi_data.sh [loop_seconds]
set -u
REPO_URL="${REPO_URL:-https://github.com/juliansbizness02-hub/btc-tape.git}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
run_once() {
  T="$(mktemp -d)"; python3 "$HERE/scripts/fetch_kalshi.py" "$T/kalshi.json" 2>/dev/null || { rm -rf "$T"; return 1; }
  ( cd "$T" && git init -q -b data && git add kalshi.json \
    && git -c user.name=tapeline-bot -c user.email=tapeline-bot@users.noreply.github.com commit -qm "kalshi data $(date -u +%FT%TZ)" \
    && git push -qf "$REPO_URL" data 2>/dev/null )
  RC=$?; rm -rf "$T"; return $RC
}
if [ "${1:-}" ]; then while true; do run_once; sleep "$1"; done; else run_once; fi
