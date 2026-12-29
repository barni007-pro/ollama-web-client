// Benutzeroberfläche für Tool-Manager, Tool-Editor, Parameter-Builder und Sandbox-Test

import hljs from 'highlight.js/lib/common';
import {
  loadTools,
  upsertTool,
  deleteTool,
  toggleToolEnabled,
  setToolsEnabledByPredicate,
  resetDefaultTools,
  generateToolId,
  serializeToolForExport,
  serializeAllToolsForExport,
  parseImportedToolsJson,
  importTools,
  installCatalogTool,
  normalizeToolVersion,
  TOOL_NAME_REGEX,
  TOOL_VERSION_REGEX,
  DEFAULT_TOOL_VERSION,
  DEFAULT_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
} from './toolStorage.js';
import {
  fetchToolCatalog,
  fetchCatalogToolDefinition,
  evaluateCatalogAgainstLocal,
} from './toolCatalog.js';
import { executeTool } from './toolSandbox.js';
import { t, getLocale } from './i18n.js';

function downloadJsonFile(filename, jsonString) {
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function buildSampleTestArgs(properties) {
  const sample = {};
  for (const [key, def] of Object.entries(properties || {})) {
    if (def.type === 'number') sample[key] = 0;
    else if (def.type === 'boolean') sample[key] = false;
    else sample[key] = '';
  }
  return JSON.stringify(sample, null, 2);
}

function formatSandboxOutput(text) {
  const trimmed = (text || '').trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * Initialisiert den Tool-Manager- und Tool-Editor-Dialog.
 * @param {object} opts
 * @param {(message: string, type?: string) => void} opts.showToast
 * @param {() => void} opts.onToolsChanged
 */
export function initToolManagerUi({ showToast, onToolsChanged }) {
  const $ = (id) => document.getElementById(id);

  const dialog = $('tools-dialog');
  const listView = $('tools-list-view');
  const listEl = $('tools-list');
  const newBtn = $('tools-new-btn');
  const catalogBtn = $('tools-catalog-btn');
  const importBtn = $('tools-import-btn');
  const importInput = $('tools-import-input');
  const exportAllBtn = $('tools-export-all-btn');
  const resetBtn = $('tools-reset-btn');
  const closeBtn = $('tools-close-btn');
  const toggleCodingBtn = $('tools-toggle-coding-btn');
  const toggleAllBtn = $('tools-toggle-all-btn');

  const catalogView = $('tools-catalog-view');
  const catalogBackBtn = $('tools-catalog-back-btn');
  const catalogRefreshBtn = $('tools-catalog-refresh-btn');
  const catalogUpdateAllBtn = $('tools-catalog-update-all-btn');
  const catalogStatusEl = $('tools-catalog-status');
  const catalogListEl = $('tools-catalog-list');

  const editorForm = $('tool-editor-form');
  const editorTitle = $('tool-editor-title');
  const backBtn = $('tool-editor-back-btn');
  const editorCloseBtn = $('tool-editor-close-btn');
  const cancelBtn = $('tool-editor-cancel-btn');

  const nameInput = $('tool-name');
  const versionInput = $('tool-version');
  const runtimeSelect = $('tool-runtime');
  const timeoutInput = $('tool-timeout');
  const requireConfirmationInput = $('tool-require-confirmation');
  const descInput = $('tool-description');
  const systemHintInput = $('tool-system-hint');
  const paramsListEl = $('tool-params-list');
  const addParamBtn = $('tool-add-param-btn');
  const scriptLabelEl = $('tool-script-label');
  const scriptHintEl = $('tool-script-hint');
  const scriptInput = $('tool-script');
  const scriptHighlightPre = $('tool-script-pre');
  const scriptHighlightCode = $('tool-script-highlight');
  const testFieldsEl = $('tool-test-fields');
  const testArgsInput = $('tool-test-args');
  const testRunBtn = $('tool-test-run-btn');
  const testOutputEl = $('tool-test-output');
  const editorErrorEl = $('tool-editor-error');

  const DEFAULT_JS_TEMPLATE = `// Beispiel: Zugriff auf Parameter über \`args\`\nreturn {\n  received: args,\n  timestamp: new Date().toISOString(),\n};`;
  const DEFAULT_PY_TEMPLATE = `# Beispiel: Zugriff auf Parameter über das Dict \`args\` (oder JSON in sys.argv[1])\nimport json\nfrom datetime import datetime, timezone\n\nprint(json.dumps({\n    "received": args,\n    "timestamp": datetime.now(timezone.utc).isoformat(),\n}, ensure_ascii=False))`;

  if (!dialog) {
    return { open: () => {}, refreshTranslations: () => {} };
  }

  let editingToolId = null;
  let editingToolEnabled = true;
  let editingToolVersion = 1;
  let editingToolCustomized = false;
  let testRunning = false;
  let catalogState = { loading: false, error: '', updatedAt: '', tools: [] };
  let catalogBusyIds = new Set();

  function notifyChanged() {
    onToolsChanged?.();
  }

  function syncScriptScroll() {
    if (!scriptHighlightPre) return;
    scriptHighlightPre.scrollTop = scriptInput.scrollTop;
    scriptHighlightPre.scrollLeft = scriptInput.scrollLeft;
  }

  function getSelectedRuntime() {
    return runtimeSelect?.value === 'python' ? 'python' : 'javascript';
  }

  function updateRuntimeUi() {
    const runtime = getSelectedRuntime();
    const isPy = runtime === 'python';
    if (scriptLabelEl) {
      scriptLabelEl.textContent = t(isPy ? 'tools.fieldScriptPython' : 'tools.fieldScript');
    }
    if (scriptHintEl) {
      scriptHintEl.textContent = t(isPy ? 'tools.scriptHintPython' : 'tools.scriptHint');
    }
    if (scriptHighlightCode) {
      scriptHighlightCode.className = `hljs language-${runtime}`;
    }
    syncScriptHighlight();
  }

  function syncScriptHighlight() {
    if (!scriptHighlightCode) return;
    const raw = scriptInput.value || '';
    const lang = getSelectedRuntime();
    // Abschließendes Leerzeichen bei trailing Newline, damit <pre> die letzte Leerzeile rendert
    const code = raw.endsWith('\n') ? `${raw} ` : raw;
    try {
      scriptHighlightCode.innerHTML = hljs.highlight(code, {
        language: lang,
        ignoreIllegals: true,
      }).value;
    } catch {
      scriptHighlightCode.textContent = code;
    }
    syncScriptScroll();
  }

  function showListView() {
    listView.hidden = false;
    editorForm.hidden = true;
    if (catalogView) catalogView.hidden = true;
    renderToolsList();
  }

  function showCatalogView() {
    listView.hidden = true;
    editorForm.hidden = true;
    if (catalogView) catalogView.hidden = false;
    loadCatalog();
  }

  function showEditorError(msg) {
    if (!msg) {
      editorErrorEl.hidden = true;
      editorErrorEl.textContent = '';
      return;
    }
    editorErrorEl.textContent = msg;
    editorErrorEl.hidden = false;
  }

  function isCodingTool(tool) {
    return String(tool?.schema?.function?.name || '').startsWith('coding_');
  }

  function updateBulkButtons(tools = loadTools()) {
    if (toggleCodingBtn) {
      const codingTools = tools.filter(isCodingTool);
      const codingEnabled = codingTools.filter((item) => item.enabled).length;
      if (codingTools.length === 0) {
        toggleCodingBtn.disabled = true;
        toggleCodingBtn.textContent = t('tools.bulkCodingNone');
      } else {
        toggleCodingBtn.disabled = false;
        const allCodingOn = codingEnabled === codingTools.length;
        toggleCodingBtn.textContent = t(
          allCodingOn ? 'tools.bulkCodingDisable' : 'tools.bulkCodingEnable',
          { enabled: codingEnabled, total: codingTools.length },
        );
      }
    }

    if (toggleAllBtn) {
      const total = tools.length;
      const enabledCount = tools.filter((item) => item.enabled).length;
      toggleAllBtn.disabled = total === 0;
      const allOn = total > 0 && enabledCount === total;
      toggleAllBtn.textContent = t(
        allOn ? 'tools.bulkAllDisable' : 'tools.bulkAllEnable',
        { enabled: enabledCount, total },
      );
    }
  }

  function renderToolsList() {
    const tools = loadTools().sort((a, b) => {
      const nameA = a.schema?.function?.name || a.id || '';
      const nameB = b.schema?.function?.name || b.id || '';
      return nameA.localeCompare(nameB, getLocale(), { sensitivity: 'base', numeric: true });
    });
    updateBulkButtons(tools);
    listEl.innerHTML = '';

    if (tools.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tools-empty';
      empty.textContent = t('tools.empty');
      listEl.appendChild(empty);
      return;
    }

    for (const tool of tools) {
      const fn = tool.schema?.function ?? {};
      const paramCount = Object.keys(fn.parameters?.properties ?? {}).length;

      const card = document.createElement('div');
      card.className = 'tool-card' + (tool.enabled ? '' : ' tool-card-disabled');

      const header = document.createElement('div');
      header.className = 'tool-card-header';

      const toggleLabel = document.createElement('label');
      toggleLabel.className = 'tool-toggle-label';
      toggleLabel.title = t('tools.enabledTitle');

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = tool.enabled;
      checkbox.addEventListener('change', () => {
        const updated = toggleToolEnabled(tool.id, checkbox.checked);
        card.classList.toggle('tool-card-disabled', !checkbox.checked);
        updateBulkButtons(updated);
        notifyChanged();
      });

      const nameSpan = document.createElement('span');
      nameSpan.className = 'tool-card-name';
      nameSpan.textContent = fn.name || tool.id;

      toggleLabel.appendChild(checkbox);
      toggleLabel.appendChild(nameSpan);

      const actions = document.createElement('div');
      actions.className = 'tool-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-small btn-ghost';
      editBtn.textContent = t('tools.edit');
      editBtn.addEventListener('click', () => openEditor(tool));

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'btn btn-small btn-ghost';
      exportBtn.textContent = t('tools.export');
      exportBtn.addEventListener('click', () => {
        const filename = `tool-${fn.name || tool.id}.json`;
        downloadJsonFile(filename, serializeToolForExport(tool));
        showToast(t('tools.toastExported'), 'success');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-small btn-ghost tool-delete-btn';
      delBtn.textContent = t('tools.delete');
      delBtn.addEventListener('click', () => {
        if (!window.confirm(t('tools.deleteConfirm', { name: fn.name || tool.id }))) return;
        deleteTool(tool.id);
        renderToolsList();
        notifyChanged();
        showToast(t('tools.toastDeleted', { name: fn.name || tool.id }), 'info');
      });

      actions.appendChild(editBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);

      header.appendChild(toggleLabel);
      header.appendChild(actions);
      card.appendChild(header);

      if (fn.description) {
        const desc = document.createElement('div');
        desc.className = 'tool-card-desc';
        desc.textContent = fn.description;
        card.appendChild(desc);
      }

      const isPy = tool.runtime === 'python';
      const runtimeBadge = `<span class="tool-runtime-badge${isPy ? ' tool-runtime-badge-python' : ''}">${escapeHtml(t(isPy ? 'tools.runtimeBadgePy' : 'tools.runtimeBadgeJs'))}</span>`;
      const versionBadge = `<span class="tool-version-badge">v${escapeHtml(normalizeToolVersion(tool.toolVersion))}</span>`;
      const customBadge = tool.customized
        ? `<span class="tool-custom-badge" title="${escapeHtml(t('tools.customBadgeTitle'))}">${escapeHtml(t('tools.customBadge'))}</span>`
        : '';
      const confirmBadge = tool.requireConfirmation
        ? `<span>·</span><span class="tool-confirm-badge" title="${escapeHtml(t('tools.confirmBadgeTitle'))}">🛡️ ${escapeHtml(t('tools.confirmBadge'))}</span>`
        : '';
      const meta = document.createElement('div');
      meta.className = 'tool-card-meta';
      meta.innerHTML = `${runtimeBadge}${versionBadge}${customBadge}${confirmBadge}<span>·</span><span>${escapeHtml(t('tools.paramsCount', { count: paramCount }))}</span><span>·</span><span>${escapeHtml(t('tools.timeoutLabel', { ms: tool.timeoutMs }))}</span>`;
      card.appendChild(meta);

      listEl.appendChild(card);
    }
  }

  // ---------- Parameter-Builder ----------
  function refreshEmptyParamsHint() {
    const existingHint = paramsListEl.querySelector('.tool-params-empty');
    const rowCount = paramsListEl.querySelectorAll('.tool-param-row').length;
    if (rowCount === 0) {
      if (!existingHint) {
        const empty = document.createElement('div');
        empty.className = 'tool-params-empty';
        empty.textContent = t('tools.noParams');
        paramsListEl.appendChild(empty);
      }
    } else if (existingHint) {
      existingHint.remove();
    }
  }

  function addParamRow(param = { name: '', type: 'string', description: '', required: false }) {
    const row = document.createElement('div');
    row.className = 'tool-param-row';

    const pName = document.createElement('input');
    pName.type = 'text';
    pName.className = 'param-name-input';
    pName.placeholder = t('tools.paramNamePlaceholder');
    pName.value = param.name || '';

    const pType = document.createElement('select');
    pType.className = 'param-type-select';
    for (const typeName of ['string', 'number', 'boolean']) {
      const opt = document.createElement('option');
      opt.value = typeName;
      opt.textContent = typeName;
      if (param.type === typeName) opt.selected = true;
      pType.appendChild(opt);
    }

    const pDesc = document.createElement('input');
    pDesc.type = 'text';
    pDesc.className = 'param-desc-input';
    pDesc.placeholder = t('tools.paramDescPlaceholder');
    pDesc.value = param.description || '';

    const reqLabel = document.createElement('label');
    reqLabel.className = 'checkbox-row param-req-label';
    const pReq = document.createElement('input');
    pReq.type = 'checkbox';
    pReq.className = 'param-req-checkbox';
    pReq.checked = Boolean(param.required);
    const reqSpan = document.createElement('span');
    reqSpan.textContent = t('tools.paramRequired');
    reqLabel.appendChild(pReq);
    reqLabel.appendChild(reqSpan);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-small btn-ghost param-remove-btn';
    removeBtn.textContent = '✕';
    removeBtn.title = t('tools.paramRemove');
    removeBtn.addEventListener('click', () => {
      row.remove();
      refreshEmptyParamsHint();
      renderTestFields();
    });

    pName.addEventListener('input', () => renderTestFields());
    pType.addEventListener('change', () => renderTestFields());
    pDesc.addEventListener('input', () => renderTestFields());
    pReq.addEventListener('change', () => renderTestFields());

    row.appendChild(pName);
    row.appendChild(pType);
    row.appendChild(pDesc);
    row.appendChild(reqLabel);
    row.appendChild(removeBtn);

    paramsListEl.appendChild(row);
    refreshEmptyParamsHint();
  }

  function parseCurrentTestArgs() {
    try {
      const parsed = JSON.parse(testArgsInput.value.trim() || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function syncTestFieldsToJson() {
    const current = parseCurrentTestArgs();
    const { properties } = readParametersFromBuilder();
    const next = {};

    // Werte aus den sichtbaren Parameter-Eingabefeldern lesen
    const rows = testFieldsEl.querySelectorAll('.tool-test-field-row');
    for (const row of rows) {
      const key = row.dataset.paramName;
      const type = row.dataset.paramType;
      const input = row.querySelector('.tool-test-field-input');
      if (!key || !input) continue;

      if (type === 'boolean') {
        next[key] = Boolean(input.checked);
      } else if (type === 'number') {
        const raw = input.value.trim();
        if (raw !== '') {
          const num = Number(raw);
          next[key] = Number.isFinite(num) ? num : 0;
        }
      } else {
        next[key] = input.value;
      }
    }

    // Eventuelle zusätzliche JSON-Felder beibehalten, die nicht im Builder stehen
    for (const [k, v] of Object.entries(current)) {
      if (!(k in properties) && !(k in next)) {
        next[k] = v;
      }
    }

    testArgsInput.value = JSON.stringify(next, null, 2);
  }

  function renderTestFields(preserveValuesFromJson = true) {
    if (!testFieldsEl) return;
    const { properties, required } = readParametersFromBuilder();
    const reqSet = new Set(required);
    const entries = Object.entries(properties);

    testFieldsEl.innerHTML = '';
    if (entries.length === 0) {
      testFieldsEl.hidden = true;
      return;
    }

    const existingArgs = preserveValuesFromJson ? parseCurrentTestArgs() : {};
    testFieldsEl.hidden = false;

    for (const [pName, pDef] of entries) {
      const row = document.createElement('div');
      row.className = 'tool-test-field-row';
      row.dataset.paramName = pName;
      row.dataset.paramType = pDef.type;

      const label = document.createElement('label');
      label.className = 'tool-test-field-label';
      label.title = pDef.description || pName;
      label.innerHTML = `${escapeHtml(pName)}${reqSet.has(pName) ? '<span class="tool-test-field-req">*</span>' : ''}<span class="tool-test-field-type">(${escapeHtml(pDef.type)})</span>`;

      if (pDef.type === 'boolean') {
        const wrap = document.createElement('label');
        wrap.className = 'tool-test-bool-wrap';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'tool-test-field-input';
        cb.checked = Boolean(existingArgs[pName]);
        cb.addEventListener('change', syncTestFieldsToJson);
        const text = document.createElement('span');
        text.textContent = cb.checked ? 'true' : 'false';
        cb.addEventListener('change', () => { text.textContent = cb.checked ? 'true' : 'false'; });
        wrap.appendChild(cb);
        wrap.appendChild(text);
        row.appendChild(label);
        row.appendChild(wrap);
      } else {
        const input = document.createElement('input');
        input.type = pDef.type === 'number' ? 'number' : 'text';
        if (pDef.type === 'number') input.step = 'any';
        input.className = 'tool-test-field-input';
        input.placeholder = pDef.description || pName;
        if (existingArgs[pName] !== undefined && existingArgs[pName] !== null) {
          input.value = String(existingArgs[pName]);
        }
        input.addEventListener('input', syncTestFieldsToJson);
        row.appendChild(label);
        row.appendChild(input);
      }

      testFieldsEl.appendChild(row);
    }

    syncTestFieldsToJson();
  }

  function readParametersFromBuilder() {
    const properties = {};
    const required = [];
    const rows = paramsListEl.querySelectorAll('.tool-param-row');
    for (const row of rows) {
      const name = row.querySelector('.param-name-input')?.value.trim() || '';
      if (!name) continue;
      const type = row.querySelector('.param-type-select')?.value || 'string';
      const description = row.querySelector('.param-desc-input')?.value.trim() || '';
      const isRequired = Boolean(row.querySelector('.param-req-checkbox')?.checked);
      properties[name] = { type, description };
      if (isRequired) required.push(name);
    }
    return {
      type: 'object',
      properties,
      required,
    };
  }

  // ---------- Editor öffnen / speichern ----------
  function openEditor(tool = null) {
    showEditorError('');
    testOutputEl.hidden = true;
    testOutputEl.innerHTML = '';

    if (tool) {
      editingToolId = tool.id;
      editingToolEnabled = tool.enabled !== false;
      editingToolVersion = tool.version || 1;
      editingToolCustomized = Boolean(tool.customized);
      editorTitle.textContent = t('tools.editorTitleEdit');

      const fn = tool.schema?.function ?? {};
      nameInput.value = fn.name || '';
      if (versionInput) versionInput.value = normalizeToolVersion(tool.toolVersion);
      if (runtimeSelect) runtimeSelect.value = tool.runtime === 'python' ? 'python' : 'javascript';
      timeoutInput.value = String(tool.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      if (requireConfirmationInput) requireConfirmationInput.checked = Boolean(tool.requireConfirmation);
      descInput.value = fn.description || '';
      systemHintInput.value = tool.systemHint || '';
      scriptInput.value = tool.script || '';

      paramsListEl.innerHTML = '';
      const props = fn.parameters?.properties ?? {};
      const reqSet = new Set(fn.parameters?.required ?? []);
      const entries = Object.entries(props);
      if (entries.length === 0) {
        refreshEmptyParamsHint();
      } else {
        for (const [pName, pDef] of entries) {
          addParamRow({
            name: pName,
            type: pDef?.type || 'string',
            description: pDef?.description || '',
            required: reqSet.has(pName),
          });
        }
      }
      testArgsInput.value = buildSampleTestArgs(props);
      renderTestFields(true);
    } else {
      editingToolId = null;
      editingToolEnabled = true;
      editingToolVersion = 1;
      editingToolCustomized = false;
      editorTitle.textContent = t('tools.editorTitleNew');

      nameInput.value = '';
      if (versionInput) versionInput.value = DEFAULT_TOOL_VERSION;
      if (runtimeSelect) runtimeSelect.value = 'javascript';
      timeoutInput.value = String(DEFAULT_TIMEOUT_MS);
      if (requireConfirmationInput) requireConfirmationInput.checked = false;
      descInput.value = '';
      systemHintInput.value = '';
      scriptInput.value = DEFAULT_JS_TEMPLATE;
      paramsListEl.innerHTML = '';
      refreshEmptyParamsHint();
      testArgsInput.value = '{}';
      renderTestFields(false);
    }

    listView.hidden = true;
    if (catalogView) catalogView.hidden = true;
    editorForm.hidden = false;
    scriptInput.scrollTop = 0;
    scriptInput.scrollLeft = 0;
    updateRuntimeUi();
    nameInput.focus();
  }

  function handleSaveEditor(e) {
    e.preventDefault();
    showEditorError('');

    const name = nameInput.value.trim();
    const rawVersion = (versionInput?.value || '').trim().replace(/^v/i, '');
    const timeoutMs = parseInt(timeoutInput.value, 10);
    const description = descInput.value.trim();
    const systemHint = systemHintInput.value.trim();
    const script = scriptInput.value;

    if (!name) {
      showEditorError(t('tools.errNameRequired'));
      nameInput.focus();
      return;
    }
    if (!TOOL_NAME_REGEX.test(name)) {
      showEditorError(t('tools.errNameInvalid'));
      nameInput.focus();
      return;
    }
    if (rawVersion && !TOOL_VERSION_REGEX.test(rawVersion)) {
      showEditorError(t('tools.errVersionInvalid'));
      versionInput?.focus();
      return;
    }
    const toolVersion = rawVersion || DEFAULT_TOOL_VERSION;
    if (!Number.isFinite(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
      showEditorError(t('tools.errTimeoutInvalid'));
      timeoutInput.focus();
      return;
    }
    if (!script.trim()) {
      showEditorError(t('tools.errScriptRequired'));
      scriptInput.focus();
      return;
    }

    // Doppelten Namen verhindern
    const existingTools = loadTools();
    const duplicate = existingTools.find(
      (item) => item.schema?.function?.name === name && item.id !== editingToolId,
    );
    if (duplicate) {
      showEditorError(t('tools.errNameDuplicate', { name }));
      nameInput.focus();
      return;
    }

    const toolObj = {
      id: editingToolId || generateToolId(),
      version: editingToolVersion,
      toolVersion,
      customized: Boolean(editingToolId) ? true : editingToolCustomized,
      enabled: editingToolEnabled,
      requireConfirmation: Boolean(requireConfirmationInput?.checked),
      runtime: getSelectedRuntime(),
      timeoutMs,
      systemHint,
      schema: {
        type: 'function',
        function: {
          name,
          description,
          parameters: readParametersFromBuilder(),
        },
      },
      script,
    };

    try {
      upsertTool(toolObj);
      notifyChanged();
      showToast(t('tools.toastSaved', { name }), 'success');
      showListView();
    } catch (err) {
      showEditorError(err.message || String(err));
    }
  }

  // ---------- Tool testen (Sandbox) ----------
  async function handleRunTest() {
    if (testRunning) return;
    showEditorError('');

    const code = scriptInput.value;
    if (!code.trim()) {
      showEditorError(t('tools.errScriptRequired'));
      return;
    }

    let parsedArgs = {};
    const rawArgs = testArgsInput.value.trim();
    if (rawArgs) {
      try {
        parsedArgs = JSON.parse(rawArgs);
      } catch (err) {
        testOutputEl.hidden = false;
        testOutputEl.className = 'tool-test-output tool-test-error';
        testOutputEl.textContent = t('tools.testInvalidJson', { error: err.message });
        return;
      }
    }

    const timeoutMs = parseInt(timeoutInput.value, 10) || DEFAULT_TIMEOUT_MS;
    testRunning = true;
    testRunBtn.disabled = true;
    testOutputEl.hidden = false;
    testOutputEl.className = 'tool-test-output tool-test-running';
    testOutputEl.textContent = t('tools.testRunning');

    const t0 = performance.now();
    try {
      const output = await executeTool(
        {
          runtime: getSelectedRuntime(),
          script: code,
          timeoutMs,
          name: nameInput.value.trim(),
        },
        parsedArgs,
      );
      const elapsed = Math.round(performance.now() - t0);
      testOutputEl.className = 'tool-test-output tool-test-success';
      testOutputEl.innerHTML = '';

      const header = document.createElement('div');
      header.className = 'tool-test-status';
      header.textContent = `✅ ${t('tools.testSuccess', { ms: elapsed })}`;
      const pre = document.createElement('pre');
      pre.className = 'tool-call-pre';
      pre.textContent = formatSandboxOutput(output);
      testOutputEl.appendChild(header);
      testOutputEl.appendChild(pre);
    } catch (err) {
      const elapsed = Math.round(performance.now() - t0);
      testOutputEl.className = 'tool-test-output tool-test-error';
      testOutputEl.innerHTML = '';

      const header = document.createElement('div');
      header.className = 'tool-test-status';
      header.textContent = `❌ ${t('tools.testError', { ms: elapsed })}`;
      const pre = document.createElement('pre');
      pre.className = 'tool-call-pre tool-call-pre-error';
      pre.textContent = err.message || String(err);
      testOutputEl.appendChild(header);
      testOutputEl.appendChild(pre);
    } finally {
      testRunning = false;
      testRunBtn.disabled = false;
    }
  }

  // ---------- Import / Export ----------
  async function handleImportFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsedTools = parseImportedToolsJson(text);
      const { added, updated } = importTools(parsedTools);
      renderToolsList();
      notifyChanged();
      showToast(t('tools.toastImported', { added, updated }), 'success');
    } catch (err) {
      const msgMap = {
        INVALID_JSON: 'Ungültiges JSON-Format.',
        INVALID_FORMAT: 'Unbekanntes Tool-JSON-Format.',
        NO_VALID_TOOLS: 'Keine gültigen Tools gefunden.',
        TOOL_NAME_REQUIRED: t('tools.errNameRequired'),
        TOOL_NAME_INVALID: t('tools.errNameInvalid'),
        TOOL_SCRIPT_REQUIRED: t('tools.errScriptRequired'),
        TOOL_TIMEOUT_INVALID: t('tools.errTimeoutInvalid'),
      };
      showToast(t('tools.toastImportError', { error: msgMap[err.message] || err.message }), 'error');
    }
  }

  function handleExportAll() {
    const tools = loadTools();
    if (tools.length === 0) {
      showToast(t('tools.toastNothingToExport'), 'info');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadJsonFile(`ollama-tools-${stamp}.json`, serializeAllToolsForExport(tools));
    showToast(t('tools.toastExported'), 'success');
  }

  function handleResetDefaults() {
    if (!confirm(t('tools.resetConfirm'))) return;
    resetDefaultTools();
    renderToolsList();
    notifyChanged();
    showToast(t('tools.toastReset'), 'success');
  }

  function handleToggleCodingTools() {
    const codingTools = loadTools().filter(isCodingTool);
    if (codingTools.length === 0) return;
    const allCodingOn = codingTools.every((item) => item.enabled);
    const nextState = !allCodingOn;
    setToolsEnabledByPredicate(isCodingTool, nextState);
    renderToolsList();
    notifyChanged();
    showToast(t(nextState ? 'tools.toastCodingEnabled' : 'tools.toastCodingDisabled'), 'info');
  }

  function handleToggleAllTools() {
    const tools = loadTools();
    if (tools.length === 0) return;
    const allOn = tools.every((item) => item.enabled);
    const nextState = !allOn;
    setToolsEnabledByPredicate(() => true, nextState);
    renderToolsList();
    notifyChanged();
    showToast(t(nextState ? 'tools.toastAllEnabled' : 'tools.toastAllDisabled'), 'info');
  }

  // ---------- GitHub Tool-Katalog ----------
  async function loadCatalog() {
    if (!catalogListEl || !catalogStatusEl) return;
    catalogState = { ...catalogState, loading: true, error: '' };
    if (catalogRefreshBtn) catalogRefreshBtn.disabled = true;
    renderCatalogList();

    try {
      const result = await fetchToolCatalog();
      catalogState = {
        loading: false,
        error: '',
        updatedAt: result.updatedAt,
        tools: result.tools,
      };
    } catch (err) {
      catalogState = {
        loading: false,
        error: err?.message || String(err),
        updatedAt: '',
        tools: [],
      };
    } finally {
      if (catalogRefreshBtn) catalogRefreshBtn.disabled = false;
      renderCatalogList();
    }
  }

  async function handleInstallCatalogEntry(item) {
    const { entry, status, isCustomized } = item;
    if (catalogBusyIds.has(entry.id)) return;

    if (isCustomized && (status === 'update_available' || status === 'up_to_date')) {
      if (!window.confirm(t('tools.catalogOverwriteConfirm', { name: entry.name }))) {
        return;
      }
    }

    catalogBusyIds.add(entry.id);
    renderCatalogList();

    try {
      const toolDef = await fetchCatalogToolDefinition(entry);
      const { action } = installCatalogTool(toolDef, { preserveEnabled: true });
      notifyChanged();
      showToast(
        t(action === 'updated' ? 'tools.catalogToastUpdated' : 'tools.catalogToastInstalled', {
          name: entry.name,
          version: toolDef.toolVersion,
        }),
        'success',
      );
    } catch (err) {
      showToast(
        t('tools.catalogToastError', { name: entry.name, error: err?.message || String(err) }),
        'error',
      );
    } finally {
      catalogBusyIds.delete(entry.id);
      renderCatalogList();
    }
  }

  async function handleUpdateAllCatalogEntries() {
    const evaluated = evaluateCatalogAgainstLocal(catalogState.tools, loadTools());
    const updatable = evaluated.filter((item) => item.status === 'update_available');
    if (updatable.length === 0) return;

    const customizedNames = updatable.filter((i) => i.isCustomized).map((i) => i.entry.name);
    if (customizedNames.length > 0) {
      const ok = window.confirm(
        t('tools.catalogOverwriteAllConfirm', { names: customizedNames.join(', ') }),
      );
      if (!ok) return;
    }

    if (catalogUpdateAllBtn) catalogUpdateAllBtn.disabled = true;
    let updatedCount = 0;
    let failedCount = 0;

    for (const item of updatable) {
      catalogBusyIds.add(item.entry.id);
      renderCatalogList();
      try {
        const toolDef = await fetchCatalogToolDefinition(item.entry);
        installCatalogTool(toolDef, { preserveEnabled: true });
        updatedCount++;
      } catch {
        failedCount++;
      } finally {
        catalogBusyIds.delete(item.entry.id);
      }
    }

    notifyChanged();
    renderCatalogList();
    if (catalogUpdateAllBtn) catalogUpdateAllBtn.disabled = false;

    if (updatedCount > 0) {
      showToast(t('tools.catalogToastUpdatedAll', { count: updatedCount }), 'success');
    }
    if (failedCount > 0) {
      showToast(t('tools.catalogToastFailedAll', { count: failedCount }), 'error');
    }
  }

  function renderCatalogList() {
    if (!catalogListEl || !catalogStatusEl) return;
    catalogListEl.innerHTML = '';

    if (catalogState.loading) {
      catalogStatusEl.className = 'tools-catalog-status';
      catalogStatusEl.textContent = t('tools.catalogLoading');
      if (catalogUpdateAllBtn) catalogUpdateAllBtn.hidden = true;
      return;
    }

    if (catalogState.error) {
      catalogStatusEl.className = 'tools-catalog-status tools-catalog-status-error';
      catalogStatusEl.textContent = t('tools.catalogError', { error: catalogState.error });
      if (catalogUpdateAllBtn) catalogUpdateAllBtn.hidden = true;
      return;
    }

    const evaluated = evaluateCatalogAgainstLocal(catalogState.tools, loadTools());
    const updateCount = evaluated.filter((i) => i.status === 'update_available').length;
    const installedCount = evaluated.filter(
      (i) => i.status === 'up_to_date' || i.status === 'update_available',
    ).length;

    catalogStatusEl.className = 'tools-catalog-status';
    catalogStatusEl.textContent = t('tools.catalogSummary', {
      total: evaluated.length,
      installed: installedCount,
      updates: updateCount,
    });

    if (catalogUpdateAllBtn) {
      catalogUpdateAllBtn.hidden = updateCount === 0;
      catalogUpdateAllBtn.textContent = t('tools.catalogUpdateAllBtn', { count: updateCount });
    }

    if (evaluated.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tools-empty';
      empty.textContent = t('tools.catalogEmpty');
      catalogListEl.appendChild(empty);
      return;
    }

    // Updates zuerst, dann neue Tools, dann aktuelle, dann inkompatible
    const order = { update_available: 0, not_installed: 1, up_to_date: 2, incompatible: 3 };
    evaluated.sort(
      (a, b) =>
        (order[a.status] ?? 9) - (order[b.status] ?? 9) ||
        a.entry.name.localeCompare(b.entry.name, getLocale(), { sensitivity: 'base', numeric: true }),
    );

    for (const item of evaluated) {
      const { entry, localTool, status, isCustomized } = item;
      const busy = catalogBusyIds.has(entry.id);

      const card = document.createElement('div');
      card.className =
        'tool-card' + (status === 'update_available' ? ' tool-card-update' : '');

      const header = document.createElement('div');
      header.className = 'tool-card-header';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'tool-catalog-title-wrap';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'tool-card-name';
      nameSpan.textContent = entry.name;
      titleWrap.appendChild(nameSpan);

      const statusBadge = document.createElement('span');
      if (status === 'update_available') {
        statusBadge.className = 'tool-catalog-badge tool-catalog-badge-update';
        statusBadge.textContent = t('tools.catalogStatusUpdate');
      } else if (status === 'up_to_date') {
        statusBadge.className = 'tool-catalog-badge tool-catalog-badge-current';
        statusBadge.textContent = t('tools.catalogStatusCurrent');
      } else if (status === 'incompatible') {
        statusBadge.className = 'tool-catalog-badge tool-catalog-badge-incompatible';
        statusBadge.textContent = t('tools.catalogStatusIncompatible', {
          version: entry.minAppVersion,
        });
      } else {
        statusBadge.className = 'tool-catalog-badge tool-catalog-badge-new';
        statusBadge.textContent = t('tools.catalogStatusNew');
      }
      titleWrap.appendChild(statusBadge);

      const actions = document.createElement('div');
      actions.className = 'tool-card-actions';

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      if (status === 'update_available') {
        actionBtn.className = 'btn btn-small btn-primary';
        actionBtn.textContent = busy ? t('tools.catalogInstalling') : t('tools.catalogUpdateBtn');
        actionBtn.disabled = busy;
        actionBtn.addEventListener('click', () => handleInstallCatalogEntry(item));
      } else if (status === 'not_installed') {
        actionBtn.className = 'btn btn-small btn-primary';
        actionBtn.textContent = busy ? t('tools.catalogInstalling') : t('tools.catalogInstallBtn');
        actionBtn.disabled = busy;
        actionBtn.addEventListener('click', () => handleInstallCatalogEntry(item));
      } else if (status === 'up_to_date') {
        actionBtn.className = 'btn btn-small btn-ghost';
        actionBtn.textContent = busy ? t('tools.catalogInstalling') : t('tools.catalogReinstallBtn');
        actionBtn.title = t('tools.catalogReinstallTitle');
        actionBtn.disabled = busy;
        actionBtn.addEventListener('click', () => handleInstallCatalogEntry(item));
      } else {
        actionBtn.className = 'btn btn-small btn-ghost';
        actionBtn.textContent = t('tools.catalogIncompatibleBtn');
        actionBtn.disabled = true;
      }
      actions.appendChild(actionBtn);

      header.appendChild(titleWrap);
      header.appendChild(actions);
      card.appendChild(header);

      if (entry.description) {
        const desc = document.createElement('div');
        desc.className = 'tool-card-desc';
        desc.textContent = entry.description;
        card.appendChild(desc);
      }

      if (entry.changelog) {
        const cl = document.createElement('div');
        cl.className = 'tool-catalog-changelog';
        cl.textContent = entry.changelog;
        card.appendChild(cl);
      }

      const isPy = entry.runtime === 'python';
      const runtimeBadge = `<span class="tool-runtime-badge${isPy ? ' tool-runtime-badge-python' : ''}">${escapeHtml(t(isPy ? 'tools.runtimeBadgePy' : 'tools.runtimeBadgeJs'))}</span>`;
      const versionText =
        status === 'update_available' && localTool
          ? `v${normalizeToolVersion(localTool.toolVersion)} → v${entry.toolVersion}`
          : `v${entry.toolVersion}`;
      const versionBadge = `<span class="tool-version-badge">${escapeHtml(versionText)}</span>`;
      const customBadge = isCustomized
        ? `<span class="tool-custom-badge" title="${escapeHtml(t('tools.customBadgeTitle'))}">${escapeHtml(t('tools.customBadge'))}</span>`
        : '';
      const confirmBadge = entry.requireConfirmation
        ? `<span>·</span><span class="tool-confirm-badge" title="${escapeHtml(t('tools.confirmBadgeTitle'))}">🛡️ ${escapeHtml(t('tools.confirmBadge'))}</span>`
        : '';

      const meta = document.createElement('div');
      meta.className = 'tool-card-meta';
      meta.innerHTML = `${runtimeBadge}${versionBadge}${customBadge}${confirmBadge}`;
      card.appendChild(meta);

      catalogListEl.appendChild(card);
    }
  }

  // ---------- Event-Listener ----------
  newBtn.addEventListener('click', () => openEditor(null));
  catalogBtn?.addEventListener('click', showCatalogView);
  catalogBackBtn?.addEventListener('click', showListView);
  catalogRefreshBtn?.addEventListener('click', loadCatalog);
  catalogUpdateAllBtn?.addEventListener('click', handleUpdateAllCatalogEntries);
  toggleCodingBtn?.addEventListener('click', handleToggleCodingTools);
  toggleAllBtn?.addEventListener('click', handleToggleAllTools);
  importBtn.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (file) await handleImportFile(file);
  });
  exportAllBtn.addEventListener('click', handleExportAll);
  resetBtn?.addEventListener('click', handleResetDefaults);
  closeBtn?.addEventListener('click', () => dialog.close());

  backBtn.addEventListener('click', showListView);
  cancelBtn.addEventListener('click', showListView);
  editorCloseBtn?.addEventListener('click', () => dialog.close());
  addParamBtn.addEventListener('click', () => {
    addParamRow();
    renderTestFields();
  });
  testArgsInput.addEventListener('input', () => {
    // Wenn gültiges JSON eingetippt wird, die Parameter-Felder mit aktualisieren
    let parsed;
    try {
      parsed = JSON.parse(testArgsInput.value.trim() || '{}');
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const rows = testFieldsEl.querySelectorAll('.tool-test-field-row');
    for (const row of rows) {
      const key = row.dataset.paramName;
      const type = row.dataset.paramType;
      const input = row.querySelector('.tool-test-field-input');
      if (!key || !input || !(key in parsed)) continue;
      if (type === 'boolean') {
        input.checked = Boolean(parsed[key]);
        const span = row.querySelector('.tool-test-bool-wrap span');
        if (span) span.textContent = input.checked ? 'true' : 'false';
      } else {
        input.value = parsed[key] === null || parsed[key] === undefined ? '' : String(parsed[key]);
      }
    }
  });
  editorForm.addEventListener('submit', handleSaveEditor);
  testRunBtn.addEventListener('click', handleRunTest);

  scriptInput.addEventListener('input', syncScriptHighlight);
  scriptInput.addEventListener('scroll', syncScriptScroll);
  runtimeSelect?.addEventListener('change', () => {
    const current = scriptInput.value.trim();
    if (getSelectedRuntime() === 'python' && (current === '' || current === DEFAULT_JS_TEMPLATE.trim())) {
      scriptInput.value = DEFAULT_PY_TEMPLATE;
    } else if (getSelectedRuntime() === 'javascript' && (current === '' || current === DEFAULT_PY_TEMPLATE.trim())) {
      scriptInput.value = DEFAULT_JS_TEMPLATE;
    }
    updateRuntimeUi();
  });

  // Tab-Taste im Code-Editor fügt 2 Leerzeichen ein
  scriptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = scriptInput.selectionStart;
      const end = scriptInput.selectionEnd;
      scriptInput.value = `${scriptInput.value.slice(0, start)}  ${scriptInput.value.slice(end)}`;
      scriptInput.selectionStart = scriptInput.selectionEnd = start + 2;
      syncScriptHighlight();
    }
  });

  return {
    open() {
      showListView();
      if (!dialog.open) {
        dialog.showModal();
      }
    },
    refreshTranslations() {
      if (dialog.open && !listView.hidden) {
        renderToolsList();
      } else if (dialog.open && catalogView && !catalogView.hidden) {
        renderCatalogList();
      } else if (dialog.open && !editorForm.hidden) {
        updateRuntimeUi();
      }
    },
  };
}
