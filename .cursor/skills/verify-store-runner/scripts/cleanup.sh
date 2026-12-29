#!/usr/bin/env bash
# Stop only the tmux sessions this verification run started. Keep proof artifacts.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
RUN_DIR="${VERIFY_RUN_DIR:-$ROOT/.verify-run}"
TMUX_CONF="/exec-daemon/tmux.portal.conf"

tmux_cmd() {
  if [ -f "$TMUX_CONF" ]; then
    tmux -f "$TMUX_CONF" "$@"
  else
    tmux "$@"
  fi
}

stop_session() {
  local file="$1"
  [ -f "$file" ] || return 0
  local session
  session="$(cat "$file")"
  if [ -n "$session" ] && tmux_cmd has-session -t "=$session" 2>/dev/null; then
    tmux_cmd kill-session -t "$session"
  fi
  rm -f "$file"
}

stop_session "$RUN_DIR/frontend.session"
stop_session "$RUN_DIR/backend.session"
echo "cleanup: stopped verification sessions; artifacts kept"
