// Kleiner Client für die Ollama REST-API

// Debug-Hook: kann von außen gesetzt werden, um Request/Response zu loggen
export const debugHooks = {
  onRequest: null,   // (method, url, body) => void
  onResponse: null,  // (method, url, status, bodyText) => void
  onError: null,     // (method, url, error) => void
};

/** Prüft, ob ein Hostname eine lokale Loopback-Adresse ist (localhost / 127.x.x.x / ::1). */
function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || host === '127.0.0.1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * Korrigiert Streaming-WAV-Header (RIFF-/data-Größe 0 oder 0xFFFFFFFF),
 * damit Browser-Player Dauer/Seeking korrekt darstellen und Downloads valide sind.
 */
function fixWavHeaderIfNeeded(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 44) return arrayBuffer;
  const view = new DataView(arrayBuffer);
  const riff =
    view.getUint8(0) === 0x52 && // R
    view.getUint8(1) === 0x49 && // I
    view.getUint8(2) === 0x46 && // F
    view.getUint8(3) === 0x46;   // F
  const wave =
    view.getUint8(8) === 0x57 && // W
    view.getUint8(9) === 0x41 && // A
    view.getUint8(10) === 0x56 && // V
    view.getUint8(11) === 0x45;   // E
  if (!riff || !wave) return arrayBuffer;

  const isStreamingPlaceholder = (size, maxValid) =>
    size === 0 || size === 0xffffffff || size === 0x7fffffff || size > maxValid;

  const expectedRiffSize = arrayBuffer.byteLength - 8;
  const currentRiffSize = view.getUint32(4, true);
  let patched = null;
  const ensurePatchedView = () => {
    if (!patched) {
      patched = arrayBuffer.slice(0);
    }
    return new DataView(patched);
  };

  if (isStreamingPlaceholder(currentRiffSize, expectedRiffSize)) {
    ensurePatchedView().setUint32(4, expectedRiffSize, true);
  }

  let offset = 12;
  while (offset + 8 <= arrayBuffer.byteLength) {
    const isData =
      view.getUint8(offset) === 0x64 &&     // d
      view.getUint8(offset + 1) === 0x61 && // a
      view.getUint8(offset + 2) === 0x74 && // t
      view.getUint8(offset + 3) === 0x61;   // a
    const chunkSize = view.getUint32(offset + 4, true);
    if (isData) {
      const remaining = arrayBuffer.byteLength - (offset + 8);
      if (isStreamingPlaceholder(chunkSize, remaining)) {
        ensurePatchedView().setUint32(offset + 4, remaining, true);
      }
      break;
    }
    if (chunkSize === 0 && offset + 8 >= arrayBuffer.byteLength) break;
    // Subchunks sind auf gerade Byte-Grenzen ausgerichtet
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  return patched || arrayBuffer;
}

