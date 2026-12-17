// Benutzeroberfläche für den Server-Manager (Profile, Verbindungstest, JSON-Import/-Export)

import { OllamaClient } from './ollama.js';
import {
  loadServers,
  getActiveServerId,
  setActiveServerId,
  upsertServer,
  deleteServer,
  generateServerId,
  normalizeServerUrl,
  validateServer,
  serializeServerForExport,
  serializeAllServersForExport,
  parseImportedServersJson,
  importServers,
} from './serverStorage.js';
import { t } from './i18n.js';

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

/**
 * Initialisiert den Server-Manager-Dialog (Listenansicht + Editor).
 * @param {object} opts
 * @param {string} opts.defaultUrl
 * @param {(message: string, type?: string) => void} opts.showToast
 * @param {() => string} opts.getProxyAuth
 * @param {(info: object) => Promise<string|null>} opts.onProxyAuthRequired
 * @param {(server: object|null, options?: { reconnect?: boolean }) => void} opts.onServersChanged
 */
export function initServerManagerUi({
  defaultUrl,
  showToast,
  getProxyAuth,
  onProxyAuthRequired,
  onServersChanged,
}) {
  const $ = (id) => document.getElementById(id);

  const dialog = $('servers-dialog');
  const listView = $('servers-list-view');
  const listEl = $('servers-list');
  const newBtn = $('servers-new-btn');
  const testAllBtn = $('servers-test-all-btn');
  const importBtn = $('servers-import-btn');
  const importInput = $('servers-import-input');
  const exportAllBtn = $('servers-export-all-btn');
  const closeBtn = $('servers-close-btn');

  const editorForm = $('server-editor-form');
  const editorTitle = $('server-editor-title');
  const backBtn = $('server-editor-back-btn');
  const editorCloseBtn = $('server-editor-close-btn');
  const cancelBtn = $('server-editor-cancel-btn');

  const nameInput = $('server-name-input');
  const urlInput = $('server-url-input');
  const apiKeyInput = $('server-api-key-input');
  const toggleApiKeyBtn = $('server-toggle-api-key-btn');
  const editorTestBtn = $('server-editor-test-btn');
  const editorTestOutput = $('server-editor-test-output');
  const editorErrorEl = $('server-editor-error');

  if (!dialog) {
    return {
      open: () => {},
      refreshTranslations: () => {},
      setKnownStatus: () => {},
    };
  }

  let editingServerId = null;
  let editorTestRunning = false;
  let testingAll = false;
  // Map<serverId, { kind: 'idle'|'checking'|'online'|'error', version?: string, latencyMs?: number, error?: string }>
  const statusMap = new Map();
  let testRunCounter = 0;

  function updateApiKeyToggleUi() {
    if (!apiKeyInput || !toggleApiKeyBtn) return;
    const visible = apiKeyInput.type === 'text';
    const label = visible ? t('sidebar.apiKeyHide') : t('sidebar.apiKeyShow');
    toggleApiKeyBtn.title = label;
    toggleApiKeyBtn.setAttribute('aria-label', label);
    toggleApiKeyBtn.setAttribute('aria-pressed', String(visible));
    const eyeIcon = toggleApiKeyBtn.querySelector('.icon-eye');
    const eyeOffIcon = toggleApiKeyBtn.querySelector('.icon-eye-off');
    if (eyeIcon) eyeIcon.hidden = visible;
    if (eyeOffIcon) eyeOffIcon.hidden = !visible;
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

  function mapValidationError(code) {
    switch (code) {
      case 'SERVER_NAME_REQUIRED':
        return t('servers.errNameRequired');
      case 'SERVER_URL_REQUIRED':
        return t('servers.errUrlRequired');
      case 'SERVER_URL_INVALID':
        return t('servers.errUrlInvalid');
      case 'INVALID_JSON':
        return t('servers.errInvalidJson');
      case 'INVALID_FORMAT':
        return t('servers.errInvalidFormat');
      case 'NO_VALID_SERVERS':
        return t('servers.errNoValidServers');
      default:
        return code || t('servers.errUnknown');
    }
  }

  function formatStatusText(st) {
    if (!st || st.kind === 'idle') {
      return { cls: 'server-status-idle', text: t('servers.statusIdle') };
    }
    if (st.kind === 'checking') {
      return { cls: 'server-status-checking', text: t('servers.statusChecking') };
    }
    if (st.kind === 'online') {
      const msPart = Number.isFinite(st.latencyMs) ? ` · ${st.latencyMs} ms` : '';
      const text = st.version
        ? t('servers.statusOnlineVersion', { version: st.version }) + msPart
        : t('servers.statusOnline') + msPart;
      return { cls: 'server-status-online', text };
    }
    return {
      cls: 'server-status-error',
      text: t('servers.statusOffline', { error: st.error || '' }),
    };
  }

  async function pingServerConfig({ url, apiKey }) {
    const client = new OllamaClient(url, {
      apiKey,
      proxyAuth: getProxyAuth?.() || '',
      onProxyAuthRequired,
    });
    const start = performance.now();
    const res = await client.ping();
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    return { version: res?.version || '', latencyMs };
  }

  async function testSingleServer(server) {
    const runId = ++testRunCounter;
    statusMap.set(server.id, { kind: 'checking' });
    updateServerCardStatus(server.id);

    try {
      const { version, latencyMs } = await pingServerConfig(server);
      statusMap.set(server.id, { kind: 'online', version, latencyMs });
    } catch (err) {
      statusMap.set(server.id, { kind: 'error', error: err.message || String(err) });
    }

    // Nur DOM aktualisieren, wenn Karte noch existiert
    if (runId <= testRunCounter) {
      updateServerCardStatus(server.id);
    }
  }

  async function testAllServers() {
    if (testingAll) return;
    const servers = loadServers(defaultUrl);
    if (servers.length === 0) return;

    testingAll = true;
    if (testAllBtn) testAllBtn.disabled = true;
    try {
      await Promise.allSettled(servers.map((srv) => testSingleServer(srv)));
    } finally {
      testingAll = false;
      if (testAllBtn) testAllBtn.disabled = false;
    }
  }

  function updateServerCardStatus(serverId) {
    const card = listEl.querySelector(`.server-card[data-server-id="${CSS.escape(serverId)}"]`);
    if (!card) return;
    const statusEl = card.querySelector('.server-card-status');
    const testBtn = card.querySelector('.server-test-btn');
    const st = statusMap.get(serverId);
    const { cls, text } = formatStatusText(st);
    if (statusEl) {
      statusEl.className = `server-card-status ${cls}`;
      statusEl.textContent = text;
    }
    if (testBtn) {
      testBtn.disabled = st?.kind === 'checking';
    }
  }

  function renderServersList() {
    const servers = loadServers(defaultUrl);
    const activeId = getActiveServerId();
    listEl.innerHTML = '';

    if (servers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tools-empty';
      empty.textContent = t('servers.empty');
      listEl.appendChild(empty);
      return;
    }

    for (const server of servers) {
      const isActive = server.id === activeId;
      const card = document.createElement('div');
      card.className = 'server-card' + (isActive ? ' server-card-active' : '');
      card.dataset.serverId = server.id;

      const header = document.createElement('div');
      header.className = 'server-card-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'server-card-title-group';

      const nameEl = document.createElement('span');
      nameEl.className = 'server-card-name';
      nameEl.textContent = server.name;
      titleGroup.appendChild(nameEl);

      if (isActive) {
        const activeBadge = document.createElement('span');
        activeBadge.className = 'server-badge server-badge-active';
        activeBadge.textContent = t('servers.activeBadge');
        titleGroup.appendChild(activeBadge);
      }

      if (server.apiKey) {
        const keyBadge = document.createElement('span');
        keyBadge.className = 'server-badge server-badge-key';
        keyBadge.textContent = t('servers.apiKeyBadge');
        keyBadge.title = t('servers.apiKeyBadgeTitle');
        titleGroup.appendChild(keyBadge);
      }

      const actions = document.createElement('div');
      actions.className = 'server-card-actions';

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = isActive ? 'btn btn-small btn-ghost' : 'btn btn-small btn-primary';
      selectBtn.textContent = isActive ? t('servers.reconnect') : t('servers.use');
      selectBtn.addEventListener('click', () => {
        setActiveServerId(server.id);
        renderServersList();
        onServersChanged?.(server, { reconnect: true });
        showToast(t('servers.toastSwitched', { name: server.name }), 'info');
      });

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'btn btn-small btn-ghost server-test-btn';
      testBtn.textContent = t('servers.test');
      testBtn.disabled = statusMap.get(server.id)?.kind === 'checking';
      testBtn.addEventListener('click', () => testSingleServer(server));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-small btn-ghost';
      editBtn.textContent = t('servers.edit');
      editBtn.addEventListener('click', () => openEditor(server));

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'btn btn-small btn-ghost';
      exportBtn.textContent = t('servers.export');
      exportBtn.addEventListener('click', () => {
        const slug = server.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || server.id;
        downloadJsonFile(`server-${slug}.json`, serializeServerForExport(server));
        showToast(t('servers.toastExported'), 'success');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-small btn-ghost tool-delete-btn';
      delBtn.textContent = t('servers.delete');
      delBtn.addEventListener('click', () => {
        if (!window.confirm(t('servers.deleteConfirm', { name: server.name }))) return;
        const wasActive = server.id === getActiveServerId();
        statusMap.delete(server.id);
        const remaining = deleteServer(server.id, defaultUrl);
        const nextActive = remaining.find((s) => s.id === getActiveServerId()) || remaining[0] || null;
        renderServersList();
        onServersChanged?.(nextActive, { reconnect: wasActive });
        showToast(t('servers.toastDeleted', { name: server.name }), 'info');
      });

      actions.appendChild(selectBtn);
      actions.appendChild(testBtn);
      actions.appendChild(editBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);

      header.appendChild(titleGroup);
      header.appendChild(actions);

      const urlEl = document.createElement('div');
      urlEl.className = 'server-card-url';
      urlEl.textContent = server.url;

      const statusEl = document.createElement('div');
      const { cls, text } = formatStatusText(statusMap.get(server.id));
      statusEl.className = `server-card-status ${cls}`;
      statusEl.textContent = text;

      card.appendChild(header);
      card.appendChild(urlEl);
      card.appendChild(statusEl);
      listEl.appendChild(card);
    }
  }

  function showListView() {
    listView.hidden = false;
    editorForm.hidden = true;
    renderServersList();
  }

  function openEditor(server = null) {
    editingServerId = server ? server.id : null;
    editorTitle.textContent = server ? t('servers.editorTitleEdit') : t('servers.editorTitleNew');

    nameInput.value = server?.name ?? '';
    urlInput.value = server?.url ?? '';
    apiKeyInput.value = server?.apiKey ?? '';
    apiKeyInput.type = 'password';
    updateApiKeyToggleUi();

    editorTestOutput.hidden = true;
    editorTestOutput.textContent = '';
    editorTestOutput.className = 'server-editor-test-output';
    showEditorError('');

    listView.hidden = true;
    editorForm.hidden = false;
    nameInput.focus();
  }

  async function runEditorTest() {
    if (editorTestRunning) return;
    const rawUrl = normalizeServerUrl(urlInput.value);
    const apiKey = apiKeyInput.value.trim();

    if (!rawUrl) {
      showEditorError(t('servers.errUrlRequired'));
      urlInput.focus();
      return;
    }
    const urlCheck = validateServer({ name: 'test', url: rawUrl, apiKey });
    if (urlCheck) {
      showEditorError(mapValidationError(urlCheck));
      urlInput.focus();
      return;
    }
    showEditorError('');

    editorTestRunning = true;
    editorTestBtn.disabled = true;
    editorTestOutput.hidden = false;
    editorTestOutput.className = 'server-editor-test-output server-status-checking';
    editorTestOutput.textContent = t('servers.statusChecking');

    try {
      const { version, latencyMs } = await pingServerConfig({ url: rawUrl, apiKey });
      const { cls, text } = formatStatusText({ kind: 'online', version, latencyMs });
      editorTestOutput.className = `server-editor-test-output ${cls}`;
      editorTestOutput.textContent = text;
    } catch (err) {
      const { cls, text } = formatStatusText({ kind: 'error', error: err.message || String(err) });
      editorTestOutput.className = `server-editor-test-output ${cls}`;
      editorTestOutput.textContent = text;
    } finally {
      editorTestRunning = false;
      editorTestBtn.disabled = false;
    }
  }

  function handleSave(e) {
    e.preventDefault();
    const candidate = {
      id: editingServerId || generateServerId(),
      name: nameInput.value.trim(),
      url: normalizeServerUrl(urlInput.value),
      apiKey: apiKeyInput.value.trim(),
    };

    const validationErr = validateServer(candidate);
    if (validationErr) {
      showEditorError(mapValidationError(validationErr));
      return;
    }

    const wasNew = !editingServerId;
    const prevActiveId = getActiveServerId();
    const { server: saved } = upsertServer(candidate, defaultUrl);

    // Status-Cache für bearbeiteten Server zurücksetzen (URL/Key könnten sich geändert haben)
    statusMap.delete(saved.id);

    const shouldReconnect = saved.id === prevActiveId || (!prevActiveId && wasNew);
    showEditorError('');
    showListView();
    onServersChanged?.(
      shouldReconnect ? saved : loadServers(defaultUrl).find((s) => s.id === getActiveServerId()) || saved,
      { reconnect: shouldReconnect },
    );
    showToast(t('servers.toastSaved', { name: saved.name }), 'success');
    testSingleServer(saved);
  }

  function handleExportAll() {
    const servers = loadServers(defaultUrl);
    if (servers.length === 0) {
      showToast(t('servers.toastNothingToExport'), 'info');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`ollama-servers-${stamp}.json`, serializeAllServersForExport(servers));
    showToast(t('servers.toastExported'), 'success');
  }

  async function handleImportFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedServersJson(text);
      const { servers, added, updated } = importServers(parsed, defaultUrl);
      const active = servers.find((s) => s.id === getActiveServerId()) || servers[0] || null;
      renderServersList();
      onServersChanged?.(active, { reconnect: false });
      showToast(t('servers.toastImported', { added, updated }), 'success');
      testAllServers();
    } catch (err) {
      showToast(t('servers.toastImportError', { error: mapValidationError(err.message) }), 'error');
    }
  }

  // Event-Listener
  newBtn?.addEventListener('click', () => openEditor(null));
  testAllBtn?.addEventListener('click', testAllServers);
  exportAllBtn?.addEventListener('click', handleExportAll);
  importBtn?.addEventListener('click', () => importInput?.click());
  importInput?.addEventListener('change', () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    handleImportFile(file);
  });

  closeBtn?.addEventListener('click', () => dialog.close());
  backBtn?.addEventListener('click', showListView);
  editorCloseBtn?.addEventListener('click', () => dialog.close());
  cancelBtn?.addEventListener('click', showListView);

  toggleApiKeyBtn?.addEventListener('click', () => {
    if (!apiKeyInput) return;
    apiKeyInput.type = apiKeyInput.type === 'password' ? 'text' : 'password';
    updateApiKeyToggleUi();
  });

  editorTestBtn?.addEventListener('click', runEditorTest);
  editorForm?.addEventListener('submit', handleSave);

  return {
    open() {
      showListView();
      if (!dialog.open) {
        dialog.showModal();
      }
      testAllServers();
    },
    setKnownStatus(serverId, status) {
      if (!serverId || !status) return;
      statusMap.set(serverId, status);
      if (dialog.open && !listView.hidden) {
        updateServerCardStatus(serverId);
      }
    },
    refreshTranslations() {
      updateApiKeyToggleUi();
      if (!listView.hidden) {
        renderServersList();
      } else {
        editorTitle.textContent = editingServerId
          ? t('servers.editorTitleEdit')
          : t('servers.editorTitleNew');
      }
    },
  };
}
