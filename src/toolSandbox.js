// Isolierte Web-Worker-Sandbox für die Ausführung von Nutzer-Tools

function getToolProxyUrl() {
  if (typeof window === 'undefined') return '';
  const proto = window.location?.protocol;
  const origin = window.location?.origin;
  if ((proto === 'http:' || proto === 'https:') && origin && origin !== 'null') {
    return `${origin}/api/tools/proxy`;
  }
  return '';
}

/**
 * Erzeugt den Worker-Quellcode, der `importScripts` deaktiviert,
 * `fetch()` mit einem automatischen Same-Origin-CORS-Proxy-Fallback versieht
 * und den Nutzer-Code innerhalb einer async-Funktion mit Parameter `args` ausführt.
 */
function buildWorkerSource(userCode, proxyUrl = '') {
  return `"use strict";
try {
  Object.defineProperty(self, 'importScripts', {
    value: function importScriptsDisabled() {
      throw new Error('importScripts ist in der Tool-Sandbox deaktiviert.');
    },
    writable: false,
    configurable: false,
  });
} catch {
  self.importScripts = function importScriptsDisabled() {
    throw new Error('importScripts ist in der Tool-Sandbox deaktiviert.');
  };
}

(function () {
  const rawFetch = typeof self.fetch === 'function' ? self.fetch.bind(self) : null;
  const toolProxyUrl = ${JSON.stringify(proxyUrl)};
  if (!rawFetch || !toolProxyUrl) return;

  let proxyOrigin = '';
  try {
    proxyOrigin = new URL(toolProxyUrl).origin;
  } catch {
    return;
  }

  function canUseToolProxy(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return false;
    if (urlStr.startsWith(toolProxyUrl)) return false;
    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (parsed.origin === proxyOrigin) return false;
      return true;
    } catch {
      return false;
    }
  }

  self.fetch = async function __proxiedFetch(input, init) {
    const isRequestObj = typeof Request !== 'undefined' && input instanceof Request;
    const rawUrl = isRequestObj ? input.url : String(input ?? '');

    try {
      return await rawFetch(input, init);
    } catch (directErr) {
      if (
        directErr?.name === 'AbortError' ||
        directErr?.name === 'TimeoutError' ||
        init?.signal?.aborted ||
        (isRequestObj && input.signal?.aborted) ||
        !canUseToolProxy(rawUrl)
      ) {
        throw directErr;
      }

      const proxyHeaders = new Headers(
        init?.headers !== undefined ? init.headers : (isRequestObj ? input.headers : undefined),
      );
      proxyHeaders.set('X-Tool-Target', rawUrl);

      const method = (init?.method || (isRequestObj ? input.method : 'GET')).toUpperCase();
      const proxyInit = {
        method,
        headers: proxyHeaders,
        signal: init?.signal || (isRequestObj ? input.signal : undefined),
      };
      if (method !== 'GET' && method !== 'HEAD') {
        if (init && init.body !== undefined) {
          proxyInit.body = init.body;
        } else if (isRequestObj && input.body !== null) {
          proxyInit.body = await input.clone().arrayBuffer();
        }
      }

      let proxyRes;
      try {
        proxyRes = await rawFetch(toolProxyUrl, proxyInit);
      } catch {
        throw directErr;
      }

      if (proxyRes.headers.get('x-tool-proxy') !== '1') {
        throw directErr;
      }
      return proxyRes;
    }
  };
})();

async function __runUserTool(args) {
${userCode}
}

function __serializeResult(value) {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

self.onmessage = async function (event) {
  const args = event && event.data !== undefined ? event.data : {};
  try {
    const result = await __runUserTool(args);
    self.postMessage({ ok: true, result: __serializeResult(result) });
  } catch (err) {
    const message = err instanceof Error
      ? (err.name && err.message ? err.name + ': ' + err.message : err.message || String(err))
      : String(err);
    self.postMessage({ ok: false, error: message });
  }
};
`;
}

/**
 * Führt JavaScript-Code sicher in einem isolierten Web Worker aus.
 *
 * @param {string} userCode - JavaScript-Body, der auf `args` zugreifen und per `return` liefern darf.
 * @param {object} [args={}] - Argumente, die dem Tool übergeben werden.
 * @param {number} [timeoutMs=5000] - Harter Timeout in Millisekunden.
 * @param {AbortSignal} [signal] - Optionales AbortSignal zum vorzeitigen Abbruch.
 * @returns {Promise<string>} Serialisiertes Ergebnis als String.
 */
