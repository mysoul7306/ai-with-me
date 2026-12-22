#!/usr/bin/env bash
# Common launcher for ai-with-me, used by the macOS LaunchAgent (.app
# wrapper) and the Linux systemd unit. Bun is chosen in this order:
#   1) $AWM_BUN   absolute path recorded by install.sh (non-mise installs)
#   2) mise       `mise which bun`, so mise upgrades need no reinstall
#   3) PATH       plain `bun`
set -uo pipefail

if [ -z "${HOME:-}" ]; then
  HOME="$(cd ~ 2>/dev/null && pwd || echo "/")"
  export HOME
fi
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

MISE=""
for m in "$HOME/.local/bin/mise" /opt/homebrew/bin/mise /usr/local/bin/mise; do
  if [ -x "$m" ]; then MISE="$m"; break; fi
done

# Activate mise so tools it manages (bun, an AI CLI, the node an npm-installed
# CLI runs on) resolve on PATH. Its activation script is not written for `set -u`.
if [ -n "$MISE" ]; then
  set +u
  eval "$("$MISE" activate bash 2>/dev/null)" || true
  set -u
fi

BUN=""
if [ -n "${AWM_BUN:-}" ] && [ -x "$AWM_BUN" ]; then
  BUN="$AWM_BUN"
elif [ -n "${AWM_BUN:-}" ]; then
  echo "[launcher] AWM_BUN=$AWM_BUN is not executable; falling back to mise/PATH" >&2
fi
if [ -z "$BUN" ] && [ -n "$MISE" ]; then
  BUN="$("$MISE" which bun 2>/dev/null || true)"
fi
if [ -z "$BUN" ]; then
  BUN="$(command -v bun 2>/dev/null || true)"
fi
if [ -z "$BUN" ] || [ ! -x "$BUN" ]; then
  echo "[launcher] bun not found (checked AWM_BUN, mise, PATH=$PATH). Re-run scripts/install.sh." >&2
  exit 127
fi

cd "$SRC_DIR" || exit 1
exec "$BUN" "$SRC_DIR/server.js"
