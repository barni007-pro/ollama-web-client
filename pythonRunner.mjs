// Lokaler Python-Tool-Runner für server.mjs und vite.config.js (nur lokaler Betrieb)

import { spawn } from 'node:child_process';

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 120000;
const DEFAULT_TIMEOUT_MS = 15000;

const PYTHON_BOOTSTRAP = [
  'import json, sys',
  '_payload = json.loads(sys.stdin.read() or "{}")',
  'args = _payload.get("args")',
  'if not isinstance(args, dict): args = {}',
  'tool_name = str(_payload.get("name") or "")',
  'sys.argv = ["tool.py", json.dumps({"name": tool_name, "arguments": args}, ensure_ascii=False)]',
  '_code = str(_payload.get("script") or "")',
  '_globals = {"__name__": "__main__", "__file__": "tool.py", "args": args, "tool_name": tool_name}',
  'exec(compile(_code, "<tool>", "exec"), _globals)',
].join('\n');

function getPythonCandidates() {
  if (process.env.PYTHON_BIN && process.env.PYTHON_BIN.trim()) {
    return [[process.env.PYTHON_BIN.trim(), []]];
  }
  if (process.platform === 'win32') {
    return [
      ['python', []],
      ['py', ['-3']],
      ['python3', []],
    ];
  }
  return [
    ['python3', []],
    ['python', []],
  ];
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request-Body zu groß (max. 2 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Ungültiger JSON-Body.'));
      }
    });

    req.on('error', (err) => reject(err));
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function isAllowedCorsOrigin(origin) {
  if (!origin) return true;
  const custom = (process.env.PYTHON_RUNNER_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (custom.includes(origin) || custom.includes('*')) return true;

  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const host = parsed.hostname.toLowerCase();
  // Localhost, private LAN-IPs (RFC1918), .local/.lan/.internal oder einfache Intranet-Hostnamen ohne Punkt
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host) ||
    /^[a-z0-9-]+$/i.test(host) ||
    /\.(local|lan|internal|home|corp|ndr-net\.de)$/i.test(host)
  ) {
    return true;
  }
  return false;
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
  };
}

function spawnPythonCandidate(candidates, idx, payloadJson, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const [cmd, prefixArgs] = candidates[idx];
    let proc;
    try {
      proc = spawn(cmd, [...prefixArgs, '-u', '-c', PYTHON_BOOTSTRAP], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
      });
    } catch (err) {
      if (idx + 1 < candidates.length) {
        resolve(spawnPythonCandidate(candidates, idx + 1, payloadJson, timeoutMs, signal));
        return;
      }
      reject(err);
      return;
    }

    let settled = false;
    let timedOut = false;
    let aborted = false;
    let stdout = '';
    let stderr = '';

    const killProc = () => {
      try {
        if (!proc.killed) proc.kill();
      } catch {
        // ignorieren
      }
    };

    const onAbort = () => {
      aborted = true;
      killProc();
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProc();
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });

    proc.on('error', (err) => {
      if (settled) return;
      cleanup();
      if (err.code === 'ENOENT' && idx + 1 < candidates.length) {
        settled = true;
        resolve(spawnPythonCandidate(candidates, idx + 1, payloadJson, timeoutMs, signal));
        return;
      }
      settled = true;
      if (err.code === 'ENOENT') {
        reject(new Error('Kein Python-Interpreter gefunden (python / py / python3). Bitte Python installieren oder PYTHON_BIN setzen.'));
      } else {
        reject(err);
      }
    });

    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (aborted) {
        const abortErr = new Error('Python-Ausführung abgebrochen.');
        abortErr.code = 'ABORTED';
        reject(abortErr);
        return;
      }

      if (timedOut) {
        const timeoutErr = new Error(`Timeout: Python-Tool-Ausführung nach ${timeoutMs} ms abgebrochen.`);
        timeoutErr.code = 'TIMEOUT';
        reject(timeoutErr);
        return;
      }

      if (code !== 0) {
        const detail = (stderr || stdout || `Python beendet mit Exit-Code ${code}`).trim();
        reject(new Error(detail));
        return;
      }

      resolve(stdout.trim());
    });

    try {
      proc.stdin.write(payloadJson, 'utf8');
      proc.stdin.end();
    } catch {
      // ignorieren, close/error-Handler übernimmt
    }
  });
}

/**
 * Führt ein Python-Tool-Skript lokal aus.
 */
export function runLocalPythonScript({ script, args = {}, name = '', timeoutMs = DEFAULT_TIMEOUT_MS, signal = null }) {
  if (typeof script !== 'string' || !script.trim()) {
    return Promise.reject(new Error('Python-Code darf nicht leer sein.'));
  }

  let effectiveTimeout = Number(timeoutMs);
  if (!Number.isFinite(effectiveTimeout)) effectiveTimeout = DEFAULT_TIMEOUT_MS;
  effectiveTimeout = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(effectiveTimeout)));

  const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const payloadJson = JSON.stringify({
    script,
    args: safeArgs,
    name: typeof name === 'string' ? name : '',
  });

  const candidates = getPythonCandidates();
  return spawnPythonCandidate(candidates, 0, payloadJson, effectiveTimeout, signal);
}

/**
 * HTTP-Handler für POST /api/tools/python (für server.mjs und Vite Dev-Server).
 */
export async function handlePythonToolRequest(req, res) {
  const origin = req.headers?.origin || '';
  if (origin && !isAllowedCorsOrigin(origin)) {
    sendJson(res, 403, { ok: false, error: `Origin nicht erlaubt: ${origin}` });
    return;
  }

  const corsHeaders = buildCorsHeaders(origin);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Nur POST erlaubt.' }, corsHeaders);
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err.message || 'Ungültige Anfrage.' }, corsHeaders);
    return;
  }

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  try {
    const result = await runLocalPythonScript({
      script: body?.script,
      args: body?.args,
      name: body?.name,
      timeoutMs: body?.timeoutMs,
      signal: ac.signal,
    });
    sendJson(res, 200, { ok: true, result }, corsHeaders);
  } catch (err) {
    if (err?.code === 'ABORTED') return;
    const status = err?.code === 'TIMEOUT' ? 408 : 500;
    sendJson(res, status, { ok: false, error: err?.message || String(err) }, corsHeaders);
  }
}
