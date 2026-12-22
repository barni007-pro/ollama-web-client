// Dynamischer Proxy für externe Ollama-Server (z. B. https://ollama.com)
// Verhindert Browser-CORS-Fehler und unterstützt optional HTTP_PROXY / HTTPS_PROXY / NO_PROXY.

import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import dns from 'node:dns/promises';

const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'origin',
  'referer',
  'x-ollama-target',
  'x-proxy-authorization',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'cookie',
]);

let cachedCaCerts = null;
function getCombinedCaCertificates() {
  if (cachedCaCerts !== null) return cachedCaCerts;
  if (typeof tls.getCACertificates === 'function') {
    try {
      cachedCaCerts = [
        ...tls.getCACertificates('default'),
        ...tls.getCACertificates('system'),
      ];
      return cachedCaCerts;
    } catch {
      // Fallback auf Node-Standard-CAs
    }
  }
  cachedCaCerts = undefined;
  return cachedCaCerts;
}

function sendJsonError(res, status, message, extraHeaders = {}) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'x-ollama-proxy': '1',
    ...extraHeaders,
  });
  res.end(JSON.stringify({ error: message }));
}

function isPrivateOrLocalIp(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '');
  if (ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    return isPrivateOrLocalIp(ip.slice(7));
  }
  const version = net.isIP(ip);
  if (version === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10 || a === 127) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / VPN (z. B. Tailscale)
    return false;
  }
  if (version === 6) {
    return ip.startsWith('fc') || ip.startsWith('fd') || /^fe[89ab]/.test(ip);
  }
  return false;
}

const internalHostCache = new Map(); // hostname -> { isInternal, expiresAt }
const INTERNAL_HOST_CACHE_TTL_MS = 60_000;

async function isInternalOrLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || !host.includes('.') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return isPrivateOrLocalIp(host);
  }

  const cached = internalHostCache.get(host);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.isInternal;
  }

  let isInternal = false;
  try {
    const resolved = await dns.lookup(host);
    isInternal = isPrivateOrLocalIp(resolved.address);
  } catch {
    // Externe Domains lösen im Firmennetz oft nicht lokal auf -> über Proxy gehen
    isInternal = false;
  }
  internalHostCache.set(host, { isInternal, expiresAt: Date.now() + INTERNAL_HOST_CACHE_TTL_MS });
  return isInternal;
}

function isBypassedByNoProxy(hostname) {
  const raw = process.env.NO_PROXY || process.env.no_proxy || '';
  if (!raw.trim()) return false;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  for (const entry of raw.split(',')) {
    const pattern = entry.trim().toLowerCase().replace(/:\d+$/, '');
    if (!pattern) continue;
    if (pattern === '*') return true;
    const clean = pattern.startsWith('.') ? pattern.slice(1) : pattern;
    if (host === clean || host.endsWith(`.${clean}`)) return true;
  }
  return false;
}

