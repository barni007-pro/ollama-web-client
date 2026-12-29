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
  'x-tool-target',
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

const TOOL_PROXY_MAX_BODY_BYTES = 2 * 1024 * 1024;
const TOOL_PROXY_MAX_REDIRECTS = 5;

function sendToolProxyError(res, status, message) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'x-tool-proxy': '1',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify({ error: message }));
}

function isSameOriginToolProxyRequest(req) {
  const rawOrigin = req.headers?.origin;
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const originHost = parsed.host.toLowerCase();
    const allowedHosts = new Set();
    for (const h of [req.headers?.host, req.headers?.['x-forwarded-host']]) {
      const val = Array.isArray(h) ? h[0] : h;
      if (val && typeof val === 'string') {
        for (const part of val.split(',')) {
          const trimmed = part.trim().toLowerCase();
          if (trimmed) allowedHosts.add(trimmed);
        }
      }
    }
    return allowedHosts.has(originHost);
  } catch {
    return false;
  }
}

function readRequestBodyBuffer(req, maxBytes = TOOL_PROXY_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request-Body zu groß (max. 2 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function performToolUpstreamRequest(targetUrl, method, headers, bodyBuf, proxyUrl, req, onCancelRef) {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const targetPort = targetUrl.port ? Number(targetUrl.port) : (isHttps ? 443 : 80);
    const reqPath = `${targetUrl.pathname || '/'}${targetUrl.search || ''}`;
    const reqHeaders = { ...headers, host: targetUrl.host };
    if (bodyBuf && bodyBuf.length > 0 && !reqHeaders['content-length'] && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = String(bodyBuf.length);
    }

    const sendBodyAndEnd = (upstreamReq) => {
      if (bodyBuf && bodyBuf.length > 0 && method !== 'GET' && method !== 'HEAD') {
        upstreamReq.write(bodyBuf);
      }
      upstreamReq.end();
    };

    if (proxyUrl && isHttps) {
      const proxyIsHttps = proxyUrl.protocol === 'https:';
      const proxyTransport = proxyIsHttps ? https : http;
      const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : (proxyIsHttps ? 443 : 80);
      const connectHeaders = { Host: `${targetUrl.hostname}:${targetPort}` };
      const proxyAuth = buildProxyAuthHeader(proxyUrl, req);
      if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

      let activeReq = null;
      const connectReq = proxyTransport.request({
        hostname: proxyUrl.hostname,
        port: proxyPort,
        method: 'CONNECT',
        path: `${targetUrl.hostname}:${targetPort}`,
        headers: connectHeaders,
      });

      onCancelRef.cancel = () => {
        connectReq.destroy();
        activeReq?.destroy();
      };

      connectReq.on('connect', (connectRes, socket) => {
        if (connectRes.statusCode !== 200) {
          socket.destroy();
          reject(new Error(`Proxy-Tunnel fehlgeschlagen (HTTP ${connectRes.statusCode}).`));
          return;
        }
        const ca = getCombinedCaCertificates();
        const tlsSocket = tls.connect({
          socket,
          servername: targetUrl.hostname,
          ...(ca ? { ca } : {}),
        });
        activeReq = http.request(
          {
            path: reqPath,
            method,
            headers: reqHeaders,
            createConnection: () => tlsSocket,
          },
          resolve,
        );
        activeReq.on('error', (err) => {
          tlsSocket.destroy();
          reject(err);
        });
        sendBodyAndEnd(activeReq);
      });

      connectReq.on('error', reject);
      connectReq.end();
      return;
    }

    if (proxyUrl && !isHttps) {
      const proxyIsHttps = proxyUrl.protocol === 'https:';
      const proxyTransport = proxyIsHttps ? https : http;
      const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : (proxyIsHttps ? 443 : 80);
      const proxyHeaders = { ...reqHeaders };
      const proxyAuth = buildProxyAuthHeader(proxyUrl, req);
      if (proxyAuth) proxyHeaders['Proxy-Authorization'] = proxyAuth;

      const proxyReq = proxyTransport.request(
        {
          hostname: proxyUrl.hostname,
          port: proxyPort,
          path: `${targetUrl.origin}${reqPath}`,
          method,
          headers: proxyHeaders,
        },
        resolve,
      );
      onCancelRef.cancel = () => proxyReq.destroy();
      proxyReq.on('error', reject);
      sendBodyAndEnd(proxyReq);
      return;
    }

    const transport = isHttps ? https : http;
    const ca = isHttps ? getCombinedCaCertificates() : undefined;
    const directReq = transport.request(
      {
        hostname: targetUrl.hostname,
        port: targetPort,
        path: reqPath,
        method,
        headers: reqHeaders,
        ...(ca ? { ca } : {}),
      },
      resolve,
    );
    onCancelRef.cancel = () => directReq.destroy();
    directReq.on('error', reject);
    sendBodyAndEnd(directReq);
  });
}

