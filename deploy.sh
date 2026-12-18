#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Deployment-Skript für "Ollama Desktop Client" auf Synology DiskStation
# ==============================================================================

# Hinweis: Docker erlaubt bei Image-Namen ausschließlich Kleinbuchstaben.
IMAGE_NAME="ollama_web_client_image"
CONTAINER_NAME="Ollama_WEB_Client"

# Port-Konfiguration (hier bei Bedarf direkt anpassen)
HOST_PORT="3135"
CONTAINER_PORT="80"

# Proxy- und SSL-Einstellungen (einfache Anführungszeichen schützen Sonderzeichen wie '!')
PROXY_URL=''
VERIFY_SSL="true"

export HTTP_PROXY="${PROXY_URL}"
export HTTPS_PROXY="${PROXY_URL}"
export http_proxy="${PROXY_URL}"
export https_proxy="${PROXY_URL}"
export NO_PROXY="localhost,127.0.0.1"
export no_proxy="localhost,127.0.0.1"

# Sicherstellen, dass das Skript im Projektverzeichnis ausgeführt wird
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

# Auf Synology liegt docker oft in /usr/local/bin
export PATH="/usr/local/bin:${PATH}"

if ! command -v docker >/dev/null 2>&1; then
    echo "Fehler: 'docker' wurde nicht gefunden. Bitte Container Manager auf der Synology installieren." >&2
    exit 1
fi

echo "==> Baue Docker-Image '${IMAGE_NAME}' ..."
docker build \
    --build-arg "HTTP_PROXY=${PROXY_URL}" \
    --build-arg "HTTPS_PROXY=${PROXY_URL}" \
    --build-arg "NO_PROXY=${NO_PROXY}" \
    --build-arg "VERIFY_SSL=${VERIFY_SSL}" \
    -t "${IMAGE_NAME}:latest" \
    .

if docker ps -a --format '{{.Names}}' | grep -Fxq "${CONTAINER_NAME}"; then
    echo "==> Stoppe und entferne bestehenden Container '${CONTAINER_NAME}' ..."
    docker rm -f "${CONTAINER_NAME}"
fi

echo "==> Starte neuen Container '${CONTAINER_NAME}' auf Port ${HOST_PORT} ..."
DOCKER_RUN_ARGS=(
    -d
    --name "${CONTAINER_NAME}"
    --restart unless-stopped
    --add-host=host.docker.internal:host-gateway
    -p "${HOST_PORT}:${CONTAINER_PORT}"
)

if [ -n "${PROXY_URL}" ]; then
    DOCKER_RUN_ARGS+=(
        -e "HTTP_PROXY=${PROXY_URL}"
        -e "HTTPS_PROXY=${PROXY_URL}"
        -e "NO_PROXY=${NO_PROXY}"
    )
fi

docker run "${DOCKER_RUN_ARGS[@]}" "${IMAGE_NAME}:latest"

echo ""
echo "Fertig! Container '${CONTAINER_NAME}' läuft."
echo "Web App erreichbar unter: http://<SYNOLOGY-IP>:${HOST_PORT}"
