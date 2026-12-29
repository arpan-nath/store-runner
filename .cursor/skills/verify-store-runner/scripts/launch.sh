#!/usr/bin/env bash
# Start MySQL (if needed), backend, and frontend for verification.
# Usage: launch.sh
# Keeps servers in tmux sessions named by this script. Does not kill processes it did not start.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
RUN_DIR="${VERIFY_RUN_DIR:-$ROOT/.verify-run}"
BACKEND_PORT="${SERVER_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"
BACKEND_SESSION="store-runner-verify-backend"
FRONTEND_SESSION="store-runner-verify-frontend"
TMUX_CONF="/exec-daemon/tmux.portal.conf"
mkdir -p "$RUN_DIR"

tmux_cmd() {
  if [ -f "$TMUX_CONF" ]; then
    tmux -f "$TMUX_CONF" "$@"
  else
    tmux "$@"
  fi
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "missing command: $1" >&2
    exit 1
  }
}

need_cmd java
need_cmd node
need_cmd npm
need_cmd mysql
need_cmd curl
need_cmd tmux

if ! mysqladmin ping -h 127.0.0.1 -u root --silent >/dev/null 2>&1; then
  if command -v service >/dev/null 2>&1; then
    sudo service mysql start || true
  fi
fi

if [ -d /var/run/mysqld ] && [ ! -x /var/run/mysqld ]; then
  sudo chmod 755 /var/run/mysqld || true
fi

mysql -h 127.0.0.1 -u root -e "CREATE DATABASE IF NOT EXISTS store_runner CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" \
  || sudo mysql -e "CREATE DATABASE IF NOT EXISTS store_runner CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

if curl -sf "http://127.0.0.1:${BACKEND_PORT}/api/v1/health" >/dev/null 2>&1; then
  echo "backend already answering on :${BACKEND_PORT}; refusing to start a second instance" >&2
  exit 1
fi
if curl -sf "http://localhost:${FRONTEND_PORT}" >/dev/null 2>&1; then
  echo "frontend already answering on :${FRONTEND_PORT}; refusing to start a second instance" >&2
  exit 1
fi

if [ ! -d "$ROOT/frontend/node_modules" ]; then
  (cd "$ROOT/frontend" && npm ci)
fi

tmux_cmd has-session -t "=$BACKEND_SESSION" 2>/dev/null && tmux_cmd kill-session -t "$BACKEND_SESSION"
tmux_cmd has-session -t "=$FRONTEND_SESSION" 2>/dev/null && tmux_cmd kill-session -t "$FRONTEND_SESSION"

tmux_cmd new-session -d -s "$BACKEND_SESSION" -c "$ROOT/backend" -- bash -lc \
  "SERVER_PORT=${BACKEND_PORT} ./mvnw -q spring-boot:run >'${RUN_DIR}/backend.log' 2>&1"
tmux_cmd new-session -d -s "$FRONTEND_SESSION" -c "$ROOT/frontend" -- bash -lc \
  "NEXT_PUBLIC_API_URL=http://localhost:${BACKEND_PORT} NEXT_PUBLIC_WS_URL=ws://localhost:${BACKEND_PORT}/ws npx next dev --hostname localhost --port ${FRONTEND_PORT} >'${RUN_DIR}/frontend.log' 2>&1"

echo "$BACKEND_SESSION" >"$RUN_DIR/backend.session"
echo "$FRONTEND_SESSION" >"$RUN_DIR/frontend.session"

echo "waiting for backend health and frontend..."
for _ in $(seq 1 90); do
  backend_ok=0
  frontend_ok=0
  curl -sf "http://127.0.0.1:${BACKEND_PORT}/api/v1/health" >/dev/null 2>&1 && backend_ok=1
  curl -sf "http://localhost:${FRONTEND_PORT}/login" >/dev/null 2>&1 && frontend_ok=1
  if [ "$backend_ok" = 1 ] && [ "$frontend_ok" = 1 ]; then
    echo "ready backend=http://localhost:${BACKEND_PORT} frontend=http://localhost:${FRONTEND_PORT}"
    echo "logs: $RUN_DIR/backend.log $RUN_DIR/frontend.log"
    exit 0
  fi
  sleep 2
done

echo "launch timed out; see $RUN_DIR/*.log" >&2
exit 1
