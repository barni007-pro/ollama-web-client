// Lokaler Python-Tool-Runner für server.mjs und vite.config.js (nur lokaler Betrieb)

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 600000;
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

let cachedPythonCandidate = null; // { envBin: string, cmd: string, prefixArgs: string[] }

function getConfiguredPythonBin() {
  return (process.env.PYTHON_BIN || '').trim();
}

function getPythonCandidates() {
  const envBin = getConfiguredPythonBin();
  if (envBin) {
    return [[envBin, []]];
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

function getCachedPythonCandidate() {
  const envBin = getConfiguredPythonBin();
  if (cachedPythonCandidate && cachedPythonCandidate.envBin === envBin) {
    return [cachedPythonCandidate.cmd, [...cachedPythonCandidate.prefixArgs]];
  }
  return null;
}

function setCachedPythonCandidate(cmd, prefixArgs) {
  cachedPythonCandidate = {
    envBin: getConfiguredPythonBin(),
    cmd,
    prefixArgs: [...prefixArgs],
  };
}

function clearCachedPythonCandidate() {
  cachedPythonCandidate = null;
}

function isSameCandidate(a, b) {
  if (!a || !b) return false;
  if (a[0] !== b[0] || a[1].length !== b[1].length) return false;
  return a[1].every((arg, i) => arg === b[1][i]);
}

function getOrderedExecutionCandidates(preferredCandidate) {
  const defaults = getPythonCandidates();
  if (!preferredCandidate) return defaults;
  return [
    preferredCandidate,
    ...defaults.filter((candidate) => !isSameCandidate(candidate, preferredCandidate)),
  ];
}

function isWindowsStorePythonStub(exitCode, stdout, stderr) {
  if (process.platform !== 'win32' || exitCode !== 9009) return false;
  const combined = `${stderr || ''}\n${stdout || ''}`;
  if (!combined.trim()) return true;
  return /microsoft store|windowsapps|app execution alias|app-ausf/i.test(combined);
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
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true',
  };
}

function probePythonCandidate(candidates, idx, timeoutMs, signal) {
  return new Promise((resolve) => {
    if (idx >= candidates.length) {
      if (!signal?.aborted) {
        clearCachedPythonCandidate();
      }
      resolve({
        pythonAvailable: false,
        pythonVersion: '',
        pythonCommand: '',
        error: 'Kein Python-Interpreter gefunden (python / py / python3). Bitte Python installieren oder PYTHON_BIN setzen.',
      });
      return;
    }

    const [cmd, prefixArgs] = candidates[idx];
    const spawnOpts = {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
    };

    let proc;
    try {
      proc = spawn(cmd, [...prefixArgs, '--version'], spawnOpts);
    } catch {
      resolve(probePythonCandidate(candidates, idx + 1, timeoutMs, signal));
      return;
    }

    let settled = false;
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

    proc.on('error', () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(probePythonCandidate(candidates, idx + 1, timeoutMs, signal));
    });

    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      const versionLine = (stdout || stderr).trim().split(/\r?\n/)[0]?.trim() || '';
      if (code === 0 && versionLine && /^python\s+\d/i.test(versionLine)) {
        setCachedPythonCandidate(cmd, prefixArgs);
        const commandLabel = [cmd, ...prefixArgs].join(' ');
        resolve({
          pythonAvailable: true,
          pythonVersion: versionLine,
          pythonCommand: commandLabel,
          error: '',
        });
        return;
      }

      resolve(probePythonCandidate(candidates, idx + 1, timeoutMs, signal));
    });
  });
}

/**
 * Prüft, ob ein lokaler Python-Interpreter verfügbar ist und liest dessen Version aus.
 */
export function probeLocalPython({ timeoutMs = 3000, signal = null } = {}) {
  const candidates = getPythonCandidates();
  return probePythonCandidate(candidates, 0, timeoutMs, signal);
}