async function getProxyUrlForTarget(targetUrl) {
  if (isBypassedByNoProxy(targetUrl.hostname)) return null;
  if (await isInternalOrLocalHost(targetUrl.hostname)) return null;
  const raw = targetUrl.protocol === 'https:'
    ? (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy)
    : (process.env.HTTP_PROXY || process.env.http_proxy);
  if (!raw || !raw.trim()) return null;
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

function buildProxyAuthHeader(proxyUrl, req) {
  const clientAuth = req?.headers?.['x-proxy-authorization'];
  const clientAuthStr = Array.isArray(clientAuth) ? clientAuth[0] : clientAuth;
  if (clientAuthStr && typeof clientAuthStr === 'string' && clientAuthStr.trim()) {
    return clientAuthStr.trim();
  }
  if (!proxyUrl.username && !proxyUrl.password) return null;
  const user = decodeURIComponent(proxyUrl.username || '');
  const pass = decodeURIComponent(proxyUrl.password || '');
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

export async function handleOllamaProxyRequest(req, res, strippedPath = '/') {
  const rawTarget = req.headers['x-ollama-target'];
  const targetStr = Array.isArray(rawTarget) ? rawTarget[0] : rawTarget;

  if (!targetStr || typeof targetStr !== 'string') {
    sendJsonError(res, 400, 'Header "X-Ollama-Target" fehlt.');
    return;
  }

  let targetBase;
  try {
    targetBase = new URL(targetStr.trim());
  } catch {
    sendJsonError(res, 400, 'Ungültige Ziel-URL in "X-Ollama-Target".');
    return;
  }

  if (targetBase.protocol !== 'http:' && targetBase.protocol !== 'https:') {
    sendJsonError(res, 400, 'Nur http:// und https:// werden unterstützt.');
    return;
  }

  const normalizedSubPath = strippedPath.startsWith('/') ? strippedPath : `/${strippedPath}`;
  if (!normalizedSubPath.startsWith('/api/') && !normalizedSubPath.startsWith('/v1/')) {
    sendJsonError(res, 403, 'Nur Ollama-API-Pfade (/api/... oder /v1/...) sind über den Proxy erlaubt.');
    return;
  }

  const basePath = targetBase.pathname.replace(/\/+$/, '');
  const fullPath = `${basePath}${normalizedSubPath}`;

  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if (STRIPPED_REQUEST_HEADERS.has(lower) || lower.startsWith('sec-')) {
      continue;
    }
    if (value !== undefined) {
      headers[key] = value;
    }
  }
  headers.host = targetBase.host;

  const isHttps = targetBase.protocol === 'https:';
  const targetPort = targetBase.port ? Number(targetBase.port) : (isHttps ? 443 : 80);

  // Request-Stream während asynchroner DNS/Proxy-Prüfung pausieren, damit kein POST-Body verloren geht
  req.pause();
  let proxyUrl = null;
  try {
    proxyUrl = await getProxyUrlForTarget(targetBase);
  } catch {
    proxyUrl = null;
  }

  const forwardResponse = (proxyRes) => {
    const responseHeaders = {
      ...proxyRes.headers,
      'x-ollama-proxy': '1',
    };
    res.writeHead(proxyRes.statusCode || 502, responseHeaders);
    proxyRes.pipe(res);
  };

  // Fall 1: HTTPS-Ziel über HTTP(S)-Proxy via CONNECT-Tunnel
  if (proxyUrl && isHttps) {
    const proxyIsHttps = proxyUrl.protocol === 'https:';
    const proxyTransport = proxyIsHttps ? https : http;
    const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : (proxyIsHttps ? 443 : 80);
    const connectHeaders = {
      Host: `${targetBase.hostname}:${targetPort}`,
    };
    const proxyAuth = buildProxyAuthHeader(proxyUrl, req);
    if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

    let activeProxyReq = null;
    const connectReq = proxyTransport.request({
      hostname: proxyUrl.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${targetBase.hostname}:${targetPort}`,
      headers: connectHeaders,
    });

    connectReq.on('connect', (connectRes, socket) => {
      if (connectRes.statusCode !== 200) {
        socket.destroy();
        if (connectRes.statusCode === 407) {
          const defaultUser = decodeURIComponent(proxyUrl.username || '');
          sendJsonError(
            res,
            502,
            'Proxy-Authentifizierung erforderlich (HTTP 407).',
            {
              'x-ollama-proxy-auth-required': '1',
              'x-ollama-proxy-host': proxyUrl.host,
              ...(defaultUser ? { 'x-ollama-proxy-user': defaultUser } : {}),
            },
          );
          return;
        }
        sendJsonError(res, 502, `Proxy-Tunnel fehlgeschlagen (HTTP ${connectRes.statusCode}).`);
        return;
      }

      const ca = getCombinedCaCertificates();
      const tlsSocket = tls.connect({
        socket,
        servername: targetBase.hostname,
        ...(ca ? { ca } : {}),
      });

      activeProxyReq = http.request(
        {
          path: fullPath,
          method: req.method,
          headers,
          createConnection: () => tlsSocket,
        },
        forwardResponse,
      );

      activeProxyReq.on('error', (err) => {
        tlsSocket.destroy();
        sendJsonError(res, 502, `Ollama-Zielserver nicht erreichbar: ${err.message}`);
      });

      req.pipe(activeProxyReq);
    });

    connectReq.on('error', (err) => {
      sendJsonError(res, 502, `Netzwerk-Proxy nicht erreichbar: ${err.message}`);
    });

    res.on('close', () => {
      if (!res.writableEnded) {
        connectReq.destroy();
        activeProxyReq?.destroy();
      }
    });

    connectReq.end();
    return;
  }

  // Fall 2: HTTP-Ziel über HTTP-Proxy
  if (proxyUrl && !isHttps) {
    const proxyIsHttps = proxyUrl.protocol === 'https:';
    const proxyTransport = proxyIsHttps ? https : http;
    const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : (proxyIsHttps ? 443 : 80);
    const proxyHeaders = { ...headers };
    const proxyAuth = buildProxyAuthHeader(proxyUrl, req);
    if (proxyAuth) proxyHeaders['Proxy-Authorization'] = proxyAuth;

    const proxyReq = proxyTransport.request(
      {
        hostname: proxyUrl.hostname,
        port: proxyPort,
        path: `${targetBase.origin}${fullPath}`,
        method: req.method,
        headers: proxyHeaders,
      },
      (proxyRes) => {
        if (proxyRes.statusCode === 407) {
          proxyRes.resume();
          const defaultUser = decodeURIComponent(proxyUrl.username || '');
          sendJsonError(
            res,
            502,
            'Proxy-Authentifizierung erforderlich (HTTP 407).',
            {
              'x-ollama-proxy-auth-required': '1',
              'x-ollama-proxy-host': proxyUrl.host,
              ...(defaultUser ? { 'x-ollama-proxy-user': defaultUser } : {}),
            },
          );
          return;
        }
        forwardResponse(proxyRes);
      },
    );

    proxyReq.on('error', (err) => {
      sendJsonError(res, 502, `Ollama-Zielserver nicht erreichbar: ${err.message}`);
    });

    res.on('close', () => {
      if (!res.writableEnded) proxyReq.destroy();
    });

    req.pipe(proxyReq);
    return;
  }

  // Fall 3: Direkte Verbindung (ohne Netzwerk-Proxy)
  const transport = isHttps ? https : http;
  const ca = isHttps ? getCombinedCaCertificates() : undefined;
  const proxyReq = transport.request(
    {
      hostname: targetBase.hostname,
      port: targetPort,
      path: fullPath,
      method: req.method,
      headers,
      ...(ca ? { ca } : {}),
    },
    forwardResponse,
  );

  proxyReq.on('error', (err) => {
    sendJsonError(res, 502, `Ollama-Zielserver nicht erreichbar: ${err.message}`);
  });

  res.on('close', () => {
    if (!res.writableEnded) proxyReq.destroy();
  });

  req.pipe(proxyReq);
}