export function runToolInSandbox(userCode, args = {}, timeoutMs = 5000, signal = null) {
  return new Promise((resolve, reject) => {
    if (typeof userCode !== 'string' || !userCode.trim()) {
      reject(new Error('Tool-Code darf nicht leer sein.'));
      return;
    }

    if (signal?.aborted) {
      const abortErr = new Error('Tool-Ausführung abgebrochen.');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 5000;
    const source = buildWorkerSource(userCode, getToolProxyUrl());
    const blob = new Blob([source], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);

    let worker = null;
    let settled = false;
    let timerId = null;

    const cleanup = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // ignorieren
        }
        worker = null;
      }
      URL.revokeObjectURL(blobUrl);
    };

    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      const abortErr = new Error('Tool-Ausführung abgebrochen.');
      abortErr.name = 'AbortError';
      finishReject(abortErr);
    };

    try {
      worker = new Worker(blobUrl);
    } catch (err) {
      finishReject(new Error(`Web Worker konnte nicht gestartet werden: ${err.message || err}`));
      return;
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    timerId = setTimeout(() => {
      finishReject(new Error(`Timeout: Tool-Ausführung nach ${effectiveTimeout} ms abgebrochen.`));
    }, effectiveTimeout);

    worker.onmessage = (event) => {
      const data = event?.data;
      if (!data || typeof data !== 'object') {
        finishReject(new Error('Ungültige Antwort aus der Tool-Sandbox.'));
        return;
      }
      if (data.ok) {
        finishResolve(typeof data.result === 'string' ? data.result : String(data.result ?? ''));
      } else {
        finishReject(new Error(data.error || 'Unbekannter Laufzeitfehler im Tool.'));
      }
    };

    worker.onerror = (event) => {
      // Syntaxfehler oder nicht abgefangene Fehler im Worker
      event.preventDefault?.();
      const msg = event?.message || 'Syntax- oder Laufzeitfehler im Tool-Code.';
      finishReject(new Error(msg));
    };

    worker.onmessageerror = () => {
      finishReject(new Error('Daten konnten nicht mit der Tool-Sandbox ausgetauscht werden.'));
    };

    try {
      // Argumente klonbar übergeben
      const safeArgs = args && typeof args === 'object' ? args : {};
      worker.postMessage(safeArgs);
    } catch (err) {
      finishReject(new Error(`Argumente konnten nicht an die Sandbox übergeben werden: ${err.message || err}`));
    }
  });
}

const LOCAL_RUNNER_BASE_FALLBACK = 'http://127.0.0.1:4173';
const PYTHON_RUNNER_URL_STORAGE_KEY = 'ollama_python_runner_url';