function spawnPythonCandidate(candidates, idx, payloadJson, timeoutMs, signal, workspaceRoot = '') {
  return new Promise((resolve, reject) => {
    const [cmd, prefixArgs] = candidates[idx];
    const spawnEnv = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    };
    const spawnOpts = {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: spawnEnv,
    };

    const trimmedWorkspace = typeof workspaceRoot === 'string' ? workspaceRoot.trim() : '';
    if (trimmedWorkspace) {
      const resolvedWorkspace = path.resolve(trimmedWorkspace);
      spawnEnv.CODING_WORKSPACE_ROOT = resolvedWorkspace;
      try {
        if (fs.existsSync(resolvedWorkspace) && fs.statSync(resolvedWorkspace).isDirectory()) {
          spawnOpts.cwd = resolvedWorkspace;
        }
      } catch {
        // ungültiger Pfad wird im Tool selbst gemeldet
      }
    }

    let proc;
    try {
      proc = spawn(cmd, [...prefixArgs, '-u', '-c', PYTHON_BOOTSTRAP], spawnOpts);
    } catch (err) {
      clearCachedPythonCandidate();
      if (idx + 1 < candidates.length) {
        resolve(spawnPythonCandidate(candidates, idx + 1, payloadJson, timeoutMs, signal, workspaceRoot));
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
      if (err.code === 'ENOENT') {
        clearCachedPythonCandidate();
        if (idx + 1 < candidates.length) {
          settled = true;
          resolve(spawnPythonCandidate(candidates, idx + 1, payloadJson, timeoutMs, signal, workspaceRoot));
          return;
        }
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
        if (isWindowsStorePythonStub(code, stdout, stderr)) {
          clearCachedPythonCandidate();
          if (idx + 1 < candidates.length) {
            resolve(spawnPythonCandidate(candidates, idx + 1, payloadJson, timeoutMs, signal, workspaceRoot));
            return;
          }
          reject(new Error('Kein Python-Interpreter gefunden (python / py / python3). Bitte Python installieren oder PYTHON_BIN setzen.'));
          return;
        }
        const detail = (stderr || stdout || `Python beendet mit Exit-Code ${code}`).trim();
        reject(new Error(detail));
        return;
      }

      if (idx > 0) {
        setCachedPythonCandidate(cmd, prefixArgs);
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
export async function runLocalPythonScript({
  script,
  args = {},
  name = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal = null,
  workspaceRoot = '',
}) {
  if (typeof script !== 'string' || !script.trim()) {
    throw new Error('Python-Code darf nicht leer sein.');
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

  let preferred = getCachedPythonCandidate();
  if (!preferred) {
    const probe = await probeLocalPython({
      timeoutMs: Math.min(3000, effectiveTimeout),
      signal,
    });
    if (signal?.aborted) {
      const abortErr = new Error('Python-Ausführung abgebrochen.');
      abortErr.code = 'ABORTED';
      throw abortErr;
    }
    if (!probe.pythonAvailable) {
      throw new Error(
        probe.error ||
          'Kein Python-Interpreter gefunden (python / py / python3). Bitte Python installieren oder PYTHON_BIN setzen.',
      );
    }
    preferred = getCachedPythonCandidate();
  }

  const candidates = getOrderedExecutionCandidates(preferred);
  return spawnPythonCandidate(candidates, 0, payloadJson, effectiveTimeout, signal, workspaceRoot);
}

/**
 * HTTP-Handler für GET/POST /api/tools/python (für server.mjs und Vite Dev-Server).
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

  if (req.method === 'GET') {
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    const probe = await probeLocalPython({ timeoutMs: 3000, signal: ac.signal });
    sendJson(
      res,
      200,
      {
        ok: true,
        runner: 'node',
        pythonAvailable: probe.pythonAvailable,
        pythonVersion: probe.pythonVersion,
        pythonCommand: probe.pythonCommand,
        error: probe.error,
      },
      { ...corsHeaders, 'Cache-Control': 'no-store' },
    );
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Nur GET oder POST erlaubt.' }, corsHeaders);
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err.message || 'Ungültige Anfrage.' }, corsHeaders);
    return;
  }

  if (typeof req.setTimeout === 'function') req.setTimeout(0);
  if (typeof res.setTimeout === 'function') res.setTimeout(0);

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
      workspaceRoot: typeof body?.workspaceRoot === 'string' ? body.workspaceRoot : '',
    });
    sendJson(res, 200, { ok: true, result }, corsHeaders);
  } catch (err) {
    if (err?.code === 'ABORTED') return;
    const status = err?.code === 'TIMEOUT' ? 408 : 500;
    sendJson(res, status, { ok: false, error: err?.message || String(err) }, corsHeaders);
  }
}

function openNativeFolderDialog({ initialPath = '', title = 'Workspace-Ordner auswählen', signal = null } = {}) {
  return new Promise((resolve, reject) => {
    let validInitial = '';
    if (typeof initialPath === 'string' && initialPath.trim()) {
      try {
        const resolved = path.resolve(initialPath.trim());
        if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
          validInitial = resolved;
        }
      } catch {
        // ignorieren
      }
    }

    const safeTitle = String(title || 'Workspace-Ordner auswählen').replace(/[\r\n]/g, ' ').trim();
    const spawnEnv = {
      ...process.env,
      PICKER_INITIAL_PATH: validInitial,
      PICKER_TITLE: safeTitle,
    };

    let cmd;
    let cmdArgs;
    if (process.platform === 'win32') {
      const psScript = [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        '$OutputEncoding = [System.Text.Encoding]::UTF8',
        'Add-Type -AssemblyName System.Windows.Forms',
        '[System.Windows.Forms.Application]::EnableVisualStyles()',
        '$owner = New-Object System.Windows.Forms.Form',
        '$owner.TopMost = $true',
        '$owner.StartPosition = "CenterScreen"',
        '$owner.Opacity = 0',
        '$owner.ShowInTaskbar = $false',
        '$owner.Size = New-Object System.Drawing.Size(1, 1)',
        '$owner.Show()',
        '$owner.Activate()',
        '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$dlg.Description = $env:PICKER_TITLE',
        '$dlg.UseDescriptionForTitle = $true',
        '$dlg.ShowNewFolderButton = $true',
        'if ($env:PICKER_INITIAL_PATH -and (Test-Path -LiteralPath $env:PICKER_INITIAL_PATH)) { $dlg.SelectedPath = $env:PICKER_INITIAL_PATH }',
        '$res = $dlg.ShowDialog($owner)',
        '$owner.Close()',
        '$owner.Dispose()',
        'if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dlg.SelectedPath) { [Console]::Out.Write($dlg.SelectedPath) }',
      ].join('; ');
      cmd = 'powershell.exe';
      cmdArgs = ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript];
    } else if (process.platform === 'darwin') {
      const osaScript = validInitial
        ? `POSIX path of (choose folder with prompt (system attribute "PICKER_TITLE") default location (POSIX file (system attribute "PICKER_INITIAL_PATH")))`
        : `POSIX path of (choose folder with prompt (system attribute "PICKER_TITLE"))`;
      cmd = 'osascript';
      cmdArgs = ['-e', osaScript];
    } else {
      cmd = 'zenity';
      cmdArgs = ['--file-selection', '--directory', `--title=${safeTitle}`];
      if (validInitial) {
        cmdArgs.push(`--filename=${validInitial.endsWith('/') ? validInitial : `${validInitial}/`}`);
      }
    }

    let proc;
    try {
      proc = spawn(cmd, cmdArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: spawnEnv,
      });
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    let aborted = false;
    let stdout = '';
    let stderr = '';

    const onAbort = () => {
      aborted = true;
      try {
        if (!proc.killed) proc.kill();
      } catch {
        // ignorieren
      }
    };

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });

    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Ordner-Dialog konnte nicht gestartet werden (${cmd}): ${err.message || err}`));
    });

    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (aborted) {
        const abortErr = new Error('Ordner-Auswahl abgebrochen.');
        abortErr.code = 'ABORTED';
        reject(abortErr);
        return;
      }

      const selected = stdout.trim();
      if (!selected) {
        // Benutzer hat Abbrechen geklickt (bei macOS/zenity oft Exit-Code 1)
        if (code === 0 || process.platform === 'darwin' || process.platform === 'linux') {
          resolve({ cancelled: true, path: '' });
          return;
        }
        reject(new Error((stderr || `Ordner-Dialog beendet mit Code ${code}`).trim()));
        return;
      }

      resolve({ cancelled: false, path: selected });
    });
  });
}

/**
 * HTTP-Handler für POST /api/tools/pick-folder (öffnet den nativen Ordner-Auswahldialog).
 */
export async function handleFolderPickerRequest(req, res) {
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

  let body = {};
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err.message || 'Ungültige Anfrage.' }, corsHeaders);
    return;
  }

  if (typeof req.setTimeout === 'function') req.setTimeout(0);
  if (typeof res.setTimeout === 'function') res.setTimeout(0);

  const ac = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) ac.abort();
  });

  try {
    const result = await openNativeFolderDialog({
      initialPath: typeof body?.initialPath === 'string' ? body.initialPath : '',
      title: typeof body?.title === 'string' ? body.title : 'Workspace-Ordner auswählen',
      signal: ac.signal,
    });
    sendJson(res, 200, { ok: true, cancelled: result.cancelled, path: result.path }, corsHeaders);
  } catch (err) {
    if (err?.code === 'ABORTED') return;
    sendJson(res, 500, { ok: false, error: err?.message || String(err) }, corsHeaders);
  }
}
