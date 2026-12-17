// Persistenz, Validierung und JSON-Import/-Export für client-seitige Tools

import webSearchGoogleJinaTool from '../tools/web_search_google_jina.json';
import readWebpageTool from '../tools/read_webpage.json';
import wikipediaTool from '../tools/wikipedia.json';
import graphhopperTool from '../tools/graphhopper.json';
import codingListDirTool from '../tools/coding_list_dir.json';
import codingFindFilesTool from '../tools/coding_find_files.json';
import codingGrepSearchTool from '../tools/coding_grep_search.json';
import codingReadFileTool from '../tools/coding_read_file.json';
import codingWriteFileTool from '../tools/coding_write_file.json';
import codingEditFileTool from '../tools/coding_edit_file.json';
import codingDeletePathTool from '../tools/coding_delete_path.json';
import codingRunPowershellTool from '../tools/coding_run_powershell.json';

export const TOOLS_STORAGE_KEY = 'ollama_custom_tools';
export const TOOLS_ENABLED_STORAGE_KEY = 'ollama_tools_enabled';
export const CODING_WORKSPACE_STORAGE_KEY = 'ollama_coding_workspace_root';
export const TOOL_NAME_REGEX = /^[a-zA-Z0-9_-]+$/;
export const DEFAULT_TIMEOUT_MS = 5000;
export const MIN_TIMEOUT_MS = 100;
export const MAX_TIMEOUT_MS = 120000;

export function generateToolId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tool_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `tool_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Beispiel-Tools für den ersten Start */
export function createDefaultTools() {
  return [
    {
      id: 'default_get_current_time',
      version: 1,
      enabled: true,
      timeoutMs: 5000,
      systemHint: 'Nutze das Tool get_current_time, wenn nach dem aktuellen Datum, Wochentag oder der aktuellen Uhrzeit gefragt wird.',
      schema: {
        type: 'function',
        function: {
          name: 'get_current_time',
          description: 'Gibt das aktuelle Datum, die Uhrzeit, den Wochentag und die Zeitzone zurück.',
          parameters: {
            type: 'object',
            properties: {
              timezone: {
                type: 'string',
                description: 'Optionale IANA-Zeitzone, z. B. "Europe/Berlin" oder "UTC". Leer lassen für lokale Zeitzone.',
              },
            },
            required: [],
          },
        },
      },
      script: `// Zugriff auf Parameter über \`args\`
const now = new Date();
const tz = (args && typeof args.timezone === 'string' && args.timezone.trim())
  ? args.timezone.trim()
  : Intl.DateTimeFormat().resolvedOptions().timeZone;

const formatted = new Intl.DateTimeFormat('de-DE', {
  timeZone: tz,
  dateStyle: 'full',
  timeStyle: 'long',
}).format(now);

return {
  iso: now.toISOString(),
  timezone: tz,
  formatted,
  unixTimestamp: Math.floor(now.getTime() / 1000),
};`,
    },
    {
      id: 'default_calculate',
      version: 1,
      enabled: true,
      timeoutMs: 5000,
      systemHint: 'Nutze das Tool calculate für exakte mathematische Berechnungen statt im Kopf zu rechnen.',
      schema: {
        type: 'function',
        function: {
          name: 'calculate',
          description: 'Berechnet einen mathematischen Ausdruck (z. B. "(12.5 * 4) + Math.sqrt(81)") und liefert das exakte Ergebnis.',
          parameters: {
            type: 'object',
            properties: {
              expression: {
                type: 'string',
                description: 'Der mathematische Ausdruck in JavaScript-Syntax, z. B. "2 ** 10 + 42" oder "Math.sin(Math.PI / 2)".',
              },
            },
            required: ['expression'],
          },
        },
      },
      script: `const expr = String(args?.expression ?? '').trim();
if (!expr) {
  throw new Error('Parameter "expression" darf nicht leer sein.');
}

// Nur sichere mathematische Zeichen und Math-Aufrufe zulassen
const stripped = expr.replace(/Math\\.(abs|acos|asin|atan|atan2|cbrt|ceil|cos|exp|floor|hypot|log|log10|log2|max|min|pow|round|sign|sin|sqrt|tan|trunc|PI|E)\\b/g, '');
if (!/^[0-9+\\-*/().,\\s%^eE]+$/.test(stripped)) {
  throw new Error('Ungültige Zeichen im mathematischen Ausdruck.');
}

