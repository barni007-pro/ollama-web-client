// Persistenz, Validierung, Migration und JSON-Import/-Export für Ollama-Server-Profile

export const SERVERS_STORAGE_KEY = 'ollama_servers';
export const ACTIVE_SERVER_STORAGE_KEY = 'ollama_active_server_id';

export function generateServerId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `srv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `srv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Normalisiert eine Server-URL (entfernt führende/nachfolgende Leerzeichen und abschließende Slashes). */
export function normalizeServerUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed === '/') return '/';
  return trimmed.replace(/\/+$/, '');
}

/** Leitet einen sinnvollen Standardnamen aus einer URL ab (für Migration bestehender Einstellungen). */
export function deriveServerNameFromUrl(url) {
  const normalized = normalizeServerUrl(url);
  if (!normalized || normalized === '/ollama') return 'Lokal (Ollama)';
  if (normalized.startsWith('/')) return `Proxy (${normalized})`;
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') {
      return parsed.port && parsed.port !== '11434'
        ? `Lokal (${parsed.host})`
        : 'Lokal (Ollama)';
    }
    return parsed.host;
  } catch {
    return normalized;
  }
}

/** Normalisiert ein Server-Objekt in die kanonische Struktur. */
export function normalizeServer(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Server muss ein JSON-Objekt sein.');
  }

  const url = normalizeServerUrl(typeof raw.url === 'string' ? raw.url : '');
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const name = rawName || (url ? deriveServerNameFromUrl(url) : '');
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateServerId(),
    name,
    url,
    apiKey,
  };
}

/**
 * Validiert ein normalisiertes Server-Profil.
 * @returns {string|null} Fehlercode oder null, wenn gültig.
 */
export function validateServer(server) {
  if (!server || typeof server !== 'object') return 'SERVER_INVALID';
  if (!server.name || !server.name.trim()) return 'SERVER_NAME_REQUIRED';
  if (!server.url || !server.url.trim()) return 'SERVER_URL_REQUIRED';

  const url = server.url.trim();
  if (url.startsWith('/')) {
    return null; // Relativer Proxy-Pfad (z. B. /ollama) ist erlaubt
  }
  if (!/^https?:\/\//i.test(url)) {
    return 'SERVER_URL_INVALID';
  }
  try {
    const parsed = new URL(url);
    if (!parsed.hostname) return 'SERVER_URL_INVALID';
  } catch {
    return 'SERVER_URL_INVALID';
  }
  return null;
}

/** Erzeugt die initiale Server-Liste (inkl. Migration bestehender ollama_url / ollama_api_key). */
export function createDefaultServers(defaultUrl = 'http://localhost:11434') {
  const legacyUrl = normalizeServerUrl(localStorage.getItem('ollama_url') || '') || normalizeServerUrl(defaultUrl);
  const legacyApiKey = (localStorage.getItem('ollama_api_key') || '').trim();

  const initial = normalizeServer({
    id: 'default_server',
    name: deriveServerNameFromUrl(legacyUrl),
    url: legacyUrl,
    apiKey: legacyApiKey,
  });

  return [initial];
}

