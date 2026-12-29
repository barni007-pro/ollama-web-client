// Lokaler Mini-Server für die gebaute Ollama Web Client App (ohne Abhängigkeiten)
// Liefert dist/ aus und leitet /ollama/* an den lokalen Ollama-Server weiter.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handlePythonToolRequest, handleFolderPickerRequest } from './pythonRunner.mjs';
import { handleOllamaProxyRequest, handleToolProxyRequest } from './ollamaProxy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '127.0.0.1';
const OLLAMA_TARGET = new URL(process.env.OLLAMA_TARGET || 'http://127.0.0.1:11434');
const AUTO_SHUTDOWN = process.env.AUTO_SHUTDOWN !== '0';
const SHUTDOWN_GRACE_MS = Number(process.env.SHUTDOWN_GRACE_MS) || 4000;
const DISABLE_LOCAL_TOOLS =
  process.env.DISABLE_LOCAL_TOOLS === '1' || process.env.DISABLE_LOCAL_TOOLS === 'true';

const sessionClients = new Set();
let hadSessionClient = false;
let shutdownTimer = null;
let shuttingDown = false;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function proxyToOllama(req, res) {
  const targetPath = req.url.replace(/^\/ollama/, '') || '/';
  const proxyReq = http.request(
    {
      hostname: OLLAMA_TARGET.hostname,
      port: OLLAMA_TARGET.port || 11434,
      path: targetPath,
      method: req.method,
      headers: {
        ...req.headers,
        host: OLLAMA_TARGET.host,
      },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ error: `Ollama nicht erreichbar: ${err.message}` }));
  });

  req.pipe(proxyReq);
}

function serveFile(filePath, urlPath, res) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const headers = { 'Content-Type': contentType };
  if (urlPath.startsWith('/assets/')) {
    headers['Cache-Control'] = 'public, max-age=2592000, immutable';
  } else if (ext === '.html' || urlPath === '/sw.js') {
    headers['Cache-Control'] = 'no-cache';
  }
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/__health') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Auto-Shutdown': AUTO_SHUTDOWN ? '1' : '0',
    });
    res.end('ok');
    return;
  }

  if (urlPath === '/__session') {
    if (!AUTO_SHUTDOWN) {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (shutdownTimer) {
      clearTimeout(shutdownTimer);
      shutdownTimer = null;
    }
    hadSessionClient = true;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    sessionClients.add(res);

    const keepalive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // Verbindung bereits geschlossen
      }
    }, 25000);
    keepalive.unref();

    let closed = false;
    const onClose = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepalive);
      sessionClients.delete(res);
      if (AUTO_SHUTDOWN && hadSessionClient && sessionClients.size === 0 && !shuttingDown) {
        if (shutdownTimer) clearTimeout(shutdownTimer);
        shutdownTimer = setTimeout(() => {
          shutdownTimer = null;
          if (sessionClients.size === 0) {
            shutdownServer();
          }
        }, SHUTDOWN_GRACE_MS);
      }
    };

    req.on('close', onClose);
    res.on('close', onClose);
    return;
  }

  if (urlPath === '/__shutdown' && req.method === 'POST') {
    if (!AUTO_SHUTDOWN) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Shutdown disabled');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('stopping');
    setImmediate(shutdownServer);
    return;
  }

  if (urlPath === '/api/tools/python') {
    if (DISABLE_LOCAL_TOOLS) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Lokaler Python-Runner ist in diesem Container deaktiviert.' }));
      return;
    }
    handlePythonToolRequest(req, res);
    return;
  }

  if (urlPath === '/api/tools/pick-folder') {
    if (DISABLE_LOCAL_TOOLS) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Lokaler Ordner-Dialog ist in diesem Container deaktiviert.' }));
      return;
    }
    handleFolderPickerRequest(req, res);
    return;
  }

  if (urlPath === '/api/tools/proxy') {
    handleToolProxyRequest(req, res);
    return;
  }

  if (urlPath === '/ollama-proxy' || urlPath.startsWith('/ollama-proxy/')) {
    const strippedPath = (req.url || '/').replace(/^\/ollama-proxy/, '') || '/';
    handleOllamaProxyRequest(req, res, strippedPath);
    return;
  }

  if (urlPath === '/ollama' || urlPath.startsWith('/ollama/')) {
    proxyToOllama(req, res);
    return;
  }

  // Pfad sicher auf DIST_DIR beschränken
  const decoded = decodeURIComponent(urlPath);
  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = path.resolve(DIST_DIR, relPath);

  if (!candidate.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(candidate, (err, stat) => {
    if (!err && stat.isFile()) {
      serveFile(candidate, urlPath, res);
      return;
    }
    // SPA-Fallback auf index.html
    const indexHtml = path.join(DIST_DIR, 'index.html');
    fs.stat(indexHtml, (idxErr, idxStat) => {
      if (!idxErr && idxStat.isFile()) {
        serveFile(indexHtml, '/index.html', res);
      } else {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('dist/index.html fehlt. Bitte zuerst "npm run build" ausführen.');
      }
    });
  });
});

function shutdownServer() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }
  for (const clientRes of sessionClients) {
    try {
      clientRes.end();
    } catch {
      // ignorieren
    }
  }
  sessionClients.clear();
  server.close(() => {
    process.exit(0);
  });
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  setTimeout(() => process.exit(0), 500).unref();
}

server.requestTimeout = 0;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && AUTO_SHUTDOWN) {
    // Port bereits belegt (lokaler Desktop-Server läuft vermutlich schon) -> sauber beenden
    process.exit(0);
  }
  console.error('Server-Fehler:', err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Ollama Web Client läuft unter http://${HOST}:${PORT}`);
});
