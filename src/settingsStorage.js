// Persistenz, Validierung, Migration und JSON-Import/-Export für Einstellungs-Profile

export const SETTINGS_STORAGE_KEY = 'ollama_settings_profiles';
export const ACTIVE_SETTINGS_STORAGE_KEY = 'ollama_active_settings_id';

export const DEFAULT_MAX_TOOL_ITERATIONS = 20;
export const MAX_TOOL_ITERATIONS = 200;

export const NUM_CTX_OPTIONS = [
  512, 1024, 2048, 4096, 8192, 12288, 16384, 24576, 32768,
  49152, 65536, 98304, 131072, 196608, 262144,
  327680, 393216, 458752, 524288,
  655360, 786432, 917504, 1048576,
  1310720, 1572864, 1835008, 2097152,
];

export function generateSettingsId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `set_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `set_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function clampMaxToolIterations(value) {
  const num = parseInt(value, 10);
  if (!Number.isFinite(num)) return DEFAULT_MAX_TOOL_ITERATIONS;
  return Math.max(1, Math.min(MAX_TOOL_ITERATIONS, num));
}

function normalizeParam(rawParam, fallbackValue, { integer = false, min = null, max = null } = {}) {
  const enabled = Boolean(rawParam && typeof rawParam === 'object' ? rawParam.enabled : false);
  let value = rawParam && typeof rawParam === 'object' ? Number(rawParam.value) : NaN;
  if (!Number.isFinite(value)) value = fallbackValue;
  if (integer) value = Math.round(value);
  if (min !== null && value < min) value = min;
  if (max !== null && value > max) value = max;
  return { enabled, value };
}

function normalizeStopParam(rawParam) {
  const enabled = Boolean(rawParam && typeof rawParam === 'object' ? rawParam.enabled : false);
  const rawVal = rawParam && typeof rawParam === 'object' ? rawParam.value : [];
  let list = [];
  if (Array.isArray(rawVal)) {
    list = rawVal.map((item) => String(item ?? '')).filter((s) => s.trim().length > 0);
  } else if (typeof rawVal === 'string') {
    list = rawVal.split(/\r?\n/).filter((s) => s.trim().length > 0);
  }
  return { enabled, value: list };
}

/** Liefert eine frische Kopie der Standard-Einstellungswerte (ohne id/name). */
export function createDefaultSettingsValues() {
  return {
    temperature: { enabled: false, value: 0.7 },
    topP: { enabled: false, value: 0.9 },
    topK: { enabled: false, value: 40 },
    minP: { enabled: false, value: 0.05 },
    repeatPenalty: { enabled: false, value: 1.1 },
    repeatLastN: { enabled: false, value: 64 },
    presencePenalty: { enabled: false, value: 0 },
    frequencyPenalty: { enabled: false, value: 0 },
    seed: { enabled: false, value: 0 },
    maxTokens: { enabled: false, value: 0 },
    numCtx: { enabled: false, value: 2048 },
    numKeep: { enabled: false, value: 0 },
    draftNumPredict: { enabled: false, value: 0 },
    stop: { enabled: false, value: [] },
    systemPrompt: '',
    keepAlive: true,
    keepAliveDuration: '5m',
    maxToolIterations: DEFAULT_MAX_TOOL_ITERATIONS,
  };
}

/** Normalisiert ein Einstellungs-Profil in die kanonische Struktur. */
export function normalizeSettingsProfile(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Einstellungs-Profil muss ein JSON-Objekt sein.');
  }

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const numCtxParam = normalizeParam(raw.numCtx, 2048, { integer: true, min: 1 });
  const keepAliveDuration = typeof raw.keepAliveDuration === 'string' && raw.keepAliveDuration.trim()
    ? raw.keepAliveDuration.trim()
    : '5m';

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateSettingsId(),
    name,
    temperature: normalizeParam(raw.temperature, 0.7, { min: 0, max: 2 }),
    topP: normalizeParam(raw.topP, 0.9, { min: 0, max: 1 }),
    topK: normalizeParam(raw.topK, 40, { integer: true, min: 0 }),
    minP: normalizeParam(raw.minP, 0.05, { min: 0, max: 1 }),
    repeatPenalty: normalizeParam(raw.repeatPenalty, 1.1, { min: 0, max: 2 }),
    repeatLastN: normalizeParam(raw.repeatLastN, 64, { integer: true, min: -1 }),
    presencePenalty: normalizeParam(raw.presencePenalty, 0, { min: -2, max: 2 }),
    frequencyPenalty: normalizeParam(raw.frequencyPenalty, 0, { min: -2, max: 2 }),
    seed: normalizeParam(raw.seed, 0, { integer: true, min: 0 }),
    maxTokens: normalizeParam(raw.maxTokens, 0, { integer: true, min: 0 }),
    numCtx: numCtxParam,
    numKeep: normalizeParam(raw.numKeep, 0, { integer: true, min: 0 }),
    draftNumPredict: normalizeParam(raw.draftNumPredict, 0, { integer: true, min: 0 }),
    stop: normalizeStopParam(raw.stop),
    systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : '',
    keepAlive: raw.keepAlive !== false,
    keepAliveDuration,
    maxToolIterations: clampMaxToolIterations(raw.maxToolIterations),
  };
}

