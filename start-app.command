#!/usr/bin/env bash
# Startet den lokalen Ollama Web Client Server unter macOS (falls noch nicht aktiv)
# und öffnet die Web-App im App-Fenster (Chrome/Edge) oder im Standardbrowser (Safari).

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-4173}"
BASE_URL="http://127.0.0.1:${PORT}"
HEALTH_URL="${BASE_URL}/__health"
LOG_FILE="/tmp/ollama-web-client.log"

# Typische Node.js-/Homebrew-Pfade ergänzen (bei Doppelklick aus dem Finder oft nicht im PATH)
export PATH="/opt/homebrew/bin:/usr/local/bin:${HOME}/.volta/bin:${HOME}/.asdf/shims:${PATH}"
if [ -s "${HOME}/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "${HOME}/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

show_error() {
  local msg="$1"
  echo "Fehler: ${msg}" >&2
  if command -v osascript >/dev/null 2>&1; then
    osascript -e "display alert \"Ollama Web Client\" message \"${msg//\"/\\\"}\" as critical" >/dev/null 2>&1 || true
  fi
}

server_ready() {
  curl -fsS --max-time 1 "${HEALTH_URL}" >/dev/null 2>&1
}

cd "${APP_DIR}"

# 1. Node.js prüfen
if ! command -v node >/dev/null 2>&1; then
  show_error "Node.js wurde nicht gefunden. Bitte installiere Node.js (v20+), z. B. von https://nodejs.org/ oder per 'brew install node'."
  exit 1
fi

# 2. Abhängigkeiten installieren, falls node_modules fehlt
if [ ! -d "${APP_DIR}/node_modules" ]; then
  echo "==> Installiere Abhängigkeiten (npm install) ..."
  npm install
fi

# 3. Einmalig bauen, falls dist/index.html fehlt
if [ ! -f "${APP_DIR}/dist/index.html" ]; then
  echo "==> Baue Web-App (npm run build) ..."
  npm run build
  if [ ! -f "${APP_DIR}/dist/index.html" ]; then
    show_error "Der Build (npm run build) ist fehlgeschlagen."
    exit 1
  fi
fi

# 4. Lokalen Server starten, falls noch nicht aktiv
if ! server_ready; then
  echo "==> Starte lokalen Server auf ${BASE_URL} ..."
  nohup node "${APP_DIR}/server.mjs" >"${LOG_FILE}" 2>&1 &

  READY=0
  for _ in $(seq 1 50); do
    sleep 0.15
    if server_ready; then
      READY=1
      break
    fi
  done

  if [ "${READY}" -ne 1 ]; then
    show_error "Der lokale Server auf ${BASE_URL} konnte nicht gestartet werden. Siehe ${LOG_FILE}."
    exit 1
  fi
fi

# 5. Als eigenständiges App-Fenster öffnen (Chrome/Edge) oder im Standardbrowser (Safari)
if [ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]; then
  nohup "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "--app=${BASE_URL}" >/dev/null 2>&1 &
elif [ -x "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" ]; then
  nohup "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" "--app=${BASE_URL}" >/dev/null 2>&1 &
else
  open "${BASE_URL}"
fi