export class OllamaClient {
  constructor(baseUrl, options = '') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    const opts = typeof options === 'string' ? { apiKey: options } : (options ?? {});
    this.apiKey = (opts.apiKey ?? '').trim();
    this.proxyAuth = (opts.proxyAuth ?? '').trim();
    this.onProxyAuthRequired = typeof opts.onProxyAuthRequired === 'function' ? opts.onProxyAuthRequired : null;
    this.proxyAvailable = null; // null = unbekannt, true = verfügbar, false = direkt verbinden
    this.preferProxyOnRemote = false; // merkt sich bei Remote-Hosting, wenn Direktzugriff an CORS scheiterte
  }

  /** Erstellt Request-Header inkl. optionalem Authorization-Header. */
  buildHeaders(extra = {}) {
    const headers = { ...extra };
    if (this.apiKey) {
      headers.Authorization = /^Bearer\s+/i.test(this.apiKey)
        ? this.apiKey
        : `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  /** Prüft, ob die Web-App selbst lokal (localhost / 127.x.x.x / ::1) ausgeliefert wird. */
  isLocalPage() {
    if (typeof window === 'undefined' || !window.location?.href) return false;
    try {
      return isLoopbackHost(new URL(window.location.href).hostname);
    } catch {
      return false;
    }
  }

  /** Prüft, ob für diese Ziel-URL grundsätzlich der serverseitige /ollama-proxy genutzt werden darf. */
  canUseProxy() {
    if (this.proxyAvailable === false) return false;
    if (!/^https?:\/\//i.test(this.baseUrl)) return false;
    if (typeof window === 'undefined' || !window.location?.origin) return false;
    try {
      const targetUrl = new URL(this.baseUrl);
      const pageUrl = new URL(window.location.href);
      if (targetUrl.origin === pageUrl.origin) return false;
      // Wenn die Web-App auf einem entfernten Host (z. B. Synology/Docker) läuft, zeigt
      // localhost/127.0.0.1 aus Sicht des Remote-Proxys auf den Container statt auf den Client-PC.
      // Solche Ziele daher immer direkt vom Browser aus ansprechen.
      if (isLoopbackHost(targetUrl.hostname) && !isLoopbackHost(pageUrl.hostname)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Prüft, ob der Proxy vorrangig vor einem direkten Browser-Fetch genutzt werden soll. */
  shouldUseProxy() {
    if (!this.canUseProxy()) return false;
    // Lokal (server.mjs / Vite auf demselben PC) immer zuerst über den lokalen Proxy gehen.
    // Auf einem entfernten Host (z. B. Synology-Docker) zuerst direkt vom Client-PC versuchen
    // (damit Intranet-/VPN-Server direkt erreichbar bleiben) und bei CORS/Netzwerkfehler
    // automatisch auf /ollama-proxy zurückfallen.
    return this.isLocalPage() || this.preferProxyOnRemote;
  }

  /** Führt einen Request über /ollama-proxy aus; gibt null zurück, wenn kein Proxy existiert. */
  async requestViaProxy(path, directHeaders, buildOpts) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const proxyHeaders = { ...directHeaders, 'X-Ollama-Target': this.baseUrl };
      if (this.proxyAuth) {
        proxyHeaders['X-Proxy-Authorization'] = this.proxyAuth;
      }
      const proxyRes = await fetch(`/ollama-proxy${path}`, buildOpts(proxyHeaders));
      if (proxyRes.headers?.get?.('x-ollama-proxy') === '1') {
        this.proxyAvailable = true;
        if (
          proxyRes.headers.get('x-ollama-proxy-auth-required') === '1'
          && this.onProxyAuthRequired
          && attempt < 2
        ) {
          const proxyHost = proxyRes.headers.get('x-ollama-proxy-host') || '';
          const proxyUser = proxyRes.headers.get('x-ollama-proxy-user') || '';
          const authHeader = await this.onProxyAuthRequired({
            proxyHost,
            proxyUser,
            retry: attempt > 0 || Boolean(this.proxyAuth),
          });
          if (!authHeader) return proxyRes;
          this.proxyAuth = authHeader;
          continue;
        }
        return proxyRes;
      }
      // Proxy-Endpunkt nicht vorhanden (z. B. reines statisches Hosting)
      this.proxyAvailable = false;
      return null;
    }
    return null;
  }

  /** Sendet einen Request (lokal über /ollama-proxy; auf Remote-Hosts direkt mit automatischem Proxy-Fallback). */
  async request(path, { method, headers: extraHeaders, body, signal, timeoutMs } = {}) {
    const directHeaders = this.buildHeaders(extraHeaders);
    const buildOpts = (headers) => {
      const opts = {};
      if (method) opts.method = method;
      if (Object.keys(headers).length > 0) opts.headers = headers;
      if (body !== undefined) opts.body = body;
      if (signal) {
        opts.signal = signal;
      } else if (timeoutMs) {
        opts.signal = AbortSignal.timeout(timeoutMs);
      }
      return opts;
    };

    if (this.shouldUseProxy()) {
      const proxyRes = await this.requestViaProxy(path, directHeaders, buildOpts);
      if (proxyRes) return proxyRes;
    }

    const directOpts = buildOpts(directHeaders);
    try {
      return await fetch(`${this.baseUrl}${path}`, Object.keys(directOpts).length > 0 ? directOpts : undefined);
    } catch (directErr) {
      // Bei manuellem Abbruch oder Timeout keinen Proxy-Fallback erzwingen
      const isAbortOrTimeout =
        Boolean(signal?.aborted)
        || directErr?.name === 'AbortError'
        || directErr?.name === 'TimeoutError';
      if (!isAbortOrTimeout && !this.shouldUseProxy() && this.canUseProxy()) {
        const proxyRes = await this.requestViaProxy(path, directHeaders, buildOpts);
        if (proxyRes) {
          if (proxyRes.ok) {
            this.preferProxyOnRemote = true;
          }
          return proxyRes;
        }
      }
      throw directErr;
    }
  }

  /** Extrahiert eine lesbare Fehlermeldung aus einer fehlgeschlagenen HTTP-Antwort. */
  async readErrorMessage(res) {
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (parsed?.error) return `HTTP ${res.status}: ${parsed.error}`;
      } catch {
        // kein JSON
      }
      return `HTTP ${res.status}: ${text.slice(0, 200)}`;
    }
    return `HTTP ${res.status}`;
  }

  /** Prüft, ob der Server erreichbar ist. */
  async ping() {
    const url = `${this.baseUrl}/api/version`;
    debugHooks.onRequest?.('GET', url, '');
    const res = await this.request('/api/version', { timeoutMs: 8000 });
    if (res.ok) {
      const data = await res.json();
      debugHooks.onResponse?.('GET', url, res.status, data);
      return data;
    }
    // Manche öffentlichen Proxies / Cloud-Server (z. B. ollama.com) bieten /api/version nicht an -> Fallback auf /api/tags
    if (res.status === 404 || res.status === 405) {
      const tagsUrl = `${this.baseUrl}/api/tags`;
      debugHooks.onRequest?.('GET', tagsUrl, '');
      const tagsRes = await this.request('/api/tags', { timeoutMs: 8000 });
      if (tagsRes.ok) {
        const data = await tagsRes.json().catch(() => ({}));
        debugHooks.onResponse?.('GET', tagsUrl, tagsRes.status, data);
        return { version: '' };
      }
      const err = new Error(await this.readErrorMessage(tagsRes));
      debugHooks.onError?.('GET', tagsUrl, err);
      throw err;
    }
    const err = new Error(await this.readErrorMessage(res));
    debugHooks.onError?.('GET', url, err);
    throw err;
  }

  /** Listet lokal verfügbare Modelle. */
  async listModels() {
    const url = `${this.baseUrl}/api/tags`;
    debugHooks.onRequest?.('GET', url, '');
    const res = await this.request('/api/tags');
    if (!res.ok) {
      const err = new Error(await this.readErrorMessage(res));
      debugHooks.onError?.('GET', url, err);
      throw err;
    }
    const data = await res.json();
    debugHooks.onResponse?.('GET', url, res.status, data);
    return data.models ?? [];
  }

  /** Listet aktuell im Speicher geladene Modelle (/api/ps). */
  async listRunningModels() {
    const url = `${this.baseUrl}/api/ps`;
    debugHooks.onRequest?.('GET', url, '');
    const res = await this.request('/api/ps', { timeoutMs: 5000 });
    if (!res.ok) {
      const err = new Error(await this.readErrorMessage(res));
      debugHooks.onError?.('GET', url, err);
      throw err;
    }
    const data = await res.json();
    debugHooks.onResponse?.('GET', url, res.status, data);
    return data.models ?? [];
  }

  /** Holt detaillierte Modell-Informationen (Familie, Parameter, Kontext, Fähigkeiten). */
  async showModel(name) {
    const url = `${this.baseUrl}/api/show`;
    const body = { name };
    debugHooks.onRequest?.('POST', url, body);
    const res = await this.request('/api/show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = new Error(await this.readErrorMessage(res));
      debugHooks.onError?.('POST', url, err);
      throw err;
    }
    const data = await res.json();
    debugHooks.onResponse?.('POST', url, res.status, data);
    return data;
  }

  /**
   * Streamt eine Chat-Antwort.
   * @param {object} opts
   * @param {string} opts.model
   * @param {Array<{role: string, content: string, tool_calls?: Array<object>, tool_name?: string}>} opts.messages
   * @param {object} opts.options - Ollama-Optionen (temperature, num_predict, …)
   * @param {number|string} opts.keepAlive
   * @param {boolean|string} [opts.think]
   * @param {Array<object>} [opts.tools] - Optionale Tool-Definitionen (Ollama function schema)
   * @param {AbortSignal} opts.signal
   * @param {(chunk: string) => void} opts.onToken
   * @param {(chunk: string) => void} [opts.onThinking] - Thinking-Ausgabe (falls vom Modell geliefert)
   * @returns {Promise<object>} finale Antwort (eval_count, total_duration, tool_calls, …)
   */
  async chatStream({ model, messages, options = {}, keepAlive, think, tools, signal, onToken, onThinking }) {
    const url = `${this.baseUrl}/api/chat`;
    // `think` kann auf Root-Ebene stehen (neue Ollama-Versionen) oder pro Nachricht.
    // Wir senden beides, damit es unabhängig von der Server-Version wirkt.
    const requestBody = { model, messages, stream: true, options, keep_alive: keepAlive };
    if (think !== undefined) requestBody.think = think;
    if (Array.isArray(tools) && tools.length > 0) requestBody.tools = tools;
    debugHooks.onRequest?.('POST', url, requestBody);

    const res = await this.request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      debugHooks.onError?.('POST', url, new Error(`HTTP ${res.status}: ${text || res.statusText}`));
      throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalData = null;
    const collectedToolCalls = [];
    let collectedContent = '';

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (parsed.error) {
        debugHooks.onError?.('POST', url, new Error(parsed.error));
        throw new Error(parsed.error);
      }
      if (parsed.message?.content) {
        collectedContent += parsed.message.content;
        onToken(parsed.message.content);
      }
      if (Array.isArray(parsed.message?.tool_calls) && parsed.message.tool_calls.length > 0) {
        collectedToolCalls.push(...parsed.message.tool_calls);
      }
      // Thinking kann als String oder Array von Blöcken geliefert werden
      const thinkingValue = parsed.message?.thinking;
      if (thinkingValue && onThinking) {
        const text = Array.isArray(thinkingValue)
          ? thinkingValue.map((b) => (typeof b === 'string' ? b : b?.text ?? '')).join('')
          : String(thinkingValue);
        if (text) onThinking(text);
      }
      if (parsed.done) finalData = parsed;
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // unvollständige Zeile zurückbehalten

      for (const line of lines) {
        processLine(line);
      }
    }

    // Restliche Bytes im Decoder und verbliebenen Buffer verarbeiten
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split('\n')) {
        processLine(line);
      }
    }

    const result = finalData ? { ...finalData } : {};
    if (collectedToolCalls.length > 0) {
      result.tool_calls = collectedToolCalls;
    }

    // Finale zusammengefasste Response loggen (ohne einzelne Streaming-Chunks)
    if (debugHooks.onResponse) {
      const debugSummary = {
        ...result,
        message: {
          ...(result.message ?? { role: 'assistant' }),
          content: collectedContent,
          ...(collectedToolCalls.length > 0 ? { tool_calls: collectedToolCalls } : {}),
        },
      };
      debugHooks.onResponse('POST', url, res.status, debugSummary);
    }

    return result;
  }

  /**
   * Generiert Sprache (Text-to-Speech) über den OpenAI-kompatiblen Endpunkt /v1/audio/speech.
   * @param {object} opts
   * @param {string} opts.model
   * @param {string} opts.input
   * @param {string} [opts.voice]
   * @param {string} [opts.responseFormat='wav']
   * @param {AbortSignal} [opts.signal]
   * @returns {Promise<{blob: Blob, mimeType: string, sizeBytes: number}>}
   */
  async generateSpeech({ model, input, voice, responseFormat = 'wav', signal }) {
    const url = `${this.baseUrl}/v1/audio/speech`;
    const requestBody = {
      model,
      input,
      response_format: responseFormat,
    };
    if (typeof voice === 'string' && voice.trim()) {
      requestBody.voice = voice.trim();
    }
    debugHooks.onRequest?.('POST', url, requestBody);

    const res = await this.request('/v1/audio/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal,
    });

    if (!res.ok) {
      const err = new Error(await this.readErrorMessage(res));
      debugHooks.onError?.('POST', url, err);
      throw err;
    }

    const rawBuffer = await res.arrayBuffer();
    const rawContentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const isWav = rawContentType === 'audio/wav'
      || rawContentType === 'audio/x-wav'
      || rawContentType === 'audio/wave'
      || ((!rawContentType || rawContentType === 'application/octet-stream') && responseFormat === 'wav');
    const mimeType = isWav ? 'audio/wav' : (rawContentType || 'audio/wav');
    const buffer = isWav ? fixWavHeaderIfNeeded(rawBuffer) : rawBuffer;
    const blob = new Blob([buffer], { type: mimeType });

    debugHooks.onResponse?.('POST', url, res.status, {
      contentType: mimeType,
      bytes: blob.size,
      model,
      voice: requestBody.voice || 'default',
      response_format: responseFormat,
    });

    return {
      blob,
      mimeType,
      sizeBytes: blob.size,
    };
  }
}