/** Lädt alle gespeicherten Server; migriert beim ersten Start bestehende Einstellungen. */
export function loadServers(defaultUrl = 'http://localhost:11434') {
  try {
    const raw = localStorage.getItem(SERVERS_STORAGE_KEY);
    if (raw === null) {
      const defaults = createDefaultServers(defaultUrl);
      saveServers(defaults);
      if (defaults[0]) {
        setActiveServerId(defaults[0].id);
      }
      return defaults;
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result = [];
    for (const item of parsed) {
      try {
        const normalized = normalizeServer(item);
        if (!validateServer(normalized)) {
          result.push(normalized);
        }
      } catch {
        // Ungültige Einträge überspringen
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function saveServers(servers) {
  localStorage.setItem(SERVERS_STORAGE_KEY, JSON.stringify(servers));
}

export function getActiveServerId() {
  return localStorage.getItem(ACTIVE_SERVER_STORAGE_KEY) || '';
}

export function setActiveServerId(id) {
  if (id) {
    localStorage.setItem(ACTIVE_SERVER_STORAGE_KEY, id);
  } else {
    localStorage.removeItem(ACTIVE_SERVER_STORAGE_KEY);
  }
}

/** Liefert das aktuell aktive Server-Profil (Fallback: erster Server in der Liste). */
export function getActiveServer(defaultUrl = 'http://localhost:11434') {
  const servers = loadServers(defaultUrl);
  if (servers.length === 0) return null;
  const activeId = getActiveServerId();
  const found = servers.find((s) => s.id === activeId);
  if (found) return found;
  setActiveServerId(servers[0].id);
  return servers[0];
}

export function upsertServer(server, defaultUrl = 'http://localhost:11434') {
  const normalized = normalizeServer(server);
  const err = validateServer(normalized);
  if (err) throw new Error(err);

  const servers = loadServers(defaultUrl);
  const idx = servers.findIndex((s) => s.id === normalized.id);
  if (idx >= 0) {
    servers[idx] = normalized;
  } else {
    servers.push(normalized);
  }
  saveServers(servers);
  if (!getActiveServerId() || servers.length === 1) {
    setActiveServerId(normalized.id);
  }
  return { servers, server: normalized };
}

export function deleteServer(id, defaultUrl = 'http://localhost:11434') {
  const servers = loadServers(defaultUrl).filter((s) => s.id !== id);
  saveServers(servers);
  if (getActiveServerId() === id) {
    setActiveServerId(servers[0]?.id || '');
  }
  return servers;
}

/** Erzeugt JSON für den Export eines einzelnen Servers. */
export function serializeServerForExport(server) {
  const normalized = normalizeServer(server);
  return JSON.stringify(normalized, null, 2);
}

/** Erzeugt JSON für den Export aller Server. */
export function serializeAllServersForExport(servers) {
  return JSON.stringify(
    {
      format: 'ollama-web-client-servers',
      version: 1,
      exportedAt: new Date().toISOString(),
      servers: servers.map((s) => normalizeServer(s)),
    },
    null,
    2,
  );
}

/**
 * Parst und validiert importiertes JSON (einzelner Server, Array oder Export-Wrapper).
 * @param {string} jsonText
 * @returns {Array<object>}
 */
export function parseImportedServersJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('INVALID_JSON');
  }

  let items;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.servers)) {
    items = parsed.servers;
  } else if (parsed && typeof parsed === 'object' && typeof parsed.url === 'string') {
    items = [parsed];
  } else {
    throw new Error('INVALID_FORMAT');
  }

  const valid = [];
  for (const raw of items) {
    const normalized = normalizeServer(raw);
    const err = validateServer(normalized);
    if (err) {
      throw new Error(err);
    }
    valid.push(normalized);
  }

  if (valid.length === 0) {
    throw new Error('NO_VALID_SERVERS');
  }

  return valid;
}

/**
 * Fügt importierte Server in den bestehenden Speicher ein.
 * Existiert bereits ein Server mit gleicher ID oder gleicher URL (case-insensitiv), wird er aktualisiert;
 * andernfalls als neuer Server angehängt.
 */
export function importServers(importedList, defaultUrl = 'http://localhost:11434') {
  const existing = loadServers(defaultUrl);
  let added = 0;
  let updated = 0;

  for (const incoming of importedList) {
    const normalized = normalizeServer(incoming);
    const byId = existing.findIndex((s) => s.id === normalized.id);
    const byUrl = existing.findIndex(
      (s) => s.url.toLowerCase() === normalized.url.toLowerCase(),
    );
    const targetIdx = byId >= 0 ? byId : byUrl;

    if (targetIdx >= 0) {
      normalized.id = existing[targetIdx].id;
      existing[targetIdx] = normalized;
      updated++;
    } else {
      existing.push(normalized);
      added++;
    }
  }

  saveServers(existing);
  if (!getActiveServerId() && existing[0]) {
    setActiveServerId(existing[0].id);
  }
  return { servers: existing, added, updated };
}
