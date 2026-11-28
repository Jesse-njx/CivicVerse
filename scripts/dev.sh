#!/usr/bin/env bash
# One command: create the Python venv, install deps, migrate, seed (idempotent),
# then run the API on :8103 and the web app on :5175. Ctrl-C stops both.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API="$ROOT/services/api"
WEB="$ROOT/apps/web"
API_PORT="${API_PORT:-8103}"
WEB_PORT=5175

PY="${PYTHON:-}"
if [[ -z "$PY" ]]; then
  for c in "$HOME/.local/bin/python3.11" python3.11 python3.12 python3; do
    if command -v "$c" >/dev/null 2>&1; then PY="$(command -v "$c")"; break; fi
  done
fi
"$PY" -c 'import sys; assert (3, 11) <= sys.version_info[:2] < (3, 14), sys.version' \
  || { echo "Need Python 3.11-3.13 (set PYTHON=/path/to/python3.11)"; exit 1; }

for port in "$API_PORT" "$WEB_PORT"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is already in use. Stop whatever is using it and retry."; exit 1
  fi
done

if [[ ! -f "$ROOT/.env" ]]; then
  echo "No .env found - copying .env.example (AI stays in rules-only mode until you add a key)."
  cp "$ROOT/.env.example" "$ROOT/.env"
  chmod 600 "$ROOT/.env"
fi

cd "$API"
if [[ ! -x .venv/bin/python ]]; then
  echo "Creating Python venv with $PY"
  "$PY" -m venv .venv
fi
if [[ ! -f .venv/.deps-ok ]] || [[ requirements.txt -nt .venv/.deps-ok ]]; then
  .venv/bin/pip install -q -r requirements.txt
  touch .venv/.deps-ok
fi
mkdir -p "$ROOT/var"
.venv/bin/python manage.py migrate
.venv/bin/python manage.py seed
if [[ "${RESET_DEMO:-0}" == "1" ]]; then
  echo "Resetting the demo workspace to its seeded state (demo tickets only)."
  .venv/bin/python manage.py reset
fi

cd "$WEB"
if [[ ! -d node_modules ]] || [[ package.json -nt node_modules/.modules.yaml ]]; then
  if command -v pnpm >/dev/null 2>&1; then pnpm install --frozen-lockfile; else npx --yes pnpm@11 install --frozen-lockfile; fi
fi

cleanup() {
  trap - INT TERM EXIT
  [[ -n "${API_PID:-}" ]] && kill "$API_PID" 2>/dev/null || true
  [[ -n "${WEB_PID:-}" ]] && kill "$WEB_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

cd "$API"
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port "$API_PORT" --no-access-log &
API_PID=$!

cd "$WEB"
CIVICVERSE_API="http://127.0.0.1:$API_PORT" node_modules/.bin/vite --port "$WEB_PORT" --strictPort --host 127.0.0.1 &
WEB_PID=$!

echo
echo "  CivicVerse is starting:"
echo "    Web  http://localhost:$WEB_PORT  (or http://127.0.0.1:$WEB_PORT)"
echo "    Live demo (resident + staff side by side)  http://localhost:$WEB_PORT/live-demo"
echo "    API  http://127.0.0.1:$API_PORT/healthz   (docs: http://127.0.0.1:$API_PORT/docs)"
echo "  Press Ctrl-C to stop both."
echo
# Portable "wait for either process" (macOS ships bash 3.2, which has no `wait -n`).
while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do sleep 1; done
echo "A server exited - stopping the other one."
