# Stage 1: Build der Vite Web App
FROM node:20-alpine AS builder

ARG HTTP_PROXY=""
ARG HTTPS_PROXY=""
ARG NO_PROXY="localhost,127.0.0.1"
ARG VERIFY_SSL="false"

ENV HTTP_PROXY="${HTTP_PROXY}" \
    HTTPS_PROXY="${HTTPS_PROXY}" \
    http_proxy="${HTTP_PROXY}" \
    https_proxy="${HTTPS_PROXY}" \
    NO_PROXY="${NO_PROXY}" \
    no_proxy="${NO_PROXY}"

WORKDIR /app

COPY package.json package-lock.json ./

RUN if [ "${VERIFY_SSL}" = "false" ] || [ "${VERIFY_SSL}" = "False" ] || [ "${VERIFY_SSL}" = "0" ]; then \
      export NODE_TLS_REJECT_UNAUTHORIZED=0; \
      npm config set strict-ssl false; \
    fi && \
    if [ -n "${HTTP_PROXY}" ]; then npm config set proxy "${HTTP_PROXY}"; fi && \
    if [ -n "${HTTPS_PROXY}" ]; then npm config set https-proxy "${HTTPS_PROXY}"; fi && \
    npm ci --no-audit --no-fund

COPY index.html vite.config.js pythonRunner.mjs ollamaProxy.mjs ./
COPY src ./src
COPY tools ./tools
COPY public ./public

RUN npm run build

# Stage 2: Auslieferung über Node.js (server.mjs inkl. /ollama-proxy, ohne Proxy-Zugangsdaten im Image)
FROM node:20-alpine AS runtime

WORKDIR /app

COPY server.mjs ollamaProxy.mjs pythonRunner.mjs ./
COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=80 \
    AUTO_SHUTDOWN=0 \
    DISABLE_LOCAL_TOOLS=1

EXPOSE 80

CMD ["node", "server.mjs"]
