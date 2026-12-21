// Online-Tool-Katalog über GitHub (raw.githubusercontent.com)

import {
  compareSemver,
  normalizeTool,
  normalizeToolVersion,
  validateTool,
} from './toolStorage.js';

export const GITHUB_TOOLS_BASE_URL =
  'https://raw.githubusercontent.com/barni007-pro/ollama-web-client/main/tools';
export const GITHUB_CATALOG_INDEX_URL = `${GITHUB_TOOLS_BASE_URL}/index.json`;

function getCurrentAppVersion() {
  if (typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__) {
    return String(__APP_VERSION__);
  }
  return '1.7.2';
}

function isSafeToolFilename(file) {
  return typeof file === 'string' && /^[a-zA-Z0-9._-]+\.json$/.test(file) && !file.includes('..');
}

/**
 * Lädt die Katalog-Manifest-Datei (tools/index.json) von GitHub.
 * @returns {Promise<{ updatedAt: string, tools: Array<object> }>}
 */
export async function fetchToolCatalog(signal) {
  const url = `${GITHUB_CATALOG_INDEX_URL}?t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store', signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${res.statusText || 'Fehler'})`);
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error('INVALID_CATALOG_JSON');
  }

  if (!data || typeof data !== 'object' || !Array.isArray(data.tools)) {
    throw new Error('INVALID_CATALOG_FORMAT');
  }

  const entries = [];
  for (const raw of data.tools) {
    if (!raw || typeof raw !== 'object') continue;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const file = typeof raw.file === 'string' ? raw.file.trim() : '';
    if (!name || !isSafeToolFilename(file)) continue;

    entries.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : name,
      name,
      toolVersion: normalizeToolVersion(raw.toolVersion),
      runtime: raw.runtime === 'python' ? 'python' : 'javascript',
      requireConfirmation: Boolean(raw.requireConfirmation),
      category: typeof raw.category === 'string' ? raw.category.trim() : 'utility',
      description: typeof raw.description === 'string' ? raw.description.trim() : '',
      changelog: typeof raw.changelog === 'string' ? raw.changelog.trim() : '',
      file,
      minAppVersion: typeof raw.minAppVersion === 'string' ? raw.minAppVersion.trim() : '',
    });
  }

  return {
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
    tools: entries,
  };
}

/**
 * Lädt eine einzelne Tool-JSON-Datei aus dem GitHub-Repository.
 * @param {object} entry Katalog-Eintrag aus fetchToolCatalog()
 * @returns {Promise<object>} Normalisiertes und validiertes Tool-Objekt
 */
export async function fetchCatalogToolDefinition(entry, signal) {
  if (!entry || !isSafeToolFilename(entry.file)) {
    throw new Error('INVALID_TOOL_FILE');
  }

  const url = `${GITHUB_TOOLS_BASE_URL}/${encodeURIComponent(entry.file)}?t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store', signal });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} (${res.statusText || 'Fehler'})`);
  }

  let parsed;
  try {
    parsed = await res.json();
  } catch {
    throw new Error('INVALID_JSON');
  }

  const normalized = normalizeTool({
    ...parsed,
    toolVersion: parsed.toolVersion || entry.toolVersion,
    customized: false,
  });
  const err = validateTool(normalized);
  if (err) {
    throw new Error(err);
  }
  return normalized;
}

/**
 * Vergleicht Katalog-Einträge mit den lokal installierten Tools.
 * @param {Array<object>} catalogTools
 * @param {Array<object>} localTools
 * @returns {Array<{ entry: object, localTool: object|null, status: string, isCustomized: boolean }>}
 */
export function evaluateCatalogAgainstLocal(catalogTools, localTools) {
  const appVersion = getCurrentAppVersion();

  return catalogTools.map((entry) => {
    const localTool =
      localTools.find((t) => t.id === entry.id) ||
      localTools.find((t) => t.schema?.function?.name === entry.name) ||
      null;

    const incompatible =
      Boolean(entry.minAppVersion) && compareSemver(appVersion, entry.minAppVersion) < 0;

    let status;
    if (incompatible) {
      status = 'incompatible';
    } else if (!localTool) {
      status = 'not_installed';
    } else if (compareSemver(localTool.toolVersion, entry.toolVersion) < 0) {
      status = 'update_available';
    } else {
      status = 'up_to_date';
    }

    return {
      entry,
      localTool,
      status,
      isCustomized: Boolean(localTool?.customized),
    };
  });
}
