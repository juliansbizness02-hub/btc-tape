#!/usr/bin/env bash
# Copy one file onto origin's `data` branch, leaving sibling files alone.
# Usage: scripts/push_data_file.sh LOCAL_PATH DEST_NAME
# Never force-pushes. No-ops (exit 0) when the file is unchanged.
# Retries once if a sibling publisher landed a commit first.
set -uo pipefail
SRC="${1:?local file}"
NAME="${2:?dest name}"
REPO_URL="${REPO_URL:-https://github.com/juliansbizness02-hub/btc-tape.git}"
if [ ! -f "$SRC" ]; then
  echo "missing $SRC" >&2
  exit 1
fi

publish_once() {
  local T="$1"
  rm -rf "$T/repo"
  if ! git clone -q --depth 1 --branch data "$REPO_URL" "$T/repo" 2>/dev/null; then
    mkdir -p "$T/repo"
    ( cd "$T/repo" && git init -q -b data )
  fi
  cp "$SRC" "$T/repo/$NAME"
  (
    cd "$T/repo"
    git add "$NAME"
    if git diff --cached --quiet; then
      exit 0
    fi
    git -c user.name=tapeline-bot -c user.email=tapeline-bot@users.noreply.github.com commit -qm "$NAME $(date -u +%FT%TZ)"
    git push -q "$REPO_URL" HEAD:data
  )
}

T="$(mktemp -d)"
cleanup() { rm -rf "$T"; }
trap cleanup EXIT
if publish_once "$T"; then
  exit 0
fi
sleep 2
publish_once "$T"
