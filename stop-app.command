#!/usr/bin/env bash
# Beendet den lokalen Ollama Web Client Server unter macOS (Port 4173 / server.mjs).

set -u

PORT="${PORT:-4173}"
BASE_URL="http://127.0.0.1:${PORT}"
HEALTH_URL="${BASE_URL}/__health"
SHUTDOWN_URL="${BASE_URL}/__shutdown"

server_running() {
  curl -fsS --max-time 1 "${HEALTH_URL}" >/dev/null 2>&1
}

# 1. Sauberes Beenden über /__shutdown anfordern
curl -fsS -X POST --max-time 2 "${SHUTDOWN_URL}" >/dev/null 2>&1 || true

for _ in $(seq 1 15); do
  if ! server_running; then
    exit 0
  fi
  sleep 0.1
done

# 2. Fallback: Prozess über Port beenden
if command -v lsof >/dev/null 2>&1; then
  PIDS="$(lsof -ti "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "${PIDS}" ]; then
    # shellcheck disable=SC2086
    kill ${PIDS} 2>/dev/null || true
  fi
fi