/**
 * Validiert ein normalisiertes Einstellungs-Profil.
 * @returns {string|null} Fehlercode oder null, wenn gültig.
 */
export function validateSettingsProfile(profile) {
  if (!profile || typeof profile !== 'object') return 'SETTINGS_INVALID';
  if (!profile.name || !profile.name.trim()) return 'SETTINGS_NAME_REQUIRED';
  return null;
}

function lsBool(key) {
  return localStorage.getItem(key) === 'true';
}

function lsNum(key, fallback) {
  const raw = localStorage.getItem(key);
  if (raw === null || raw === '') return fallback;
  const num = parseFloat(raw);
  return Number.isFinite(num) ? num : fallback;
}

/** Erzeugt die initiale Profil-Liste (inkl. Migration bestehender Einzel-Einstellungen aus localStorage). */
export function createDefaultSettingsProfiles() {
  const initial = normalizeSettingsProfile({
    id: 'default_settings',
    name: 'Standard',
    temperature: { enabled: lsBool('ollama_temperature_enabled'), value: lsNum('ollama_temperature', 0.7) },
    topP: { enabled: lsBool('ollama_top_p_enabled'), value: lsNum('ollama_top_p', 0.9) },
    topK: { enabled: lsBool('ollama_top_k_enabled'), value: lsNum('ollama_top_k', 40) },
    minP: { enabled: lsBool('ollama_min_p_enabled'), value: lsNum('ollama_min_p', 0.05) },
    presencePenalty: { enabled: lsBool('ollama_presence_penalty_enabled'), value: lsNum('ollama_presence_penalty', 0) },
    maxTokens: { enabled: lsBool('ollama_max_tokens_enabled'), value: lsNum('ollama_max_tokens', 0) },
    numCtx: { enabled: lsBool('ollama_num_ctx_enabled'), value: lsNum('ollama_num_ctx', 2048) },
    numKeep: { enabled: lsBool('ollama_num_keep_enabled'), value: lsNum('ollama_num_keep', 0) },
    draftNumPredict: { enabled: lsBool('ollama_draft_num_predict_enabled'), value: lsNum('ollama_draft_num_predict', 0) },
    systemPrompt: localStorage.getItem('ollama_system_prompt') || '',
    keepAlive: localStorage.getItem('ollama_keep_alive') !== 'false',
    keepAliveDuration: localStorage.getItem('ollama_keep_alive_duration') || '5m',
    maxToolIterations: clampMaxToolIterations(lsNum('ollama_max_tool_iterations', DEFAULT_MAX_TOOL_ITERATIONS)),
  });

  return [initial];
}

