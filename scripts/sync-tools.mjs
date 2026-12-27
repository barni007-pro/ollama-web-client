// Generiert tools/index.json und tools/coding_tools_bundle.json aus den Einzeldateien in tools/*.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const toolsDir = path.join(rootDir, 'tools');

const CATEGORY_MAP = {
  calculate: 'utility',
  get_current_time: 'utility',
  graphhopper: 'web',
  read_webpage: 'web',
  run_ssh: 'utility',
  weather: 'web',
  web_search_serper_jina: 'web',
  web_search_tavily_searxng: 'web',
  wikipedia: 'web',
};

const files = fs
  .readdirSync(toolsDir)
  .filter((f) => f.endsWith('.json') && f !== 'index.json' && !f.endsWith('_bundle.json'))
  .sort((a, b) => a.localeCompare(b, 'en'));

const allTools = [];
const catalogEntries = [];
const codingTools = [];

for (const file of files) {
  const fullPath = path.join(toolsDir, file);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const fn = raw?.schema?.function;
  const name = fn?.name;

  if (!raw?.id || !name || !raw?.script) {
    throw new Error(`Ungültige Tool-Definition in ${file}: id, schema.function.name oder script fehlt.`);
  }
  if (raw.runtime !== 'javascript' && raw.runtime !== 'python') {
    throw new Error(`Fehlende oder ungültige runtime in ${file}: ${raw.runtime}`);
  }
  if (typeof raw.requireConfirmation !== 'boolean') {
    throw new Error(`Fehlendes boolean-Feld requireConfirmation in ${file}`);
  }

  const category = name.startsWith('coding_') ? 'coding' : (CATEGORY_MAP[name] || 'utility');

  allTools.push(raw);
  if (category === 'coding') {
    codingTools.push(raw);
  }

  catalogEntries.push({
    id: raw.id,
    name,
    version: raw.version ?? 1,
    toolVersion: raw.toolVersion || '1.0.0',
    runtime: raw.runtime,
    enabled: raw.enabled !== false,
    requireConfirmation: raw.requireConfirmation,
    timeoutMs: raw.timeoutMs ?? 5000,
    category,
    description: fn.description || '',
    file,
    minAppVersion: '1.6.0',
  });
}

const today = new Date().toISOString().slice(0, 10);

const indexPayload = {
  format: 'ollama-web-client-tool-catalog',
  version: 1,
  updatedAt: today,
  tools: catalogEntries,
};

const codingBundlePayload = {
  format: 'ollama-web-client-tools',
  version: 1,
  tools: codingTools,
};

fs.writeFileSync(path.join(toolsDir, 'index.json'), JSON.stringify(indexPayload, null, 2) + '\n', 'utf8');
fs.writeFileSync(
  path.join(toolsDir, 'coding_tools_bundle.json'),
  JSON.stringify(codingBundlePayload, null, 2) + '\n',
  'utf8',
);

console.log(
  `Synchronisiert: ${catalogEntries.length} Tools in tools/index.json, ${codingTools.length} Tools in tools/coding_tools_bundle.json.`,
);