/**
 * Same-Origin CORS-Proxy-Endpunkt (/api/tools/proxy) für clientseitige JS-Tools
 * (z. B. SearXNG im LAN, benutzerdefinierte APIs oder read_webpage ohne CORS-Header).
 */
export async function handleToolProxyRequest(req, res) {
  if (!isSameOriginToolProxyRequest(req)) {
    sendToolProxyError(res, 403, 'Cross-Origin-Zugriff auf /api/tools/proxy ist nicht erlaubt.');
    return;
  }

  let rawTarget = req.headers['x-tool-target'];
  if (Array.isArray(rawTarget)) rawTarget = rawTarget[0];
  if (!rawTarget || typeof rawTarget !== 'string' || !rawTarget.trim()) {
    try {
      const parsedReqUrl = new URL(req.url || '/', 'http://localhost');
      rawTarget = parsedReqUrl.searchParams.get('url') || '';
    } catch {
      rawTarget = '';
    }
  }

  if (!rawTarget || !rawTarget.trim()) {
    sendToolProxyError(res, 400, 'Ziel-URL fehlt (Header "X-Tool-Target" oder Query "url").');
    return;
  }

  let currentUrl;
  try {
    currentUrl = new URL(rawTarget.trim());
  } catch {
    sendToolProxyError(res, 400, 'Ungültige Ziel-URL für Tool-Proxy.');
    return;
  }

  if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
    sendToolProxyError(res, 400, 'Nur http:// und https:// werden unterstützt.');
    return;
  }
  if (currentUrl.pathname === '/api/tools/proxy') {
    sendToolProxyError(res, 400, 'Rekursiver Proxy-Aufruf ist nicht erlaubt.');
    return;
  }

  let method = (req.method || 'GET').toUpperCase();
  let bodyBuf = Buffer.alloc(0);
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      bodyBuf = await readRequestBodyBuffer(req);
    } catch (err) {
      sendToolProxyError(res, 413, err?.message || 'Request-Body konnte nicht gelesen werden.');
      return;
    }
  }

  const baseHeaders = {};
  for (const [key, value] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if (
      STRIPPED_REQUEST_HEADERS.has(lower) ||
      lower.startsWith('sec-') ||
      lower === 'content-length'
    ) {
      continue;
    }
    if (value !== undefined) {
      baseHeaders[key] = value;
    }
  }

  let closed = false;
  const cancelRef = { cancel: null };
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
      try { cancelRef.cancel?.(); } catch {}
    }
  });

  try {
    let activeHeaders = { ...baseHeaders };
    for (let hop = 0; hop <= TOOL_PROXY_MAX_REDIRECTS; hop++) {
      if (closed) return;
      let proxyUrl = null;
      try {
        proxyUrl = await getProxyUrlForTarget(currentUrl);
      } catch {
        proxyUrl = null;
      }
      if (closed) return;

      const upstreamRes = await performToolUpstreamRequest(
        currentUrl,
        method,
        activeHeaders,
        bodyBuf,
        proxyUrl,
        req,
        cancelRef,
      );

      const status = upstreamRes.statusCode || 502;
      const location = upstreamRes.headers?.location;
      if (
        location &&
        (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
        hop < TOOL_PROXY_MAX_REDIRECTS
      ) {
        upstreamRes.resume();
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
          sendToolProxyError(res, 502, 'Weiterleitung auf nicht unterstütztes Protokoll blockiert.');
          return;
        }
        if (nextUrl.origin !== currentUrl.origin) {
          for (const k of Object.keys(activeHeaders)) {
            const low = k.toLowerCase();
            if (low === 'authorization' || low === 'x-api-key') {
              delete activeHeaders[k];
            }
          }
        }
        if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
          method = 'GET';
          bodyBuf = Buffer.alloc(0);
          for (const k of Object.keys(activeHeaders)) {
            if (k.toLowerCase() === 'content-type') delete activeHeaders[k];
          }
        }
        currentUrl = nextUrl;
        continue;
      }

      const responseHeaders = {};
      for (const [key, value] of Object.entries(upstreamRes.headers)) {
        const lower = key.toLowerCase();
        if (lower === 'set-cookie' || lower === 'connection' || lower === 'keep-alive' || lower === 'transfer-encoding') {
          continue;
        }
        if (value !== undefined) {
          responseHeaders[key] = value;
        }
      }
      responseHeaders['x-tool-proxy'] = '1';

      res.writeHead(status, responseHeaders);
      upstreamRes.pipe(res);
      return;
    }

    sendToolProxyError(res, 502, 'Zu viele Weiterleitungen beim Tool-Proxy.');
  } catch (err) {
    if (closed) return;
    sendToolProxyError(res, 502, `Zielserver nicht erreichbar: ${err?.message || String(err)}`);
  }
}