/** Lädt alle gespeicherten Einstellungs-Profile; migriert beim ersten Start bestehende Einstellungen. */
export function loadSettingsProfiles() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw === null) {
      const defaults = createDefaultSettingsProfiles();
      saveSettingsProfiles(defaults);
      if (defaults[0]) {
        setActiveSettingsId(defaults[0].id);
      }
      return defaults;
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result = [];
    for (const item of parsed) {
      try {
        const normalized = normalizeSettingsProfile(item);
        if (!validateSettingsProfile(normalized)) {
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

export function saveSettingsProfiles(profiles) {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(profiles));
}

export function getActiveSettingsId() {
  return localStorage.getItem(ACTIVE_SETTINGS_STORAGE_KEY) || '';
}

export function setActiveSettingsId(id) {
  if (id) {
    localStorage.setItem(ACTIVE_SETTINGS_STORAGE_KEY, id);
  } else {
    localStorage.removeItem(ACTIVE_SETTINGS_STORAGE_KEY);
  }
}

/** Liefert das aktuell aktive Einstellungs-Profil (Fallback: erstes Profil in der Liste). */
export function getActiveSettingsProfile() {
  const profiles = loadSettingsProfiles();
  if (profiles.length === 0) return null;
  const activeId = getActiveSettingsId();
  const found = profiles.find((p) => p.id === activeId);
  if (found) return found;
  setActiveSettingsId(profiles[0].id);
  return profiles[0];
}

export function upsertSettingsProfile(profile) {
  const normalized = normalizeSettingsProfile(profile);
  const err = validateSettingsProfile(normalized);
  if (err) throw new Error(err);

  const profiles = loadSettingsProfiles();
  const idx = profiles.findIndex((p) => p.id === normalized.id);
  if (idx >= 0) {
    profiles[idx] = normalized;
  } else {
    profiles.push(normalized);
  }
  saveSettingsProfiles(profiles);
  if (!getActiveSettingsId() || profiles.length === 1) {
    setActiveSettingsId(normalized.id);
  }
  return { profiles, profile: normalized };
}

export function deleteSettingsProfile(id) {
  const profiles = loadSettingsProfiles().filter((p) => p.id !== id);
  saveSettingsProfiles(profiles);
  if (getActiveSettingsId() === id) {
    setActiveSettingsId(profiles[0]?.id || '');
  }
  return profiles;
}

/** Erzeugt JSON für den Export eines einzelnen Einstellungs-Profils. */
export function serializeSettingsProfileForExport(profile) {
  const normalized = normalizeSettingsProfile(profile);
  return JSON.stringify(normalized, null, 2);
}

/** Erzeugt JSON für den Export aller Einstellungs-Profile. */
export function serializeAllSettingsProfilesForExport(profiles) {
  return JSON.stringify(
    {
      format: 'ollama-web-client-settings',
      version: 1,
      exportedAt: new Date().toISOString(),
      profiles: profiles.map((p) => normalizeSettingsProfile(p)),
    },
    null,
    2,
  );
}

/**
 * Parst und validiert importiertes JSON (einzelnes Profil, Array oder Export-Wrapper).
 * @param {string} jsonText
 * @returns {Array<object>}
 */
export function parseImportedSettingsJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('INVALID_JSON');
  }

  let items;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.profiles)) {
    items = parsed.profiles;
  } else if (parsed && typeof parsed === 'object' && typeof parsed.name === 'string') {
    items = [parsed];
  } else {
    throw new Error('INVALID_FORMAT');
  }

  const valid = [];
  for (const raw of items) {
    const normalized = normalizeSettingsProfile(raw);
    const err = validateSettingsProfile(normalized);
    if (err) {
      throw new Error(err);
    }
    valid.push(normalized);
  }

  if (valid.length === 0) {
    throw new Error('NO_VALID_PROFILES');
  }

  return valid;
}

/**
 * Fügt importierte Profile in den bestehenden Speicher ein.
 * Existiert bereits ein Profil mit gleicher ID oder gleichem Namen (case-insensitiv), wird es aktualisiert;
 * andernfalls als neues Profil angehängt.
 */
export function importSettingsProfiles(importedList) {
  const existing = loadSettingsProfiles();
  let added = 0;
  let updated = 0;

  for (const incoming of importedList) {
    const normalized = normalizeSettingsProfile(incoming);
    const byId = existing.findIndex((p) => p.id === normalized.id);
    const byName = existing.findIndex(
      (p) => p.name.toLowerCase() === normalized.name.toLowerCase(),
    );
    const targetIdx = byId >= 0 ? byId : byName;

    if (targetIdx >= 0) {
      normalized.id = existing[targetIdx].id;
      existing[targetIdx] = normalized;
      updated++;
    } else {
      existing.push(normalized);
      added++;
    }
  }

  saveSettingsProfiles(existing);
  if (!getActiveSettingsId() && existing[0]) {
    setActiveSettingsId(existing[0].id);
  }
  return { profiles: existing, added, updated };
}