const fn = new Function('"use strict"; return (' + expr + ');');
const result = fn();
if (typeof result !== 'number' || !Number.isFinite(result)) {
  throw new Error('Ergebnis ist keine endliche Zahl.');
}

return { expression: expr, result };`,
    },
    normalizeTool({ ...webSearchGoogleJinaTool, enabled: true }),
    normalizeTool(readWebpageTool),
    normalizeTool(wikipediaTool),
    normalizeTool(graphhopperTool),
    normalizeTool(codingListDirTool),
    normalizeTool(codingFindFilesTool),
    normalizeTool(codingGrepSearchTool),
    normalizeTool(codingReadFileTool),
    normalizeTool(codingWriteFileTool),
    normalizeTool(codingEditFileTool),
    normalizeTool(codingDeletePathTool),
    normalizeTool(codingRunPowershellTool),
  ];
}

/** Normalisiert ein Tool-Objekt in die kanonische Struktur. */
export function normalizeTool(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Tool muss ein JSON-Objekt sein.');
  }

  const fn = raw.schema?.function ?? {};
  const name = typeof fn.name === 'string' ? fn.name.trim() : '';
  const description = typeof fn.description === 'string' ? fn.description.trim() : '';

  const rawParams = fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {};
  const rawProps = rawParams.properties && typeof rawParams.properties === 'object' ? rawParams.properties : {};
  const properties = {};
  const allowedTypes = new Set(['string', 'number', 'boolean']);

  for (const [key, def] of Object.entries(rawProps)) {
    const propName = key.trim();
    if (!propName || !def || typeof def !== 'object') continue;
    const type = allowedTypes.has(def.type) ? def.type : 'string';
    properties[propName] = {
      type,
      description: typeof def.description === 'string' ? def.description : '',
    };
  }

  const validPropNames = new Set(Object.keys(properties));
  const required = Array.isArray(rawParams.required)
    ? [...new Set(rawParams.required.filter((r) => typeof r === 'string' && validPropNames.has(r)))]
    : [];

  let timeoutMs = Number(raw.timeoutMs);
  if (!Number.isFinite(timeoutMs)) timeoutMs = DEFAULT_TIMEOUT_MS;
  timeoutMs = Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(timeoutMs)));

  const runtime = raw.runtime === 'python' ? 'python' : 'javascript';

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateToolId(),
    version: Number.isInteger(raw.version) && raw.version > 0 ? raw.version : 1,
    enabled: raw.enabled !== false,
    requireConfirmation: Boolean(raw.requireConfirmation),
    runtime,
    timeoutMs,
    systemHint: typeof raw.systemHint === 'string' ? raw.systemHint.trim() : '',
    schema: {
      type: 'function',
      function: {
        name,
        description,
        parameters: {
          type: 'object',
          properties,
          required,
        },
      },
    },
    script: typeof raw.script === 'string' ? raw.script : '',
  };
}

/**
 * Validiert ein normalisiertes Tool.
 * @returns {string|null} Fehlermeldung oder null, wenn gültig.
 */
export function validateTool(tool) {
  const name = tool?.schema?.function?.name ?? '';
  if (!name) return 'TOOL_NAME_REQUIRED';
  if (!TOOL_NAME_REGEX.test(name)) return 'TOOL_NAME_INVALID';
  if (!tool.script || !tool.script.trim()) return 'TOOL_SCRIPT_REQUIRED';
  if (!Number.isFinite(tool.timeoutMs) || tool.timeoutMs < MIN_TIMEOUT_MS || tool.timeoutMs > MAX_TIMEOUT_MS) {
    return 'TOOL_TIMEOUT_INVALID';
  }
  return null;
}

/** Lädt alle gespeicherten Tools; legt beim allerersten Start Beispiel-Tools an. */
export function loadTools() {
  try {
    const raw = localStorage.getItem(TOOLS_STORAGE_KEY);
    if (raw === null) {
      const defaults = createDefaultTools();
      saveTools(defaults);
      return defaults;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result = [];
    for (const item of parsed) {
      try {
        const normalized = normalizeTool(item);
        if (!validateTool(normalized)) {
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

export function saveTools(tools) {
  localStorage.setItem(TOOLS_STORAGE_KEY, JSON.stringify(tools));
}

export function areToolsGloballyEnabled() {
  return localStorage.getItem(TOOLS_ENABLED_STORAGE_KEY) !== 'false';
}

export function setToolsGloballyEnabled(enabled) {
  localStorage.setItem(TOOLS_ENABLED_STORAGE_KEY, String(Boolean(enabled)));
}

export function getCodingWorkspaceRoot() {
  try {
    return (localStorage.getItem(CODING_WORKSPACE_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setCodingWorkspaceRoot(workspacePath) {
  const normalized = typeof workspacePath === 'string' ? workspacePath.trim() : '';
  if (normalized) {
    localStorage.setItem(CODING_WORKSPACE_STORAGE_KEY, normalized);
  } else {
    localStorage.removeItem(CODING_WORKSPACE_STORAGE_KEY);
  }
}

export function getEnabledTools(tools = loadTools()) {
  return tools.filter((tool) => tool.enabled);
}

export function upsertTool(tool) {
  const normalized = normalizeTool(tool);
  const err = validateTool(normalized);
  if (err) throw new Error(err);

  const tools = loadTools();
  const idx = tools.findIndex((t) => t.id === normalized.id);
  if (idx >= 0) {
    tools[idx] = normalized;
  } else {
    tools.push(normalized);
  }
  saveTools(tools);
  return tools;
}

export function deleteTool(id) {
  const tools = loadTools().filter((t) => t.id !== id);
  saveTools(tools);
  return tools;
}

export function toggleToolEnabled(id, enabled) {
  const tools = loadTools();
  const target = tools.find((t) => t.id === id);
  if (target) {
    target.enabled = Boolean(enabled);
    saveTools(tools);
  }
  return tools;
}

export function setToolsEnabledByPredicate(predicate, enabled) {
  const tools = loadTools();
  const nextState = Boolean(enabled);
  let changed = 0;
  for (const tool of tools) {
    if (predicate(tool) && tool.enabled !== nextState) {
      tool.enabled = nextState;
      changed++;
    }
  }
  if (changed > 0) {
    saveTools(tools);
  }
  return { tools, changed };
}

/** Stellt alle Standard-Tools wieder her und überschreibt die gespeicherte Liste. */
export function resetDefaultTools() {
  const defaults = createDefaultTools();
  saveTools(defaults);
  return defaults;
}

/** Erzeugt eine JSON-Datei zum Download (einzelnes Tool oder Liste). */
export function serializeToolForExport(tool) {
  return JSON.stringify(normalizeTool(tool), null, 2);
}

export function serializeAllToolsForExport(tools) {
  return JSON.stringify(
    {
      format: 'ollama-web-client-tools',
      version: 1,
      exportedAt: new Date().toISOString(),
      tools: tools.map((t) => normalizeTool(t)),
    },
    null,
    2,
  );
}

/**
 * Parst und validiert importiertes JSON (einzelnes Tool, Array oder Export-Wrapper).
 * @param {string} jsonText
 * @returns {Array<object>}
 */
export function parseImportedToolsJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('INVALID_JSON');
  }

  let items;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.tools)) {
    items = parsed.tools;
  } else if (parsed && typeof parsed === 'object' && parsed.schema) {
    items = [parsed];
  } else {
    throw new Error('INVALID_FORMAT');
  }

  const valid = [];
  for (const raw of items) {
    const normalized = normalizeTool(raw);
    const err = validateTool(normalized);
    if (err) {
      throw new Error(err);
    }
    valid.push(normalized);
  }

  if (valid.length === 0) {
    throw new Error('NO_VALID_TOOLS');
  }

  return valid;
}

/**
 * Fügt importierte Tools in den bestehenden Speicher ein.
 * Existiert bereits ein Tool mit gleicher ID oder gleichem Namen, wird es aktualisiert;
 * andernfalls als neues Tool angehängt.
 */
export function importTools(importedList) {
  const existing = loadTools();
  let added = 0;
  let updated = 0;

  for (const incoming of importedList) {
    const normalized = normalizeTool(incoming);
    const byId = existing.findIndex((t) => t.id === normalized.id);
    const byName = existing.findIndex(
      (t) => t.schema.function.name === normalized.schema.function.name,
    );
    const targetIdx = byId >= 0 ? byId : byName;

    if (targetIdx >= 0) {
      // Bestehende ID beibehalten, wenn über Name gematcht wurde
      normalized.id = existing[targetIdx].id;
      existing[targetIdx] = normalized;
      updated++;
    } else {
      existing.push(normalized);
      added++;
    }
  }

  saveTools(existing);
  return { tools: existing, added, updated };
}