export function getCustomPythonRunnerUrl() {
  try {
    return (localStorage.getItem(PYTHON_RUNNER_URL_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setCustomPythonRunnerUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const normalized = trimmed
    .replace(/\/api\/tools\/python\/?$/i, '')
    .replace(/\/+$/, '');
  try {
    if (normalized) {
      localStorage.setItem(PYTHON_RUNNER_URL_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(PYTHON_RUNNER_URL_STORAGE_KEY);
    }
  } catch {
    // ignorieren
  }
  return normalized;
}

function getLocalRunnerEndpoints(apiPath) {
  const endpoints = [];
  const custom = getCustomPythonRunnerUrl();
  if (custom) {
    const base = custom.replace(/\/api\/tools\/python\/?$/i, '').replace(/\/+$/, '');
    endpoints.push(`${base}${apiPath}`);
  }

  endpoints.push(apiPath);

  if (typeof window !== 'undefined') {
    const host = (window.location?.hostname || '').toLowerCase();
    const isLocalSameHost = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    const fallback = `${LOCAL_RUNNER_BASE_FALLBACK}${apiPath}`;
    if (!isLocalSameHost && !endpoints.includes(fallback)) {
      endpoints.push(fallback);
    }
  }

  return endpoints;
}

export function getPythonRunnerEndpoints() {
  return getLocalRunnerEndpoints('/api/tools/python');
}

/**
 * Prüft die Erreichbarkeit des lokalen PythonRunners inkl. Python-Interpreter-Check.
 * Unterstützt sowohl den neuen GET-Health-Check als auch ältere Runner (HTTP 405 mit JSON { ok: false }).
 *
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs=4000]
 * @returns {Promise<{
 *   status: 'online' | 'no-python' | 'offline',
 *   reachable: boolean,
 *   pythonAvailable: boolean | null,
 *   pythonVersion: string,
 *   pythonCommand: string,
 *   runner: string,
 *   endpoint: string,
 *   error: string,
 *   legacy: boolean,
 *   triedEndpoints: string[]
 * }>}
 */
export async function checkPythonRunnerStatus({ timeoutMs = 4000 } = {}) {
  const endpoints = getPythonRunnerEndpoints();
  let lastError = '';

  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);

    let res;
    try {
      res = await fetch(endpoint, {
        method: 'GET',
        cache: 'no-store',
        signal: ac.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const reason = err?.name === 'AbortError' ? `Timeout (${timeoutMs} ms)` : (err?.message || String(err));
      lastError = `${endpoint}: ${reason}`;
      continue;
    }
    clearTimeout(timer);

    let data = null;
    try {
      data = await res.json();
    } catch {
      lastError = `${endpoint}: HTTP ${res.status}`;
      continue;
    }

    if (res.ok && data?.ok === true) {
      const pythonAvailable = data.pythonAvailable !== false;
      return {
        status: pythonAvailable ? 'online' : 'no-python',
        reachable: true,
        pythonAvailable,
        pythonVersion: typeof data.pythonVersion === 'string' ? data.pythonVersion : '',
        pythonCommand: typeof data.pythonCommand === 'string' ? data.pythonCommand : '',
        runner: typeof data.runner === 'string' ? data.runner : '',
        endpoint,
        error: typeof data.error === 'string' ? data.error : '',
        legacy: false,
        triedEndpoints: endpoints,
      };
    }

    // Älterer PythonRunner ohne GET-Health-Check antwortet auf GET mit 405 + JSON { ok: false, error: 'Nur POST erlaubt.' }
    if (res.status === 405 && data && data.ok === false && typeof data.error === 'string') {
      return {
        status: 'online',
        reachable: true,
        pythonAvailable: null,
        pythonVersion: '',
        pythonCommand: '',
        runner: '',
        endpoint,
        error: '',
        legacy: true,
        triedEndpoints: endpoints,
      };
    }

    if (data && typeof data.error === 'string' && data.error.trim()) {
      lastError = `${endpoint}: ${data.error.trim()}`;
    } else {
      lastError = `${endpoint}: HTTP ${res.status}`;
    }
  }

  return {
    status: 'offline',
    reachable: false,
    pythonAvailable: false,
    pythonVersion: '',
    pythonCommand: '',
    runner: '',
    endpoint: endpoints[0] || '/api/tools/python',
    error: lastError,
    legacy: false,
    triedEndpoints: endpoints,
  };
}

/**
 * Führt Python-Code über den lokalen Server-Endpoint (/api/tools/python) aus.
 * Wenn die App über einen Remote-/Docker-Server (z. B. Nginx auf NAS) läuft,
 * wird automatisch auf den lokalen Client-Runner (http://127.0.0.1:4173/api/tools/python) ausgewichen.
 *
 * @param {string} userCode - Python-Quellcode.
 * @param {object} [args={}] - Argumente, die dem Tool übergeben werden.
 * @param {number} [timeoutMs=15000] - Timeout in Millisekunden.
 * @param {AbortSignal} [signal] - Optionales AbortSignal zum vorzeitigen Abbruch.
 * @param {string} [toolName=''] - Optionaler Tool-Name (für sys.argv[1]).
 * @returns {Promise<string>} Ausgabe von stdout als String.
 */
export async function runPythonTool(userCode, args = {}, timeoutMs = 15000, signal = null, toolName = '') {
  if (typeof userCode !== 'string' || !userCode.trim()) {
    throw new Error('Python-Code darf nicht leer sein.');
  }

  if (signal?.aborted) {
    const abortErr = new Error('Tool-Ausführung abgebrochen.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000;
  let workspaceRoot = '';
  try {
    workspaceRoot = (localStorage.getItem('ollama_coding_workspace_root') || '').trim();
  } catch {
    // ignorieren
  }
  const payload = JSON.stringify({
    script: userCode,
    args: args && typeof args === 'object' ? args : {},
    name: typeof toolName === 'string' ? toolName : '',
    timeoutMs: effectiveTimeout,
    workspaceRoot,
  });

  const endpoints = getPythonRunnerEndpoints();
  let lastUnavailableError = '';

  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    const hasNext = i + 1 < endpoints.length;

    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: signal || undefined,
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        const abortErr = new Error('Tool-Ausführung abgebrochen.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      lastUnavailableError = `${endpoint}: ${err?.message || err}`;
      if (hasNext) continue;
      throw new Error(
        `Lokaler Python-Runner nicht erreichbar (${lastUnavailableError}). ` +
          'Bitte starte den lokalen Client-Server auf deinem PC (start-app.ps1 oder "node server.mjs"), damit Python-Tools lokal ausgeführt werden können.',
      );
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      lastUnavailableError = `${endpoint}: HTTP ${res.status} (kein JSON)`;
      if (hasNext) continue;
      throw new Error(
        'Der lokale Python-Runner (/api/tools/python) ist nicht erreichbar. ' +
          'Bitte starte den lokalen Server auf deinem PC (start-app.ps1 oder "node server.mjs").',
      );
    }

    if ((res.status === 404 || res.status === 405) && hasNext) {
      lastUnavailableError = `${endpoint}: HTTP ${res.status}`;
      continue;
    }

    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `Python-Ausführung fehlgeschlagen (HTTP ${res.status}).`);
    }

    return typeof data.result === 'string' ? data.result : String(data.result ?? '');
  }

  throw new Error(
    `Lokaler Python-Runner nicht erreichbar (${lastUnavailableError || 'unbekannter Fehler'}). ` +
      'Bitte starte den lokalen Server auf deinem PC (start-app.ps1 oder "node server.mjs").',
  );
}

/**
 * Führt ein Tool entsprechend seiner Runtime ('javascript' oder 'python') aus.
 */
export function executeTool(toolDef, args = {}, signal = null) {
  const runtime = toolDef?.runtime === 'python' ? 'python' : 'javascript';
  const script = toolDef?.script ?? '';
  const timeoutMs = toolDef?.timeoutMs ?? 5000;
  const toolName = toolDef?.schema?.function?.name ?? toolDef?.name ?? '';

  if (runtime === 'python') {
    return runPythonTool(script, args, timeoutMs, signal, toolName);
  }
  return runToolInSandbox(script, args, timeoutMs, signal);
}

/**
 * Öffnet den nativen Ordner-Auswahldialog über den lokalen Server (/api/tools/pick-folder).
 * @param {object} [opts]
 * @param {string} [opts.initialPath='']
 * @param {string} [opts.title='']
 * @returns {Promise<{ cancelled: boolean, path: string }>}
 */
export async function pickLocalFolder({ initialPath = '', title = '' } = {}) {
  const endpoints = getLocalRunnerEndpoints('/api/tools/pick-folder');
  const payload = JSON.stringify({
    initialPath: typeof initialPath === 'string' ? initialPath : '',
    title: typeof title === 'string' ? title : '',
  });

  let lastUnavailableError = '';

  for (let i = 0; i < endpoints.length; i++) {
    const endpoint = endpoints[i];
    const hasNext = i + 1 < endpoints.length;

    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
    } catch (err) {
      lastUnavailableError = `${endpoint}: ${err?.message || err}`;
      if (hasNext) continue;
      throw new Error(
        `Lokaler Ordner-Dialog nicht erreichbar (${lastUnavailableError}). ` +
          'Bitte starte den lokalen Server (start-app.ps1 oder "node server.mjs").',
      );
    }

    let data = null;
    try {
      data = await res.json();
    } catch {
      lastUnavailableError = `${endpoint}: HTTP ${res.status}`;
      if (hasNext) continue;
      throw new Error(
        'Der lokale Ordner-Dialog (/api/tools/pick-folder) ist nicht erreichbar. ' +
          'Bitte starte den lokalen Server neu (start-app.ps1 oder "node server.mjs").',
      );
    }

    if ((res.status === 404 || res.status === 405) && hasNext) {
      lastUnavailableError = `${endpoint}: HTTP ${res.status}`;
      continue;
    }

    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `Ordner-Auswahl fehlgeschlagen (HTTP ${res.status}).`);
    }

    return {
      cancelled: Boolean(data.cancelled),
      path: typeof data.path === 'string' ? data.path : '',
    };
  }

  throw new Error(`Lokaler Ordner-Dialog nicht erreichbar (${lastUnavailableError || 'unbekannter Fehler'}).`);
}
