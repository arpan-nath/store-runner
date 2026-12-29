#!/usr/bin/env bash
# Read-only check: is this instance worth driving?
set -euo pipefail

BACKEND_PORT="${SERVER_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"

fail() { echo "doctor: $*" >&2; exit 1; }

health="$(curl -sf "http://127.0.0.1:${BACKEND_PORT}/api/v1/health" || true)"
[ -n "$health" ] || fail "backend health missing on :${BACKEND_PORT}"
echo "health: $health"

stores="$(curl -sf "http://127.0.0.1:${BACKEND_PORT}/api/v1/stores" || true)"
echo "$stores" | grep -q 'MTL-01' || fail "seed store MTL-01 missing: $stores"
echo "stores: ok"

login_html="$(curl -sf "http://localhost:${FRONTEND_PORT}/login" || true)"
echo "$login_html" | grep -qi 'Store Runner\|Connexion\|login' || fail "frontend /login not serving the app"
echo "frontend: ok"

echo "doctor: instance is worth driving"
