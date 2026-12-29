import { OllamaClient, debugHooks } from './ollama.js';
import { renderMarkdown } from './markdown.js';
import { readFile, buildAttachmentPrompt } from './files.js';
import { openCropDialog } from './crop.js';
import { exportChatToPdf } from './pdfExport.js';
import { t, getLanguage, setLanguage, getLocale, applyTranslations } from './i18n.js';
import {
  getEnabledTools,
  areToolsGloballyEnabled,
  setToolsGloballyEnabled,
  getCodingWorkspaceRoot,
  setCodingWorkspaceRoot,
} from './toolStorage.js';
import {
  executeTool,
  pickLocalFolder,
  checkPythonRunnerStatus,
  getCustomPythonRunnerUrl,
  setCustomPythonRunnerUrl,
} from './toolSandbox.js';
import { initToolManagerUi } from './toolManagerUi.js';
import { loadServers, getActiveServer, setActiveServerId } from './serverStorage.js';
import { initServerManagerUi } from './serverManagerUi.js';
import {
  loadSettingsProfiles,
  getActiveSettingsProfile,
  setActiveSettingsId,
  createDefaultSettingsValues,
  clampMaxToolIterations,
} from './settingsStorage.js';
import { initSettingsManagerUi, formatSettingsSummary } from './settingsManagerUi.js';

// Standard-URL: im Dev-Modus den Vite-Proxy (/ollama) nutzen, um CORS-Probleme zu vermeiden
const DEFAULT_OLLAMA_URL = import.meta.env.DEV ? '/ollama' : 'http://localhost:11434';
const CHAT_STORAGE_KEY = 'ollama_chat_messages';

const initialServer = getActiveServer(DEFAULT_OLLAMA_URL);
const initialSettings = getActiveSettingsProfile();

// ---------- Zustand ----------
const state = {
  client: null,
  activeServerId: initialServer?.id || '',
  baseUrl: initialServer?.url || DEFAULT_OLLAMA_URL,
  apiKey: initialServer?.apiKey || '',
  proxyAuth: sessionStorage.getItem('ollama_proxy_auth') || '',
  currentModel: localStorage.getItem('ollama_model') || '',
  models: [],
  messages: loadChatHistory(), // {role, content, images?, thinking?, meta?}
  pendingAttachments: [], // {name, kind, content?, base64?, error?}
  streaming: false,
  abortController: null,
  activeSettingsId: initialSettings?.id || '',
  settings: initialSettings || createDefaultSettingsValues(),
};

function loadChatHistory() {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function stripLargeMedia(msg, { stripAttachments = false } = {}) {
  const { images, audio, ...rest } = msg;
  if (audio && typeof audio === 'object') {
    const { dataUrl, ...audioMeta } = audio;
    rest.audio = audioMeta;
  }
  if (stripAttachments) {
    delete rest.attachments;
    delete rest.displayText;
  }
  return rest;
}

function saveChatHistory() {
  try {
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(state.messages));
  } catch {
    // Fallback bei vollem Speicher (z. B. große Base64-Bilder oder Audio): Verlauf ohne Medien-Daten sichern
    try {
      const textOnly = state.messages.map((m) => stripLargeMedia(m));
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(textOnly));
    } catch {
      // Zweiter Fallback: auch doppelte Anhang-Metadaten weglassen (Inhalt bleibt in msg.content)
      try {
        const compact = state.messages.map((m) => stripLargeMedia(m, { stripAttachments: true }));
        localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(compact));
      } catch {
        // Speicherlimit weiterhin erreicht -> still ignorieren
      }
    }
  }
}

// ---------- localStorage-Helfer ----------
function lsBool(key) {
  return localStorage.getItem(key) === 'true';
}

// ---------- DOM-Referenzen ----------
const $ = (id) => document.getElementById(id);
const els = {
  app: $('app'),
  sidebar: $('sidebar'),
  toggleSidebarBtn: $('toggle-sidebar-btn'),
  serverSelect: $('server-select'),
  serverUrlPreview: $('server-url-preview'),
  serversBtn: $('servers-btn'),
  connectBtn: $('connect-btn'),
  connectionStatus: $('connection-status'),
  modelSelect: $('model-select'),
  modelInfo: $('model-info'),
  modelInfoBtn: $('model-info-btn'),
  modelInfoDialog: $('model-info-dialog'),
  modelInfoCloseBtn: $('model-info-close-btn'),
  modelInfoDialogModel: $('model-info-dialog-model'),
  modelInfoRefreshBtn: $('model-info-refresh-btn'),
  modelInfoStatus: $('model-info-status'),
  modelInfoJsonSection: $('model-info-json-section'),
  modelInfoJsonTree: $('model-info-json-tree'),
  modelInfoExpandAllBtn: $('model-info-expand-all-btn'),
  modelInfoCollapseAllBtn: $('model-info-collapse-all-btn'),
  modelInfoCopyBtn: $('model-info-copy-btn'),
  capabilitiesChips: $('capabilities-chips'),
  settingsSelect: $('settings-select'),
  settingsPreview: $('settings-preview'),
  settingsBtn: $('settings-btn'),
  thinkingRow: $('thinking-row'),
  enableThinking: $('enable-thinking'),
  thinkingSelect: $('setting-thinking'),
  speechRow: $('speech-row'),
  enableSpeech: $('enable-speech'),
  speechVoiceSelect: $('setting-speech-voice'),
  refreshModelsBtn: $('refresh-models-btn'),
  newChatBtn: $('new-chat-btn'),
  language: $('setting-language'),
  appVersionValue: $('app-version-value'),
  pythonRunnerChip: $('python-runner-chip'),
  pythonRunnerDialog: $('python-runner-dialog'),
  pythonRunnerCloseBtn: $('python-runner-close-btn'),
  pythonRunnerRecheckBtn: $('python-runner-recheck-btn'),
  pythonRunnerStatusCard: $('python-runner-status-card'),
  pythonRunnerStatusTitle: $('python-runner-status-title'),
  pythonRunnerStatusDetail: $('python-runner-status-detail'),
  pythonRunnerStatusEndpoint: $('python-runner-status-endpoint'),
  pythonRunnerUrlForm: $('python-runner-url-form'),
  pythonRunnerUrlInput: $('python-runner-url-input'),
  pythonRunnerUrlSaveBtn: $('python-runner-url-save-btn'),
  pythonRunnerUrlResetBtn: $('python-runner-url-reset-btn'),
  currentModelLabel: $('current-model-label'),
  chatState: $('chat-state'),
  saveChatBtn: $('save-chat-btn'),
  loadChatBtn: $('load-chat-btn'),
  loadChatInput: $('load-chat-input'),
  exportChatBtn: $('export-chat-btn'),
  exportPdfBtn: $('export-pdf-btn'),
  messages: $('messages'),
  toastContainer: $('toast-container'),
  welcome: $('welcome'),
  promptInput: $('prompt-input'),
  sendBtn: $('send-btn'),
  stopBtn: $('stop-btn'),
  attachBtn: $('attach-btn'),
  screenshotBtn: $('screenshot-btn'),
  fileInput: $('file-input'),
  attachmentsBar: $('attachments-bar'),
  debugEnabled: $('debug-enabled'),
  debugBtn: $('debug-btn'),
  debugDialog: $('debug-dialog'),
  debugLog: $('debug-log'),
  debugClearBtn: $('debug-clear-btn'),
  debugCloseBtn: $('debug-close-btn'),
  processesBtn: $('processes-btn'),
  processesDialog: $('processes-dialog'),
  processesStatus: $('processes-status'),
  processesRefreshBtn: $('processes-refresh-btn'),
  processesCloseBtn: $('processes-close-btn'),
  processesTbody: $('processes-tbody'),
  toolsEnabled: $('tools-enabled'),
  toolsBtn: $('tools-btn'),
  toolsCountBadge: $('tools-count-badge'),
  codingWorkspaceInput: $('coding-workspace-input'),
  codingWorkspaceBrowseBtn: $('coding-workspace-browse-btn'),
  codingWorkspaceClearBtn: $('coding-workspace-clear-btn'),
  proxyAuthDialog: $('proxy-auth-dialog'),
  proxyAuthForm: $('proxy-auth-form'),
  proxyAuthDesc: $('proxy-auth-desc'),
  proxyAuthError: $('proxy-auth-error'),
  proxyAuthUser: $('proxy-auth-user'),
  proxyAuthPass: $('proxy-auth-pass'),
  proxyAuthCloseBtn: $('proxy-auth-close-btn'),
  proxyAuthCancelBtn: $('proxy-auth-cancel-btn'),
  toolConfirmDialog: $('tool-confirm-dialog'),
  toolConfirmCloseBtn: $('tool-confirm-close-btn'),
  toolConfirmName: $('tool-confirm-name'),
  toolConfirmRuntime: $('tool-confirm-runtime'),
  toolConfirmWorkspaceRow: $('tool-confirm-workspace-row'),
  toolConfirmWorkspaceValue: $('tool-confirm-workspace-value'),
  toolConfirmCommandWrap: $('tool-confirm-command-wrap'),
  toolConfirmCommand: $('tool-confirm-command'),
  toolConfirmArgs: $('tool-confirm-args'),
  toolConfirmDenyBtn: $('tool-confirm-deny-btn'),
  toolConfirmApproveBtn: $('tool-confirm-approve-btn'),
};

// ---------- Hilfsfunktionen ----------
function formatBytes(bytes) {
  if (!bytes) return '';
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

let connectionStatusState = { kind: 'offline', version: '', error: '' };
let lastModelDetails = null;
let modelInfoDialogData = null;
let modelInfoRequestId = 0;

function renderConnectionStatus() {
  const { kind, version, error } = connectionStatusState;
  if (kind === 'checking') {
    setStatus(t('status.checking'), 'status-checking');
  } else if (kind === 'online') {
    setStatus(version ? t('status.online', { version }) : t('status.onlineNoVersion'), 'status-online');
  } else if (kind === 'error') {
    setStatus(t('status.error', { error }), 'status-offline');
  } else if (kind === 'modelsError') {
    setStatus(t('status.modelsError', { error }), 'status-offline');
  } else {
    setStatus(t('status.offline'), 'status-offline');
  }
}

function setStatus(text, cls) {
  els.connectionStatus.textContent = text;
  els.connectionStatus.className = `status ${cls}`;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function showToast(message, type = 'info') {
  const container = els.toastContainer;
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('toast-hide');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    setTimeout(() => toast.remove(), 400);
  }, 3500);
}

function detectImageMime(base64) {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('R0lGOD')) return 'image/gif';
  if (base64.startsWith('UklGR')) return 'image/webp';
  if (base64.startsWith('Qk')) return 'image/bmp';
  return 'image/png';
}

// ---------- Nachrichten rendering ----------
function renderMessages() {
  els.messages.innerHTML = '';
  if (state.messages.length === 0) {
    els.messages.appendChild(els.welcome);
    els.welcome.style.display = '';
    return;
  }
  els.welcome.style.display = 'none';
  for (const msg of state.messages) {
    const el = createMessageEl(msg);
    if (el) els.messages.appendChild(el);
  }
  scrollToBottom();
}

function formatToolDataForDisplay(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function updateToolCallEl(detailsEl, msg) {
  const status = msg.toolStatus || 'success';
  detailsEl.className = `tool-call-details tool-status-${status}`;

  const summary = detailsEl.querySelector('.tool-call-summary');
  const statusText = status === 'running'
    ? t('toolCall.statusRunning')
    : status === 'error'
      ? t('toolCall.statusError')
      : t('toolCall.statusSuccess');
  const statusIcon = status === 'running' ? '⏳' : status === 'error' ? '❌' : '✅';
  const durationText = typeof msg.toolDurationMs === 'number' ? ` · ${msg.toolDurationMs} ms` : '';

  summary.innerHTML = `
    <span class="tool-call-icon" aria-hidden="true">🛠️</span>
    <span class="tool-call-name">${escapeHtml(msg.tool_name || 'tool')}</span>
    <span class="tool-call-badge tool-badge-${status}">${statusIcon} ${escapeHtml(statusText)}${escapeHtml(durationText)}</span>
  `;

  const body = detailsEl.querySelector('.tool-call-body');
  body.innerHTML = '';

  const argsSection = document.createElement('div');
  argsSection.className = 'tool-call-section';
  const argsLabel = document.createElement('div');
  argsLabel.className = 'tool-call-section-label';
  argsLabel.textContent = t('toolCall.argsLabel');
  const argsPre = document.createElement('pre');
  argsPre.className = 'tool-call-pre';
  argsPre.textContent = formatToolDataForDisplay(msg.toolArgs ?? {});
  argsSection.appendChild(argsLabel);
  argsSection.appendChild(argsPre);
  body.appendChild(argsSection);

  if (status !== 'running' || msg.content) {
    const resSection = document.createElement('div');
    resSection.className = 'tool-call-section';
    const resLabel = document.createElement('div');
    resLabel.className = 'tool-call-section-label';
    resLabel.textContent = t('toolCall.resultLabel');
    const resPre = document.createElement('pre');
    resPre.className = 'tool-call-pre' + (status === 'error' ? ' tool-call-pre-error' : '');
    resPre.textContent = formatToolDataForDisplay(msg.content);
    resSection.appendChild(resLabel);
    resSection.appendChild(resPre);
    body.appendChild(resSection);
  }
}

function createToolCallEl(msg) {
  const details = document.createElement('details');
  details.className = 'tool-call-details';
  const summary = document.createElement('summary');
  summary.className = 'tool-call-summary';
  const body = document.createElement('div');
  body.className = 'tool-call-body';
  details.appendChild(summary);
  details.appendChild(body);
  updateToolCallEl(details, msg);
  return details;
}

// Stellt sicher, dass eine Nachricht einen Thinking-Bereich hat (wird bei
// ersten Thinking-Tokens lazy erzeugt)
function ensureThinkingBox(messageEl) {
  if (messageEl.querySelector('.thinking-details')) return;
  const details = document.createElement('details');
  details.className = 'thinking-details';
  details.open = true;
  const summary = document.createElement('summary');
  summary.textContent = '🧠 Thinking';
  const box = document.createElement('div');
  box.className = 'thinking-box';
  details.appendChild(summary);
  details.appendChild(box);
  messageEl.insertBefore(details, messageEl.firstChild);
}

const LEGACY_FILE_BLOCK_RE = /(?:^|\n{2})--- (?:Datei|File): ([^\n]+?) ---\n([\s\S]*?)\n--- (?:Ende|End) \1 ---(?=\n{2}|$)/g;

function parseLegacyFileAttachments(content) {
  if (!content || typeof content !== 'string') {
    return { displayText: content || '', attachments: [] };
  }
  const attachments = [];
  const textParts = [];
  let lastIndex = 0;
  LEGACY_FILE_BLOCK_RE.lastIndex = 0;
  let match;
  while ((match = LEGACY_FILE_BLOCK_RE.exec(content)) !== null) {
    if (match.index > lastIndex) {
      textParts.push(content.slice(lastIndex, match.index));
    }
    const name = match[1];
    const fileContent = match[2];
    const kind = name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'text';
    attachments.push({ name, kind, content: fileContent });
    lastIndex = LEGACY_FILE_BLOCK_RE.lastIndex;
  }
  if (attachments.length === 0) {
    return { displayText: content, attachments: [] };
  }
  if (lastIndex < content.length) {
    textParts.push(content.slice(lastIndex));
  }
  const displayText = textParts
    .map((part) => part.replace(/^\n+|\n+$/g, ''))
    .filter(Boolean)
    .join('\n\n');
  return { displayText, attachments };
}

function formatAttachmentMeta(att) {
  if (att.error) return t('message.attachmentError');
  const content = typeof att.content === 'string' ? att.content : '';
  const chars = content.length;
  const lineCount = content ? content.split(/\r?\n/).length : 0;
  const locale = getLocale();
  const linesLabel = lineCount === 1
    ? t('message.attachmentLineSingle')
    : t('message.attachmentLinePlural', { count: lineCount.toLocaleString(locale) });
  return t('message.attachmentMeta', {
    lines: linesLabel,
    chars: chars.toLocaleString(locale),
  });
}

function createAttachmentDetailsEl(att) {
  const details = document.createElement('details');
  details.className = 'message-attachment' + (att.error ? ' message-attachment-error' : '');

  const summary = document.createElement('summary');
  summary.className = 'message-attachment-summary';

  const icon = document.createElement('span');
  icon.className = 'message-attachment-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = att.kind === 'pdf' ? '📕' : '📄';

  const name = document.createElement('span');
  name.className = 'message-attachment-name';
  name.textContent = att.name || 'file';
  name.title = att.name || '';

  const meta = document.createElement('span');
  meta.className = 'message-attachment-meta';
  meta.textContent = formatAttachmentMeta(att);

  summary.appendChild(icon);
  summary.appendChild(name);
  summary.appendChild(meta);
  details.appendChild(summary);

  const body = document.createElement('div');
  body.className = 'message-attachment-body';
  if (att.error) {
    const errEl = document.createElement('div');
    errEl.className = 'message-attachment-error-text';
    errEl.textContent = att.error;
    body.appendChild(errEl);
  } else if (!att.content) {
    const emptyEl = document.createElement('div');
    emptyEl.className = 'message-attachment-empty';
    emptyEl.textContent = t('message.attachmentEmpty');
    body.appendChild(emptyEl);
  } else {
    const pre = document.createElement('pre');
    pre.className = 'message-attachment-content';
    pre.textContent = att.content;
    body.appendChild(pre);
  }
  details.appendChild(body);
  return details;
}

const DOWNLOAD_ICON_SVG = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const audioObjectUrlCache = new WeakMap();
const activeAudioObjectUrls = new Set();

function formatAudioSize(bytes) {
  if (!bytes || typeof bytes !== 'number') return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Audio konnte nicht kodiert werden.'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl, fallbackMime = 'audio/wav') {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1) return null;
  const header = dataUrl.slice(5, commaIndex);
  const mimeMatch = header.match(/^([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const base64 = dataUrl.slice(commaIndex + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function getAudioPlaybackUrl(audio, existingBlob = null) {
  if (!audio || typeof audio !== 'object') return '';
  if (audioObjectUrlCache.has(audio)) {
    return audioObjectUrlCache.get(audio);
  }
  const blob = existingBlob || dataUrlToBlob(audio.dataUrl, audio.mimeType || 'audio/wav');
  if (!blob) return '';
  const url = URL.createObjectURL(blob);
  audioObjectUrlCache.set(audio, url);
  activeAudioObjectUrls.add(url);
  return url;
}

function revokeAllAudioUrls() {
  for (const url of activeAudioObjectUrls) {
    URL.revokeObjectURL(url);
  }
  activeAudioObjectUrls.clear();
}

function createSpeechCardEl(audio, { autoplay = false } = {}) {
  const card = document.createElement('div');
  card.className = 'speech-card';

  const header = document.createElement('div');
  header.className = 'speech-card-header';

  const info = document.createElement('div');
  info.className = 'speech-card-info';

  const icon = document.createElement('span');
  icon.className = 'speech-card-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '🗣️';
  info.appendChild(icon);

  const voiceBadge = document.createElement('span');
  voiceBadge.className = 'speech-card-voice';
  voiceBadge.textContent = audio.voice || 'default';
  info.appendChild(voiceBadge);

  const sizeLabel = formatAudioSize(audio.sizeBytes);
  if (sizeLabel) {
    const sizeEl = document.createElement('span');
    sizeEl.className = 'speech-card-size';
    sizeEl.textContent = sizeLabel;
    info.appendChild(sizeEl);
  }

  header.appendChild(info);

  const playbackUrl = getAudioPlaybackUrl(audio);
  if (playbackUrl) {
    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'code-btn speech-download-btn';
    downloadBtn.title = t('speech.downloadTitle');
    downloadBtn.setAttribute('aria-label', t('speech.downloadAria'));
    downloadBtn.innerHTML = DOWNLOAD_ICON_SVG;
    downloadBtn.addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = playbackUrl;
      a.download = audio.filename || `speech-${Date.now()}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
    header.appendChild(downloadBtn);
  }

  card.appendChild(header);

  if (playbackUrl) {
    const player = document.createElement('audio');
    player.className = 'speech-audio-player';
    player.controls = true;
    player.preload = 'metadata';
    player.src = playbackUrl;
    card.appendChild(player);
    if (autoplay) {
      player.play().catch(() => {
        // Browser-Autoplay-Richtlinie ggf. blockiert -> Nutzer kann manuell abspielen
      });
    }
  } else {
    const fallback = document.createElement('div');
    fallback.className = 'speech-audio-unavailable';
    fallback.textContent = t('speech.audioUnavailable');
    card.appendChild(fallback);
  }

  return card;
}

function createMessageEl(msg) {
  if (msg.role === 'tool') {
    return createToolCallEl(msg);
  }
  // Reine Tool-Call-Ankündigungen ohne Text/Thinking nicht als leere Blase anzeigen
  if (
    msg.role === 'assistant'
    && !msg.content
    && !msg.thinking
    && !msg.audio
    && Array.isArray(msg.tool_calls)
    && msg.tool_calls.length > 0
  ) {
    return null;
  }

  const div = document.createElement('div');
  div.className = `message ${msg.role}`;
  if (msg.role === 'assistant') {
    // Thinking-Ausgabe (falls vorhanden) als abklappbarer Bereich
    if (msg.thinking) {
      ensureThinkingBox(div);
      div.querySelector('.thinking-box').textContent = msg.thinking;
    }
    if (msg.audio && typeof msg.audio === 'object') {
      div.appendChild(createSpeechCardEl(msg.audio));
    }
    if (msg.content || !msg.audio) {
      // Assistenten-Antworten als Markdown rendern (XSS-geschützt)
      const content = document.createElement('div');
      content.className = 'markdown-body';
      content.innerHTML = renderMarkdown(msg.content);
      div.appendChild(content);
    }
  } else {
    if (Array.isArray(msg.images) && msg.images.length > 0) {
      const gallery = document.createElement('div');
      gallery.className = 'message-images';
      for (const b64 of msg.images) {
        const img = document.createElement('img');
        img.className = 'message-image';
        img.src = `data:${detectImageMime(b64)};base64,${b64}`;
        img.alt = t('message.attachedImageAlt');
        gallery.appendChild(img);
      }
      div.appendChild(gallery);
    }

    let displayText = msg.content || '';
    let fileAttachments = [];
    if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
      displayText = typeof msg.displayText === 'string' ? msg.displayText : '';
      fileAttachments = msg.attachments;
    } else if (msg.role === 'user' && msg.content) {
      const parsed = parseLegacyFileAttachments(msg.content);
      displayText = parsed.displayText;
      fileAttachments = parsed.attachments;
    }

    if (displayText) {
      const textEl = document.createElement('div');
      textEl.className = 'message-text';
      textEl.textContent = displayText;
      div.appendChild(textEl);
    }

    if (fileAttachments.length > 0) {
      const attachmentsWrap = document.createElement('div');
      attachmentsWrap.className = 'message-attachments';
      for (const att of fileAttachments) {
        attachmentsWrap.appendChild(createAttachmentDetailsEl(att));
      }
      div.appendChild(attachmentsWrap);
    }
  }
  if (msg.meta) {
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = msg.meta;
    div.appendChild(meta);
  }
  return div;
}

function isNearBottom() {
  return els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 80;
}

function scrollToBottom(force = true) {
  if (force || isNearBottom()) {
    els.messages.scrollTop = els.messages.scrollHeight;
  }
}

function encodeBasicAuth(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return `Basic ${btoa(binary)}`;
}

let proxyAuthPromptPromise = null;

function promptForProxyAuth({ proxyHost = '', proxyUser = '', retry = false } = {}) {
  if (!els.proxyAuthDialog || !els.proxyAuthForm) return Promise.resolve(null);
  if (proxyAuthPromptPromise) return proxyAuthPromptPromise;

  proxyAuthPromptPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      els.proxyAuthPass.value = '';
      proxyAuthPromptPromise = null;
      els.proxyAuthForm.removeEventListener('submit', onSubmit);
      els.proxyAuthCloseBtn?.removeEventListener('click', onCancel);
      els.proxyAuthCancelBtn?.removeEventListener('click', onCancel);
      els.proxyAuthDialog.removeEventListener('close', onClose);
      resolve(value);
    };

    const onSubmit = (e) => {
      e.preventDefault();
      const user = els.proxyAuthUser.value.trim();
      const pass = els.proxyAuthPass.value;
      if (!user || !pass) return;
      const authHeader = encodeBasicAuth(user, pass);
      state.proxyAuth = authHeader;
      try {
        sessionStorage.setItem('ollama_proxy_auth', authHeader);
        sessionStorage.setItem('ollama_proxy_user', user);
      } catch {
        // sessionStorage ggf. nicht verfügbar
      }
      if (els.proxyAuthDialog.open) els.proxyAuthDialog.close('submit');
      finish(authHeader);
    };

    const onCancel = () => {
      if (els.proxyAuthDialog.open) els.proxyAuthDialog.close('cancel');
      finish(null);
    };

    const onClose = () => {
      finish(null);
    };

    els.proxyAuthDesc.textContent = proxyHost
      ? t('proxyAuth.desc', { host: proxyHost })
      : t('proxyAuth.descGeneric');
    if (retry) {
      els.proxyAuthError.textContent = t('proxyAuth.invalidCreds');
      els.proxyAuthError.hidden = false;
    } else {
      els.proxyAuthError.hidden = true;
    }

    const rememberedUser = sessionStorage.getItem('ollama_proxy_user') || proxyUser || '';
    if (!els.proxyAuthUser.value && rememberedUser) {
      els.proxyAuthUser.value = rememberedUser;
    }
    els.proxyAuthPass.value = '';

    els.proxyAuthForm.addEventListener('submit', onSubmit);
    els.proxyAuthCloseBtn?.addEventListener('click', onCancel);
    els.proxyAuthCancelBtn?.addEventListener('click', onCancel);
    els.proxyAuthDialog.addEventListener('close', onClose);

    if (!els.proxyAuthDialog.open) {
      els.proxyAuthDialog.showModal();
    }
    if (els.proxyAuthUser.value) {
      els.proxyAuthPass.focus();
    } else {
      els.proxyAuthUser.focus();
    }
  });

  return proxyAuthPromptPromise;
}

// ---------- Verbindung & Modelle ----------
let serverManagerController = null;

function renderServerSelector() {
  const select = els.serverSelect;
  if (!select) return;
  const servers = loadServers(DEFAULT_OLLAMA_URL);
  const active = getActiveServer(DEFAULT_OLLAMA_URL);
  select.innerHTML = '';

  if (servers.length === 0) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = t('sidebar.noServerOption');
    select.appendChild(emptyOpt);
    select.disabled = true;
    if (els.serverUrlPreview) {
      els.serverUrlPreview.textContent = '';
      els.serverUrlPreview.title = '';
    }
    return;
  }

  select.disabled = false;
  for (const srv of servers) {
    const opt = document.createElement('option');
    opt.value = srv.id;
    opt.textContent = srv.name;
    if (active && srv.id === active.id) opt.selected = true;
    select.appendChild(opt);
  }

  if (els.serverUrlPreview) {
    if (active) {
      els.serverUrlPreview.textContent = active.apiKey ? `${active.url} · 🔑` : active.url;
      els.serverUrlPreview.title = active.url;
    } else {
      els.serverUrlPreview.textContent = '';
      els.serverUrlPreview.title = '';
    }
  }
}

async function connect() {
  const active = getActiveServer(DEFAULT_OLLAMA_URL);
  if (!active) {
    state.activeServerId = '';
    state.baseUrl = '';
    state.apiKey = '';
    state.client = null;
    state.models = [];
    renderModels();
    connectionStatusState = { kind: 'offline', version: '', error: '' };
    renderConnectionStatus();
    return;
  }

  const url = active.url;
  const apiKey = active.apiKey || '';
  state.activeServerId = active.id;
  state.baseUrl = url;
  state.apiKey = apiKey;
  localStorage.setItem('ollama_url', url);
  if (apiKey) {
    localStorage.setItem('ollama_api_key', apiKey);
  } else {
    localStorage.removeItem('ollama_api_key');
  }
  state.client = new OllamaClient(url, {
    apiKey,
    proxyAuth: state.proxyAuth,
    onProxyAuthRequired: promptForProxyAuth,
  });

  connectionStatusState = { kind: 'checking', version: '', error: '' };
  renderConnectionStatus();
  if (els.connectBtn) els.connectBtn.disabled = true;

  const pingStart = performance.now();
  try {
    const version = await state.client.ping();
    const latencyMs = Math.max(1, Math.round(performance.now() - pingStart));
    connectionStatusState = { kind: 'online', version: version.version ?? '', error: '' };
    renderConnectionStatus();
    serverManagerController?.setKnownStatus(active.id, {
      kind: 'online',
      version: version.version ?? '',
      latencyMs,
    });
    await loadModels();
  } catch (err) {
    state.models = [];
    renderModels();
    connectionStatusState = { kind: 'error', version: '', error: err.message };
    renderConnectionStatus();
    serverManagerController?.setKnownStatus(active.id, {
      kind: 'error',
      error: err.message,
    });
  } finally {
    if (els.connectBtn) els.connectBtn.disabled = false;
  }
}

async function loadModels() {
  if (!state.client) return;
  try {
    const models = await state.client.listModels();
    // Alphabetisch sortieren (case-insensitiv)
    models.sort((a, b) => a.name.localeCompare(b.name, getLanguage(), { sensitivity: 'base' }));
    state.models = models;
    renderModels();
  } catch (err) {
    connectionStatusState = { kind: 'modelsError', version: '', error: err.message };
    renderConnectionStatus();
  }
}

function renderModels() {
  const select = els.modelSelect;
  select.innerHTML = '';

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = state.models.length === 0
    ? t('sidebar.noModelsFound')
    : t('sidebar.noModelOption');
  select.appendChild(placeholder);

  for (const model of state.models) {
    const option = document.createElement('option');
    option.value = model.name;
    option.textContent = `${model.name} (${formatBytes(model.size)})`;
    if (model.name === state.currentModel) option.selected = true;
    select.appendChild(option);
  }

  updateModelInfo();
}

// Thinking-Stufen werden dynamisch aus /api/show "thinking" gelesen
let thinkingLevels = [];
let thinkingDefault = null;
let thinkingSupportsFalse = false;
let thinkingSupportsTrue = false;
let speechVoices = [];

function resetSpeechControls() {
  speechVoices = [];
  if (els.speechRow) els.speechRow.hidden = true;
  if (els.speechVoiceSelect) {
    els.speechVoiceSelect.innerHTML = '';
    els.speechVoiceSelect.disabled = true;
  }
  if (els.enableSpeech) els.enableSpeech.checked = false;
}

function updateModelInfo() {
  const model = state.models.find((m) => m.name === state.currentModel);
  if (els.modelInfoBtn) els.modelInfoBtn.disabled = !model;
  if (!model) {
    els.modelInfo.textContent = '';
    els.capabilitiesChips.innerHTML = '';
    els.thinkingRow.hidden = true;
    resetSpeechControls();
    return;
  }

  resetSpeechControls();

  // Basis-Info aus /api/tags
  const details = model.details ?? {};
  const parts = [formatBytes(model.size)];
  if (details.parameter_size) parts.push(details.parameter_size);
  if (details.family) parts.push(details.family);
  els.modelInfo.textContent = parts.join(' · ');

  // Detaillierte Infos asynchron laden
  loadModelDetails(model.name);
}

async function loadModelDetails(name) {
  try {
    const info = await state.client.showModel(name);
    if (state.currentModel !== name) return;
    lastModelDetails = { name, info };
    renderModelDetails(info);
  } catch {
    if (state.currentModel !== name) return;
    lastModelDetails = null;
    els.thinkingRow.hidden = true;
    resetSpeechControls();
  }
}

// Icons für bekannte Fähigkeiten
const CAPABILITY_ICONS = {
  completion: '💬',
  thinking: '🧠',
  vision: '👁️',
  tools: '🛠️',
  embedding: '🧮',
  audio: '🔊',
  speech: '🗣️',
};

function renderCapabilityChips(capabilities) {
  const container = els.capabilitiesChips;
  container.innerHTML = '';
  for (const cap of capabilities) {
    const chip = document.createElement('span');
    chip.className = 'capability-chip';
    const icon = CAPABILITY_ICONS[cap] ?? '✨';
    chip.innerHTML = `<span class="chip-icon">${icon}</span>${escapeHtml(cap)}`;
    chip.title = t('model.capabilityTitle', { cap });
    container.appendChild(chip);
  }
}

function extractModelContextLength(info) {
  const toPositiveNumber = (val) => {
    const num = Number(val);
    return Number.isFinite(num) && num > 0 ? num : null;
  };

  const modelInfo = info?.model_info;
  if (modelInfo && typeof modelInfo === 'object') {
    // 1. Bevorzugt über general.architecture (z. B. "gemma3" -> "gemma3.context_length")
    const arch = typeof modelInfo['general.architecture'] === 'string'
      ? modelInfo['general.architecture'].trim()
      : '';
    if (arch) {
      const archCtx = toPositiveNumber(modelInfo[`${arch}.context_length`]);
      if (archCtx !== null) return archCtx;
    }

    // 2. Beliebiger *.context_length-Schlüssel in model_info (nicht serving_context_length)
    //    Einfache Architektur-Schlüssel (genau ein Punkt) vor verschachtelten Schlüsseln bevorzugen
    const primaryMatches = [];
    const nestedMatches = [];
    for (const [key, value] of Object.entries(modelInfo)) {
      if (!key.endsWith('.context_length')) continue;
      const num = toPositiveNumber(value);
      if (num === null) continue;
      if (key.indexOf('.') === key.lastIndexOf('.')) {
        primaryMatches.push(num);
      } else {
        nestedMatches.push(num);
      }
    }
    if (primaryMatches.length > 0) return Math.max(...primaryMatches);
    if (nestedMatches.length > 0) return Math.max(...nestedMatches);

    // 3. Direkter context_length-Schlüssel in model_info
    const directModelCtx = toPositiveNumber(modelInfo.context_length);
    if (directModelCtx !== null) return directModelCtx;
  }

  // Fallback nur, wenn model_info keinen *.context_length-Eintrag enthält
  return toPositiveNumber(info?.context_length ?? info?.serving_context_length);
}

function renderModelDetails(info) {
  // Eigenschaften aus /api/show "capabilities" als Chips anzeigen
  const capabilities = info.capabilities ?? [];
  renderCapabilityChips(capabilities);

  const parts = [];
  const details = info.details ?? {};
  if (details.parameter_size) parts.push(t('model.parameter', { value: details.parameter_size }));
  if (details.family) parts.push(t('model.family', { value: details.family }));
  if (details.quantization_level) parts.push(t('model.quantization', { value: details.quantization_level }));
  const ctxLength = extractModelContextLength(info);
  if (ctxLength) parts.push(t('model.context', { value: Number(ctxLength).toLocaleString(getLocale()) }));
  els.modelInfo.textContent = parts.join(' · ');

  // Thinking-Stufen aus /api/show lesen.
  // Aktuelles Ollama-Format: info.thinking = { values: [false, "low", …], default: "high" }
  let levels = [];
  thinkingDefault = null;
  thinkingSupportsFalse = false;
  thinkingSupportsTrue = false;
  const thinking = info.thinking;
  if (thinking && Array.isArray(thinking.values)) {
    // `false` in values bedeutet: Thinking lässt sich komplett ausschalten
    thinkingSupportsFalse = thinking.values.some((v) => v === false);
    // `true` in values bedeutet: Thinking lässt sich boolesch aktivieren
    thinkingSupportsTrue = thinking.values.some((v) => v === true);
    levels = thinking.values.filter((v) => typeof v === 'string' && v.trim());
    thinkingDefault = typeof thinking.default === 'string'
      ? thinking.default
      : (thinking.default === false ? '__off__' : (thinking.default === true ? 'true' : null));
  } else if (Array.isArray(thinking)) {
    // Älteres Format: direktes Array
    thinkingSupportsFalse = thinking.some((v) => v === false);
    thinkingSupportsTrue = thinking.some((v) => v === true);
    levels = thinking.filter((v) => typeof v === 'string' && v.trim());
  } else if (typeof thinking === 'string' && thinking.trim()) {
    levels = thinking.split(',').map((l) => l.trim()).filter(Boolean);
  }

  // Fallback für Thinking-Modelle, die keine Liste mit Denkstufen liefern
  const hasThinkingCapability = capabilities.includes('thinking') || thinking === true;
  const hasExplicitThinkingValues = levels.length > 0 || thinkingSupportsTrue || thinkingSupportsFalse;
  if (hasThinkingCapability && !hasExplicitThinkingValues) {
    thinkingSupportsFalse = true;
    thinkingSupportsTrue = true;
    levels = ['low', 'medium', 'high'];
  }

  thinkingLevels = levels;
  console.debug(`[Ollama] /api/show "${info.model ?? state.currentModel}" thinking:`, thinking, 'capabilities:', info.capabilities);

  // Thinking-Steuerung anzeigen, wenn das Modell thinking kann:
  // entweder mit String-Stufen, boolesch (true/false) oder über capability "thinking"
  const supportsThinking = levels.length > 0 || thinkingSupportsTrue || thinkingSupportsFalse;
  els.thinkingRow.hidden = !supportsThinking;
  if (supportsThinking) {
    populateThinkingLevels();
  } else {
    // Zurücksetzen, damit keine alten Stufen eines anderen Modells übrig bleiben
    els.thinkingSelect.innerHTML = '';
    els.enableThinking.checked = false;
    els.thinkingSelect.disabled = true;
  }

  // Speech-Steuerung anzeigen, wenn "speech" in capabilities vorkommt
  const supportsSpeech = capabilities.some((c) => String(c).toLowerCase() === 'speech');
  const rawVoices = Array.isArray(info.voices) ? info.voices : [];
  speechVoices = rawVoices
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);
  if (supportsSpeech) {
    if (els.speechRow) els.speechRow.hidden = false;
    populateSpeechVoices(capabilities);
  } else {
    resetSpeechControls();
  }
}

function populateSpeechVoices(capabilities = []) {
  const select = els.speechVoiceSelect;
  if (!select || !els.enableSpeech) return;
  select.innerHTML = '';

  const options = speechVoices.length > 0 ? speechVoices : ['default'];
  for (const voice of options) {
    const option = document.createElement('option');
    option.value = voice;
    option.textContent = voice;
    select.appendChild(option);
  }

  const savedVoice = localStorage.getItem(`ollama_speech_voice_${state.currentModel}`);
  const validValues = [...select.options].map((o) => o.value);
  if (savedVoice && validValues.includes(savedVoice)) {
    select.value = savedVoice;
  } else if (validValues.includes('default')) {
    select.value = 'default';
  } else if (select.options.length > 0) {
    select.selectedIndex = 0;
  }

  const savedEnabled = localStorage.getItem(`ollama_speech_enabled_${state.currentModel}`);
  const isSpeechOnlyModel = !capabilities.some((c) => String(c).toLowerCase() === 'completion');
  const enabled = savedEnabled === null ? isSpeechOnlyModel : savedEnabled === 'true';
  els.enableSpeech.checked = enabled;
  select.disabled = !enabled;
}

function populateThinkingLevels() {
  const select = els.thinkingSelect;
  select.innerHTML = '';
  if (thinkingSupportsFalse) {
    const offOption = document.createElement('option');
    offOption.value = '__off__';
    offOption.textContent = t('thinking.off');
    select.appendChild(offOption);
  }
  if (thinkingSupportsTrue) {
    const onOption = document.createElement('option');
    onOption.value = 'true';
    onOption.textContent = t('thinking.on');
    select.appendChild(onOption);
  }
  for (const level of thinkingLevels) {
    const option = document.createElement('option');
    option.value = level;
    option.textContent = level;
    select.appendChild(option);
  }
  // Gespeicherte Stufe wiederherstellen, falls für dieses Modell gültig;
  // sonst Ollama-Default (thinking.default), sonst erste Option
  const saved = localStorage.getItem(`ollama_thinking_level_${state.currentModel}`);
  const validValues = [...select.options].map((o) => o.value);
  if (validValues.includes(saved)) {
    select.value = saved;
  } else if (thinkingDefault && validValues.includes(thinkingDefault)) {
    select.value = thinkingDefault;
  } else if (select.options.length > 0) {
    select.selectedIndex = 0;
  }
  // Gespeicherten Checkbox-Zustand anwenden
  const enabled = localStorage.getItem(`ollama_thinking_enabled_${state.currentModel}`) === 'true';
  els.enableThinking.checked = enabled;
  els.thinkingSelect.disabled = !enabled;
}

function selectModel(name) {
  state.currentModel = name;
  if (name) {
    localStorage.setItem('ollama_model', name);
  } else {
    localStorage.removeItem('ollama_model');
  }
  els.currentModelLabel.textContent = name || t('header.noModelSelected');
  updateModelInfo();
}

els.modelSelect.addEventListener('change', () => selectModel(els.modelSelect.value));

// ---------- Chat ----------
function buildOptions() {
  const s = state.settings;
  const options = {};
  // Optionale Parameter: nur senden, wenn die Checkbox aktiviert ist
  if (s.temperature.enabled) options.temperature = s.temperature.value;
  if (s.topP.enabled) options.top_p = s.topP.value;
  if (s.topK.enabled) options.top_k = s.topK.value;
  if (s.minP?.enabled) options.min_p = s.minP.value;
  if (s.repeatPenalty?.enabled) options.repeat_penalty = s.repeatPenalty.value;
  if (s.repeatLastN?.enabled) options.repeat_last_n = s.repeatLastN.value;
  if (s.presencePenalty?.enabled) options.presence_penalty = s.presencePenalty.value;
  if (s.frequencyPenalty?.enabled) options.frequency_penalty = s.frequencyPenalty.value;
  if (s.seed?.enabled) options.seed = s.seed.value;
  if (s.numCtx.enabled) options.num_ctx = s.numCtx.value;
  if (s.numKeep.enabled) options.num_keep = s.numKeep.value;
  if (s.maxTokens.enabled) options.num_predict = s.maxTokens.value;
  if (s.draftNumPredict.enabled) options.draft_num_predict = s.draftNumPredict.value;
  if (s.stop?.enabled && Array.isArray(s.stop.value) && s.stop.value.length > 0) {
    options.stop = s.stop.value;
  }
  return options;
}

// Thinking-Stufe aus der Sidebar lesen (wird pro Anfrage gesendet).
// Liefert null (nicht senden), 'off' (ausschalten) oder den Stufen-String.
function getThinkingLevel() {
  if (els.thinkingRow.hidden) return null;
  if (!els.enableThinking.checked) return null;
  const value = els.thinkingSelect.value;
  if (!value) return null;
  if (value === '__off__') return 'off';
  return value;
}

function isSpeechModeEnabled() {
  return Boolean(els.speechRow && !els.speechRow.hidden && els.enableSpeech?.checked);
}

function getSelectedSpeechVoice() {
  return els.speechVoiceSelect?.value?.trim() || 'default';
}

function buildSystemPromptWithToolHints(basePrompt, activeTools) {
  const parts = [];
  if (basePrompt && basePrompt.trim()) {
    parts.push(basePrompt.trim());
  }
  const hints = activeTools
    .map((tool) => tool.systemHint?.trim())
    .filter(Boolean);
  if (hints.length > 0) {
    parts.push(hints.join('\n'));
  }
  const hasCodingTools = activeTools.some((tool) =>
    String(tool?.schema?.function?.name || '').startsWith('coding_'),
  );
  const workspaceRoot = getCodingWorkspaceRoot();
  if (hasCodingTools && workspaceRoot) {
    parts.push(
      `Active project directory (workspace): ${workspaceRoot}. All coding_* tools operate relative to this directory and are restricted to it.`,
    );
  }
  return parts.join('\n\n');
}

function requestToolConfirmation(toolDef, toolArgs, signal) {
  const dlg = els.toolConfirmDialog;
  const toolName = toolDef?.schema?.function?.name || toolDef?.id || 'tool';

  if (signal?.aborted) {
    const abortErr = new Error('Tool-Ausführung abgebrochen.');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }

  if (!dlg || typeof dlg.showModal !== 'function') {
    const ok = window.confirm(`${t('toolConfirm.title')}\n\n${toolName}\n${JSON.stringify(toolArgs, null, 2)}`);
    return Promise.resolve(ok);
  }

  return new Promise((resolve, reject) => {
    const isPy = toolDef?.runtime === 'python';
    if (els.toolConfirmName) els.toolConfirmName.textContent = toolName;
    if (els.toolConfirmRuntime) {
      els.toolConfirmRuntime.textContent = t(isPy ? 'tools.runtimeBadgePy' : 'tools.runtimeBadgeJs');
      els.toolConfirmRuntime.className = `tool-runtime-badge${isPy ? ' tool-runtime-badge-python' : ''}`;
    }

    const wsRoot = isPy ? getCodingWorkspaceRoot() : '';
    if (els.toolConfirmWorkspaceRow && els.toolConfirmWorkspaceValue) {
      if (wsRoot && toolName.startsWith('coding_')) {
        els.toolConfirmWorkspaceValue.textContent = wsRoot;
        els.toolConfirmWorkspaceRow.hidden = false;
      } else {
        els.toolConfirmWorkspaceRow.hidden = true;
      }
    }

    const cmdText = typeof toolArgs?.command === 'string' && toolArgs.command.trim() ? toolArgs.command : '';
    if (els.toolConfirmCommandWrap && els.toolConfirmCommand) {
      if (cmdText) {
        els.toolConfirmCommand.textContent = cmdText;
        els.toolConfirmCommandWrap.hidden = false;
      } else {
        els.toolConfirmCommandWrap.hidden = true;
      }
    }

    if (els.toolConfirmArgs) {
      try {
        els.toolConfirmArgs.textContent = JSON.stringify(toolArgs ?? {}, null, 2);
      } catch {
        els.toolConfirmArgs.textContent = String(toolArgs ?? '');
      }
    }

    let settled = false;

    const cleanup = () => {
      els.toolConfirmApproveBtn?.removeEventListener('click', onApprove);
      els.toolConfirmDenyBtn?.removeEventListener('click', onDeny);
      els.toolConfirmCloseBtn?.removeEventListener('click', onDeny);
      dlg.removeEventListener('cancel', onCancel);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (dlg.open) dlg.close();
    };

    const finish = (approved) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(approved);
    };

    const onApprove = () => finish(true);
    const onDeny = () => finish(false);
    const onCancel = (ev) => {
      ev.preventDefault();
      finish(false);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const abortErr = new Error('Tool-Ausführung abgebrochen.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };

    els.toolConfirmApproveBtn?.addEventListener('click', onApprove);
    els.toolConfirmDenyBtn?.addEventListener('click', onDeny);
    els.toolConfirmCloseBtn?.addEventListener('click', onDeny);
    dlg.addEventListener('cancel', onCancel);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    dlg.showModal();
    els.toolConfirmDenyBtn?.focus();
  });
}

function parseToolCallArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return rawArgs;
  }
  if (typeof rawArgs === 'string' && rawArgs.trim()) {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Fallback auf leeres Objekt
    }
  }
  return {};
}

async function sendSpeechMessage(text) {
  if (!text) {
    showToast(t('speech.emptyInput'), 'error');
    return;
  }

  const voice = getSelectedSpeechVoice();

  els.promptInput.value = '';
  autoResize();

  const userMsg = { role: 'user', content: text };
  state.messages.push(userMsg);
  saveChatHistory();
  renderMessages();

  setStreaming(true, t('speech.generating'));
  state.abortController = new AbortController();

  const startTime = performance.now();
  const assistantMsg = { role: 'assistant', content: '' };
  state.messages.push(assistantMsg);
  const assistantEl = createMessageEl(assistantMsg);
  const streamingIndicator = document.createElement('div');
  streamingIndicator.className = 'streaming-indicator';
  streamingIndicator.setAttribute('aria-hidden', 'true');
  streamingIndicator.innerHTML = '<span class="streaming-dot"></span><span class="streaming-dot"></span><span class="streaming-dot"></span>';
  assistantEl.appendChild(streamingIndicator);
  els.messages.appendChild(assistantEl);
  scrollToBottom();

  try {
    const { blob, mimeType, sizeBytes } = await state.client.generateSpeech({
      model: state.currentModel,
      input: text,
      voice,
      responseFormat: 'wav',
      signal: state.abortController.signal,
    });

    const dataUrl = await blobToDataUrl(blob);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const safeVoice = voice.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'default';
    const filename = `speech-${safeVoice}-${stamp}.wav`;

    assistantMsg.audio = {
      dataUrl,
      mimeType,
      voice,
      filename,
      sizeBytes,
    };
    getAudioPlaybackUrl(assistantMsg.audio, blob);

    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
    const metaParts = [`${elapsed}s`, 'Speech', voice];
    const sizeText = formatAudioSize(sizeBytes);
    if (sizeText) metaParts.push(sizeText);
    const meta = metaParts.join(' · ');
    assistantMsg.meta = meta;

    streamingIndicator.remove();
    const emptyBody = assistantEl.querySelector('.markdown-body');
    if (emptyBody && !assistantMsg.content) {
      emptyBody.remove();
    }
    assistantEl.appendChild(createSpeechCardEl(assistantMsg.audio, { autoplay: true }));
    const metaEl = document.createElement('span');
    metaEl.className = 'meta';
    metaEl.textContent = meta;
    assistantEl.appendChild(metaEl);
    saveChatHistory();
  } catch (err) {
    streamingIndicator.remove();
    if (err.name === 'AbortError') {
      assistantMsg.content = t('message.aborted');
      const body = assistantEl.querySelector('.markdown-body');
      if (body) body.innerHTML = renderMarkdown(assistantMsg.content);
      saveChatHistory();
    } else {
      const errEl = document.createElement('div');
      errEl.className = 'message error';
      errEl.textContent = t('message.errorPrefix', { error: err.message });
      els.messages.appendChild(errEl);
      if (state.messages[state.messages.length - 1] === assistantMsg) {
        state.messages.pop();
      }
      assistantEl.remove();
    }
  } finally {
    setStreaming(false);
    state.abortController = null;
    scrollToBottom(false);
  }
}

async function sendMessage() {
  const text = els.promptInput.value.trim();
  const attachments = state.pendingAttachments;
  if (state.streaming) return;
  if (!state.client) { showToast(t('toast.connectFirst'), 'error'); return; }
  if (!state.currentModel) { showToast(t('toast.selectModelFirst'), 'error'); return; }

  if (isSpeechModeEnabled()) {
    await sendSpeechMessage(text);
    return;
  }

  if (!text && attachments.length === 0) return;

  els.promptInput.value = '';
  autoResize();
  state.pendingAttachments = [];
  renderAttachments();

  // Text + Dateiinhalte zusammenfügen
  let content = text;
  if (attachments.length > 0) {
    const attachmentBlock = buildAttachmentPrompt(attachments);
    content = content ? `${content}\n\n${attachmentBlock}` : attachmentBlock;
  }

  // Bilder als Base64 für Vision-Modelle extrahieren
  const images = attachments
    .filter((a) => a.kind === 'image' && a.base64)
    .map((a) => a.base64);

  // Text-/PDF-Anhänge (sowie evtl. Lesefehler) separat für ausklappbare Darstellung merken
  const fileAttachments = attachments
    .filter((a) => a.kind !== 'image' || a.error)
    .map((a) => {
      const item = { name: a.name, kind: a.kind === 'pdf' ? 'pdf' : 'text' };
      if (typeof a.content === 'string') item.content = a.content;
      if (a.error) item.error = a.error;
      return item;
    });

  // Nutzer-Nachricht
  const userMsg = { role: 'user', content };
  if (images.length > 0) userMsg.images = images;
  if (fileAttachments.length > 0) {
    userMsg.displayText = text;
    userMsg.attachments = fileAttachments;
  }
  state.messages.push(userMsg);
  saveChatHistory();
  renderMessages();

  // Aktive Tools einsammeln (bei global deaktivierten Tools oder 0 aktiven Tools bleibt der Request unverändert)
  const activeTools = areToolsGloballyEnabled() ? getEnabledTools() : [];
  const toolSchemas = activeTools.length > 0 ? activeTools.map((tool) => tool.schema) : undefined;
  const toolByName = new Map(activeTools.map((tool) => [tool.schema.function.name, tool]));

  setStreaming(true);
  state.abortController = new AbortController();

  const apiMessages = [];
  const effectiveSystemPrompt = buildSystemPromptWithToolHints(state.settings.systemPrompt, activeTools);
  if (effectiveSystemPrompt) {
    apiMessages.push({ role: 'system', content: effectiveSystemPrompt });
  }
  for (const m of state.messages) {
    if (m.role === 'tool') {
      apiMessages.push({
        role: 'tool',
        tool_name: m.tool_name || '',
        content: m.content ?? '',
      });
      continue;
    }
    const entry = {
      role: m.role,
      content: m.content || (m.audio ? `[${t('speech.exportLabel', { voice: m.audio.voice || 'default' })}]` : ''),
    };
    if (m.images) entry.images = m.images;
    if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      entry.tool_calls = m.tool_calls;
    }
    apiMessages.push(entry);
  }

  // Thinking-Stufe: wird nur auf Root-Ebene des Requests gesendet.
  // Boolesche Modelle liefern 'true'/'false' (als String aus dem Dropdown),
  // Stufen-Modelle einen String wie 'high'.
  const thinking = getThinkingLevel();
  let thinkValue;
  if (thinking === null) {
    thinkValue = undefined;
  } else if (thinking === 'off' || thinking === 'false') {
    thinkValue = false;
  } else if (thinking === 'true') {
    thinkValue = true;
  } else {
    thinkValue = thinking;
  }

  const startTime = performance.now();
  let currentAssistantMsg = null;
  let currentAssistantEl = null;
  let currentStreamingIndicator = null;
  let renderRafId = null;

  const cancelPendingRender = () => {
    if (renderRafId !== null) {
      cancelAnimationFrame(renderRafId);
      renderRafId = null;
    }
  };

  try {
    const maxToolIterations = clampMaxToolIterations(state.settings.maxToolIterations);
    const maxLoops = toolSchemas ? maxToolIterations : 1;

    for (let iteration = 0; iteration < maxLoops; iteration++) {
      // Assistenten-Platzhalter für diese Iteration
      const assistantMsg = { role: 'assistant', content: '', thinking: '' };
      state.messages.push(assistantMsg);
      const assistantEl = createMessageEl(assistantMsg);
      const streamingIndicator = document.createElement('div');
      streamingIndicator.className = 'streaming-indicator';
      streamingIndicator.setAttribute('aria-hidden', 'true');
      streamingIndicator.innerHTML = '<span class="streaming-dot"></span><span class="streaming-dot"></span><span class="streaming-dot"></span>';
      assistantEl.appendChild(streamingIndicator);
      els.messages.appendChild(assistantEl);
      scrollToBottom();

      currentAssistantMsg = assistantMsg;
      currentAssistantEl = assistantEl;
      currentStreamingIndicator = streamingIndicator;

      let dirtyContent = false;
      let dirtyThinking = false;

      const flushStreamRender = () => {
        renderRafId = null;
        const shouldScroll = isNearBottom();
        if (dirtyThinking) {
          dirtyThinking = false;
          ensureThinkingBox(assistantEl);
          const box = assistantEl.querySelector('.thinking-box');
          if (box) {
            const shouldScrollThinking = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
            box.textContent = assistantMsg.thinking;
            if (shouldScrollThinking) {
              box.scrollTop = box.scrollHeight;
            }
          }
        }
        if (dirtyContent) {
          dirtyContent = false;
          const body = assistantEl.querySelector('.markdown-body');
          if (body) body.innerHTML = renderMarkdown(assistantMsg.content);
        }
        if (shouldScroll) scrollToBottom(true);
      };

      const scheduleStreamRender = () => {
        if (renderRafId === null) {
          renderRafId = requestAnimationFrame(flushStreamRender);
        }
      };

      const finalData = await state.client.chatStream({
        model: state.currentModel,
        messages: apiMessages,
        options: buildOptions(),
        keepAlive: resolveKeepAlive(),
        think: thinkValue, // wird nur auf Root-Ebene gesendet
        tools: toolSchemas,
        signal: state.abortController.signal,
        onToken: (chunk) => {
          assistantMsg.content += chunk;
          dirtyContent = true;
          scheduleStreamRender();
        },
        onThinking: (chunk) => {
          assistantMsg.thinking += chunk;
          dirtyThinking = true;
          scheduleStreamRender();
        },
      });

      if (renderRafId !== null) {
        cancelAnimationFrame(renderRafId);
        flushStreamRender();
      }

      const toolCalls = Array.isArray(finalData.tool_calls) ? finalData.tool_calls : [];

      if (toolCalls.length > 0) {
        assistantMsg.tool_calls = toolCalls;
        streamingIndicator.remove();

        // Leere Zwischen-Blase entfernen, wenn das Modell nur Tool-Calls gesendet hat
        if (!assistantMsg.content && !assistantMsg.thinking) {
          assistantEl.remove();
        }

        apiMessages.push({
          role: 'assistant',
          content: assistantMsg.content,
          tool_calls: toolCalls,
        });
        saveChatHistory();

        // Jeden angeforderten Tool-Call in der Web-Worker-Sandbox ausführen
        for (const call of toolCalls) {
          const toolName = call?.function?.name || 'unknown_tool';
          const toolArgs = parseToolCallArgs(call?.function?.arguments);
          const toolMsg = {
            role: 'tool',
            tool_name: toolName,
            content: '',
            toolArgs,
            toolStatus: 'running',
            toolDurationMs: null,
          };
          state.messages.push(toolMsg);
          const toolEl = createToolCallEl(toolMsg);
          els.messages.appendChild(toolEl);
          scrollToBottom();

          const toolDef = toolByName.get(toolName);
          const t0 = performance.now();

          if (!toolDef) {
            toolMsg.content = t('toolCall.notFound', { name: toolName });
            toolMsg.toolStatus = 'error';
            toolMsg.toolDurationMs = Math.round(performance.now() - t0);
          } else {
            try {
              let approved = true;
              if (toolDef.requireConfirmation) {
                approved = await requestToolConfirmation(
                  toolDef,
                  toolArgs,
                  state.abortController.signal,
                );
              }
              if (!approved) {
                toolMsg.content = t('toolCall.denied', { name: toolName });
                toolMsg.toolStatus = 'error';
                toolMsg.toolDurationMs = Math.round(performance.now() - t0);
              } else {
                const execStart = performance.now();
                const output = await executeTool(
                  toolDef,
                  toolArgs,
                  state.abortController.signal,
                );
                toolMsg.content = output;
                toolMsg.toolStatus = 'success';
                toolMsg.toolDurationMs = Math.round(performance.now() - execStart);
              }
            } catch (toolErr) {
              if (toolErr.name === 'AbortError') {
                toolMsg.content = t('message.aborted');
                toolMsg.toolStatus = 'error';
                toolMsg.toolDurationMs = Math.round(performance.now() - t0);
                updateToolCallEl(toolEl, toolMsg);
                throw toolErr;
              }
              toolMsg.content = t('message.errorPrefix', { error: toolErr.message || String(toolErr) });
              toolMsg.toolStatus = 'error';
              toolMsg.toolDurationMs = Math.round(performance.now() - t0);
            }
          }

          updateToolCallEl(toolEl, toolMsg);
          apiMessages.push({
            role: 'tool',
            tool_name: toolName,
            content: toolMsg.content,
          });
          saveChatHistory();
          scrollToBottom(false);
        }

        // Endlosschleifen-Schutz erreicht
        if (iteration === maxLoops - 1) {
          const warnEl = document.createElement('div');
          warnEl.className = 'message error';
          warnEl.textContent = t('toolCall.maxIterations', { max: maxToolIterations });
          els.messages.appendChild(warnEl);
        }
        continue;
      }

      // Finale Antwort ohne weitere Tool-Calls
      const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
      const metaParts = [`${elapsed}s`];
      if (finalData.eval_count && finalData.eval_duration) {
        const tps = (finalData.eval_count / (finalData.eval_duration / 1e9)).toFixed(1);
        metaParts.push(t('message.tokensPerSec', { tps }));
      }
      if (typeof finalData.prompt_eval_count === 'number') {
        metaParts.push(t('message.inputTokens', { count: finalData.prompt_eval_count.toLocaleString(getLocale()) }));
      }
      if (typeof finalData.eval_count === 'number') {
        metaParts.push(t('message.outputTokens', { count: finalData.eval_count.toLocaleString(getLocale()) }));
      }
      const meta = metaParts.join(' · ');
      assistantMsg.meta = meta;
      const metaEl = document.createElement('span');
      metaEl.className = 'meta';
      metaEl.textContent = meta;
      streamingIndicator.remove();
      assistantEl.appendChild(metaEl);
      saveChatHistory();
      break;
    }
  } catch (err) {
    cancelPendingRender();
    currentStreamingIndicator?.remove();
    if (err.name === 'AbortError') {
      if (currentAssistantMsg && currentAssistantEl && currentAssistantEl.isConnected) {
        currentAssistantMsg.content += currentAssistantMsg.content
          ? `\n\n${t('message.aborted')}`
          : t('message.aborted');
        const body = currentAssistantEl.querySelector('.markdown-body');
        if (body) body.innerHTML = renderMarkdown(currentAssistantMsg.content);
      }
      saveChatHistory();
    } else {
      const errEl = document.createElement('div');
      errEl.className = 'message error';
      errEl.textContent = t('message.errorPrefix', { error: err.message });
      els.messages.appendChild(errEl);
      if (currentAssistantMsg && state.messages[state.messages.length - 1] === currentAssistantMsg) {
        state.messages.pop(); // fehlgeschlagene Assistenten-Nachricht entfernen
      }
      currentAssistantEl?.remove();
    }
  } finally {
    setStreaming(false);
    state.abortController = null;
    scrollToBottom(false);
  }
}

function stopStreaming() {
  state.abortController?.abort();
}

function setStreaming(streaming, statusText = '') {
  state.streaming = streaming;
  els.sendBtn.hidden = streaming;
  els.stopBtn.hidden = !streaming;
  els.chatState.textContent = streaming ? (statusText || t('header.generating')) : '';
}

function newChat() {
  if (state.streaming) stopStreaming();
  revokeAllAudioUrls();
  state.messages = [];
  state.pendingAttachments = [];
  saveChatHistory();
  renderAttachments();
  renderMessages();
}

function exportChatAsMarkdown() {
  if (state.messages.length === 0) {
    showToast(t('export.noHistory'), 'info');
    return;
  }
  const lines = [`# Ollama Chat (${state.currentModel || t('export.unknownModel')})`, ''];
  for (const msg of state.messages) {
    if (msg.role === 'assistant' && !msg.content && !msg.thinking && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      continue;
    }
    if (msg.role === 'tool') {
      lines.push(
        `<details><summary>🛠️ Tool: ${msg.tool_name || 'tool'}</summary>`,
        '',
        '```json',
        formatToolDataForDisplay(msg.toolArgs ?? {}),
        '```',
        '',
        '```',
        msg.content || '',
        '```',
        '',
        '</details>',
        '',
      );
      continue;
    }
    const roleLabel = msg.role === 'user'
      ? t('export.roleUser')
      : msg.role === 'system'
        ? t('export.roleSystem')
        : t('export.roleAssistant');
    const heading = `## ${roleLabel}`;
    lines.push(heading, '');
    if (msg.thinking) {
      lines.push('<details><summary>Thinking</summary>', '', msg.thinking, '', '</details>', '');
    }
    if (msg.audio && typeof msg.audio === 'object') {
      lines.push(`🔊 *${t('speech.exportLabel', { voice: msg.audio.voice || 'default' })}*`, '');
    }
    if (msg.content) {
      lines.push(msg.content, '');
    }
    if (msg.meta) {
      lines.push(`*${msg.meta}*`, '');
    }
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ollama-chat-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(t('export.mdSuccess'), 'success');
}

async function exportChatAsPdf() {
  if (state.messages.length === 0) {
    showToast(t('export.noHistory'), 'info');
    return;
  }
  try {
    await exportChatToPdf(state.messages, state.currentModel);
  } catch (err) {
    showToast(t('export.pdfFailed', { error: err.message }), 'error');
  }
}

function saveChatAsJson() {
  if (state.messages.length === 0) {
    showToast(t('json.noHistory'), 'info');
    return;
  }
  const payload = {
    format: 'ollama-web-client-chat',
    version: 1,
    savedAt: new Date().toISOString(),
    model: state.currentModel || '',
    messages: state.messages,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ollama-chat-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(t('json.saved'), 'success');
}

async function loadChatFromJson(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const rawMessages = Array.isArray(parsed) ? parsed : parsed?.messages;
    if (!Array.isArray(rawMessages)) {
      throw new Error(t('json.invalidFormat'));
    }

    const validRoles = new Set(['user', 'assistant', 'system', 'tool']);
    const normalizedMessages = rawMessages
      .filter((m) => m && typeof m === 'object' && validRoles.has(m.role))
      .map((m) => {
        const msg = {
          role: m.role,
          content: typeof m.content === 'string' ? m.content : '',
        };
        if (Array.isArray(m.images) && m.images.length > 0) msg.images = m.images;
        if (typeof m.displayText === 'string') msg.displayText = m.displayText;
        if (Array.isArray(m.attachments) && m.attachments.length > 0) {
          msg.attachments = m.attachments
            .filter((a) => a && typeof a === 'object' && typeof a.name === 'string')
            .map((a) => {
              const att = { name: a.name, kind: a.kind === 'pdf' ? 'pdf' : 'text' };
              if (typeof a.content === 'string') att.content = a.content;
              if (typeof a.error === 'string' && a.error) att.error = a.error;
              return att;
            });
        }
        if (typeof m.thinking === 'string' && m.thinking) msg.thinking = m.thinking;
        if (m.audio && typeof m.audio === 'object') {
          const audio = {
            voice: typeof m.audio.voice === 'string' && m.audio.voice ? m.audio.voice : 'default',
            mimeType: typeof m.audio.mimeType === 'string' && m.audio.mimeType ? m.audio.mimeType : 'audio/wav',
          };
          if (typeof m.audio.filename === 'string' && m.audio.filename) audio.filename = m.audio.filename;
          if (typeof m.audio.sizeBytes === 'number') audio.sizeBytes = m.audio.sizeBytes;
          if (typeof m.audio.dataUrl === 'string' && m.audio.dataUrl.startsWith('data:')) {
            audio.dataUrl = m.audio.dataUrl;
          }
          msg.audio = audio;
        }
        if (typeof m.meta === 'string' && m.meta) msg.meta = m.meta;
        if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) msg.tool_calls = m.tool_calls;
        if (typeof m.tool_name === 'string' && m.tool_name) msg.tool_name = m.tool_name;
        if (m.toolArgs && typeof m.toolArgs === 'object') msg.toolArgs = m.toolArgs;
        if (typeof m.toolStatus === 'string') msg.toolStatus = m.toolStatus;
        if (typeof m.toolDurationMs === 'number') msg.toolDurationMs = m.toolDurationMs;
        return msg;
      });

    if (normalizedMessages.length === 0 && rawMessages.length > 0) {
      throw new Error(t('json.noValidMessages'));
    }

    if (state.streaming) stopStreaming();
    revokeAllAudioUrls();

    state.messages = normalizedMessages;
    state.pendingAttachments = [];
    saveChatHistory();
    renderAttachments();
    renderMessages();

    // Gespeichertes Modell wieder auswählen, falls auf dem Server verfügbar
    const savedModel = !Array.isArray(parsed) && typeof parsed?.model === 'string' ? parsed.model : '';
    let modelNote = '';
    if (savedModel) {
      if (state.models.some((m) => m.name === savedModel)) {
        els.modelSelect.value = savedModel;
        selectModel(savedModel);
      } else {
        modelNote = t('json.modelUnavailable', { model: savedModel });
      }
    }

    showToast(t('json.loaded', { count: normalizedMessages.length, note: modelNote }), 'success');
  } catch (err) {
    showToast(t('json.loadError', { error: err.message }), 'error');
  }
}

// ---------- Datei-Anhänge ----------
async function handleFiles(fileList) {
  for (const file of fileList) {
    const result = await readFile(file);
    state.pendingAttachments.push(result);
  }
  renderAttachments();
}

function renderAttachments() {
  const bar = els.attachmentsBar;
  bar.innerHTML = '';
  if (state.pendingAttachments.length === 0) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;

  state.pendingAttachments.forEach((att, index) => {
    const chip = document.createElement('span');
    chip.className = 'attachment-chip' + (att.error ? ' attachment-error' : '');
    const icon = att.kind === 'image' ? '🖼️' : att.kind === 'pdf' ? '📕' : '📄';
    chip.innerHTML = `<span class="chip-icon">${icon}</span><span class="chip-name">${escapeHtml(att.name)}</span>`;
    const remove = document.createElement('button');
    remove.className = 'chip-remove';
    remove.textContent = '✕';
    remove.title = t('composer.removeAttachment');
    remove.addEventListener('click', () => {
      state.pendingAttachments.splice(index, 1);
      renderAttachments();
    });
    chip.appendChild(remove);
    bar.appendChild(chip);
  });
}

// ---------- Einstellungen ----------
let settingsManagerController = null;

function applyActiveSettings() {
  const active = getActiveSettingsProfile();
  state.activeSettingsId = active?.id || '';
  state.settings = active || createDefaultSettingsValues();
}

function renderSettingsSelector() {
  const select = els.settingsSelect;
  if (!select) return;
  const profiles = loadSettingsProfiles().sort((a, b) =>
    (a.name || '').localeCompare(b.name || '', getLocale(), { sensitivity: 'base', numeric: true }),
  );
  const active = getActiveSettingsProfile();
  select.innerHTML = '';

  if (profiles.length === 0) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = t('sidebar.noSettingsOption');
    select.appendChild(emptyOpt);
    select.disabled = true;
    if (els.settingsPreview) {
      els.settingsPreview.textContent = '';
      els.settingsPreview.title = '';
    }
    return;
  }

  select.disabled = false;
  for (const profile of profiles) {
    const opt = document.createElement('option');
    opt.value = profile.id;
    opt.textContent = profile.name;
    if (active && profile.id === active.id) opt.selected = true;
    select.appendChild(opt);
  }

  if (els.settingsPreview) {
    if (active) {
      const summary = formatSettingsSummary(active);
      els.settingsPreview.textContent = summary;
      els.settingsPreview.title = summary;
    } else {
      els.settingsPreview.textContent = '';
      els.settingsPreview.title = '';
    }
  }
}

function resolveKeepAlive() {
  if (!state.settings.keepAlive) return 0;
  const raw = (state.settings.keepAliveDuration || '').trim();
  if (!raw) return '5m';
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  return raw;
}

function applyLanguageUi() {
  applyTranslations();
  renderConnectionStatus();
  renderPythonRunnerStatus();
  els.currentModelLabel.textContent = state.currentModel || t('header.noModelSelected');
  els.chatState.textContent = state.streaming ? t('header.generating') : '';
  updateSidebarToggleLabels(els.app.classList.contains('sidebar-collapsed'));
  renderServerSelector();
  renderSettingsSelector();

  // Modell-Dropdown, Modell-Details & Thinking-Optionen aktualisieren
  if (state.models.length > 0) {
    renderModels();
  } else {
    const firstOpt = els.modelSelect.options[0];
    if (firstOpt) firstOpt.textContent = t('sidebar.noModelOption');
  }
  if (lastModelDetails && lastModelDetails.name === state.currentModel) {
    renderModelDetails(lastModelDetails.info);
  }

  renderAttachments();
  if (!state.streaming) {
    renderMessages();
  }
  if (els.processesDialog.open) {
    refreshProcesses();
  }
  if (els.modelInfoDialog?.open && modelInfoDialogData) {
    renderModelInfoDialogContent(modelInfoDialogData.name, modelInfoDialogData.info);
  }
  updateToolsButtonLabel();
  toolManagerController?.refreshTranslations();
  serverManagerController?.refreshTranslations();
  settingsManagerController?.refreshTranslations();
}

// ---------- Textarea-Auto-Resize ----------
function autoResize() {
  els.promptInput.style.height = 'auto';
  els.promptInput.style.height = Math.min(els.promptInput.scrollHeight, 200) + 'px';
}

// ---------- Seitenleiste ein-/ausklappen ----------
function updateSidebarToggleLabels(collapsed) {
  els.toggleSidebarBtn.setAttribute('aria-expanded', String(!collapsed));
  const label = collapsed ? t('sidebar.expand') : t('sidebar.collapse');
  els.toggleSidebarBtn.title = label;
  els.toggleSidebarBtn.setAttribute('aria-label', label);
}

function setSidebarCollapsed(collapsed) {
  els.app.classList.toggle('sidebar-collapsed', collapsed);
  els.sidebar.inert = collapsed;
  updateSidebarToggleLabels(collapsed);
  localStorage.setItem('ollama_sidebar_collapsed', String(collapsed));
}

els.toggleSidebarBtn.addEventListener('click', () => {
  const isCollapsed = els.app.classList.contains('sidebar-collapsed');
  setSidebarCollapsed(!isCollapsed);
});

// ---------- Event-Listener ----------
els.connectBtn.addEventListener('click', connect);
els.serverSelect?.addEventListener('change', () => {
  const id = els.serverSelect.value;
  if (!id) return;
  setActiveServerId(id);
  renderServerSelector();
  connect();
});
els.serversBtn?.addEventListener('click', () => serverManagerController?.open());
els.refreshModelsBtn.addEventListener('click', loadModels);
els.newChatBtn.addEventListener('click', newChat);
els.saveChatBtn.addEventListener('click', saveChatAsJson);
els.loadChatBtn.addEventListener('click', () => els.loadChatInput.click());
els.loadChatInput.addEventListener('change', async () => {
  const file = els.loadChatInput.files?.[0];
  els.loadChatInput.value = '';
  if (file) await loadChatFromJson(file);
});
els.exportChatBtn.addEventListener('click', exportChatAsMarkdown);
els.exportPdfBtn.addEventListener('click', exportChatAsPdf);
els.settingsSelect?.addEventListener('change', () => {
  const id = els.settingsSelect.value;
  if (!id) return;
  setActiveSettingsId(id);
  applyActiveSettings();
  renderSettingsSelector();
});
els.settingsBtn?.addEventListener('click', () => settingsManagerController?.open());
els.language?.addEventListener('change', () => {
  const newLang = els.language.value;
  if (newLang !== getLanguage()) {
    setLanguage(newLang);
    applyLanguageUi();
  }
});

// Thinking-Checkbox schaltet das Stufen-Dropdown
els.enableThinking.addEventListener('change', () => {
  els.thinkingSelect.disabled = !els.enableThinking.checked;
  if (state.currentModel) {
    localStorage.setItem(`ollama_thinking_enabled_${state.currentModel}`, els.enableThinking.checked);
  }
});
els.thinkingSelect.addEventListener('change', () => {
  if (state.currentModel) {
    localStorage.setItem(`ollama_thinking_level_${state.currentModel}`, els.thinkingSelect.value);
  }
});

// Speech-Checkbox schaltet die Sprecher-Auswahl
els.enableSpeech?.addEventListener('change', () => {
  if (els.speechVoiceSelect) {
    els.speechVoiceSelect.disabled = !els.enableSpeech.checked;
  }
  if (state.currentModel) {
    localStorage.setItem(`ollama_speech_enabled_${state.currentModel}`, els.enableSpeech.checked);
  }
});
els.speechVoiceSelect?.addEventListener('change', () => {
  if (state.currentModel) {
    localStorage.setItem(`ollama_speech_voice_${state.currentModel}`, els.speechVoiceSelect.value);
  }
});

// ---------- Debug-Panel ----------
let debugEnabled = localStorage.getItem('ollama_debug') === 'true';

function formatDebugBody(value) {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function appendDebugEntry(kind, label, body) {
  const entry = document.createElement('div');
  entry.className = `debug-entry ${kind}`;
  const time = document.createElement('div');
  time.className = 'debug-time';
  time.textContent = new Date().toLocaleTimeString(getLocale());
  const labelEl = document.createElement('div');
  labelEl.className = 'debug-label';
  labelEl.textContent = label;
  const bodyEl = document.createElement('div');
  bodyEl.className = 'debug-body';
  bodyEl.textContent = formatDebugBody(body);
  entry.appendChild(time);
  entry.appendChild(labelEl);
  entry.appendChild(bodyEl);
  els.debugLog.appendChild(entry);
  els.debugLog.scrollTop = els.debugLog.scrollHeight;

  // Auch in die Browser-Konsole spiegeln
  console.debug(`[Ollama-Debug] ${label}`, body);
}

function setDebugLogging(enabled) {
  debugEnabled = enabled;
  localStorage.setItem('ollama_debug', enabled);
  els.debugEnabled.checked = enabled;
  debugHooks.onRequest = enabled ? (method, url, body) => appendDebugEntry('request', `→ ${method} ${url}`, body) : null;
  debugHooks.onResponse = enabled ? (method, url, status, body) => appendDebugEntry('response', `← ${method} ${url} [${status}]`, body) : null;
  debugHooks.onError = enabled ? (method, url, error) => appendDebugEntry('error', `✗ ${method} ${url}`, error?.message ?? String(error)) : null;
}

// Checkbox schaltet das Debug-Logging ein/aus
els.debugEnabled.addEventListener('change', () => setDebugLogging(els.debugEnabled.checked));

// Button öffnet nur das Debug-Fenster
function openDebug() {
  if (!els.debugDialog.open) {
    els.debugDialog.showModal();
  }
}

els.debugBtn.addEventListener('click', openDebug);
els.debugCloseBtn.addEventListener('click', () => els.debugDialog.close());
els.debugClearBtn.addEventListener('click', () => { els.debugLog.innerHTML = ''; });
setDebugLogging(debugEnabled);

// ---------- Laufende Prozesse (/api/ps, 5s-Polling) ----------
let processesPollTimer = null;
let processesFetchInFlight = false;

function formatProcessorSplit(size, sizeVram) {
  const hasSize = typeof size === 'number' && size > 0;
  const hasVram = typeof sizeVram === 'number' && sizeVram >= 0;
  if (hasSize && hasVram) {
    const gpuPct = Math.max(0, Math.min(100, Math.round((sizeVram / size) * 100)));
    if (gpuPct === 100) return `${formatBytes(sizeVram)} (100% GPU)`;
    if (gpuPct === 0) return `0 B (100% CPU)`;
    return `${formatBytes(sizeVram)} (${gpuPct}% GPU / ${100 - gpuPct}% CPU)`;
  }
  if (hasVram) return formatBytes(sizeVram);
  return '–';
}

function formatExpiresAt(expiresAt) {
  if (!expiresAt) return { text: '–', title: '' };
  const ts = Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return { text: String(expiresAt), title: String(expiresAt) };
  const date = new Date(ts);
  const diffMs = ts - Date.now();
  // Ollama liefert bei keep_alive=-1 typischerweise Jahr 0001 oder ein Datum sehr weit in der Zukunft
  if (date.getUTCFullYear() <= 1970 || diffMs > 10 * 365 * 24 * 3600 * 1000) {
    return { text: t('processes.unlimited'), title: t('processes.unlimitedTitle') };
  }
  const exactTitle = date.toLocaleString(getLocale());
  if (diffMs <= 0) return { text: t('processes.unloading'), title: exactTitle };
  const totalSec = Math.ceil(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const parts = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0) parts.push(`${minutes}m`);
  if (hours === 0) parts.push(`${seconds}s`);
  return { text: t('processes.expiresIn', { duration: parts.join(' ') }), title: exactTitle };
}

function renderProcessesTable(models) {
  const tbody = els.processesTbody;
  tbody.innerHTML = '';

  if (!models || models.length === 0) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="6" class="processes-empty">${escapeHtml(t('processes.empty'))}</td>`;
    tbody.appendChild(tr);
    return;
  }

  for (const m of models) {
    const tr = document.createElement('tr');
    const name = m.name || m.model || '–';
    const details = m.details ?? {};
    const paramParts = [details.parameter_size, details.quantization_level].filter(Boolean);
    const paramText = paramParts.length > 0 ? paramParts.join(' · ') : '–';
    const sizeText = typeof m.size === 'number' ? formatBytes(m.size) : '–';
    const vramText = formatProcessorSplit(m.size, m.size_vram);
    const ctxText = m.context_length ? Number(m.context_length).toLocaleString(getLocale()) : '–';
    const exp = formatExpiresAt(m.expires_at);

    tr.innerHTML = `
      <td><strong>${escapeHtml(name)}</strong></td>
      <td>${escapeHtml(paramText)}</td>
      <td>${escapeHtml(sizeText)}</td>
      <td>${escapeHtml(vramText)}</td>
      <td>${escapeHtml(ctxText)}</td>
      <td title="${escapeHtml(exp.title)}">${escapeHtml(exp.text)}</td>
    `;
    tbody.appendChild(tr);
  }
}

async function refreshProcesses() {
  if (processesFetchInFlight) return;
  if (!state.client) {
    els.processesTbody.innerHTML = `<tr><td colspan="6" class="processes-error">${escapeHtml(t('processes.notConnected'))}</td></tr>`;
    els.processesStatus.textContent = t('processes.notConnectedStatus');
    return;
  }

  processesFetchInFlight = true;
  try {
    const models = await state.client.listRunningModels();
    renderProcessesTable(models);
    const now = new Date().toLocaleTimeString(getLocale());
    els.processesStatus.textContent = t('processes.activeStatus', { count: models.length, time: now });
  } catch (err) {
    els.processesTbody.innerHTML = `<tr><td colspan="6" class="processes-error">${escapeHtml(t('processes.fetchError', { error: err.message }))}</td></tr>`;
    els.processesStatus.textContent = t('processes.fetchErrorStatus');
  } finally {
    processesFetchInFlight = false;
  }
}

function stopProcessesPolling() {
  if (processesPollTimer !== null) {
    clearInterval(processesPollTimer);
    processesPollTimer = null;
  }
}

function openProcessesDialog() {
  if (!els.processesDialog.open) {
    els.processesDialog.showModal();
  }
  stopProcessesPolling();
  refreshProcesses();
  processesPollTimer = setInterval(refreshProcesses, 5000);
}

els.processesBtn.addEventListener('click', openProcessesDialog);
els.processesRefreshBtn.addEventListener('click', refreshProcesses);
els.processesCloseBtn.addEventListener('click', () => els.processesDialog.close());
els.processesDialog.addEventListener('close', stopProcessesPolling);

// ---------- Modell-Informationen (/api/show) ----------
function createJsonKeySpan(key) {
  const keySpan = document.createElement('span');
  keySpan.className = 'json-key';
  keySpan.textContent = `"${key}"`;
  const colon = document.createElement('span');
  colon.className = 'json-punct';
  colon.textContent = ': ';
  const frag = document.createDocumentFragment();
  frag.appendChild(keySpan);
  frag.appendChild(colon);
  return frag;
}

function createJsonTreeNode(key, value, depth = 0) {
  const isRoot = key === null;

  // Null / Primitive
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && (value.length > 140 || value.includes('\n'))) {
      const details = document.createElement('details');
      details.className = 'json-node json-node-string';

      const summary = document.createElement('summary');
      summary.className = 'json-summary';
      if (!isRoot) summary.appendChild(createJsonKeySpan(key));

      const firstLine = value.replace(/\r\n/g, '\n').split('\n').find((line) => line.trim()) || '';
      const previewText = firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
      const preview = document.createElement('span');
      preview.className = 'json-string json-string-preview';
      preview.textContent = `"${previewText}"`;
      summary.appendChild(preview);

      const meta = document.createElement('span');
      meta.className = 'json-meta';
      meta.textContent = ` (${t('modelInfo.charsCount', { count: value.length.toLocaleString(getLocale()) })})`;
      summary.appendChild(meta);

      const pre = document.createElement('pre');
      pre.className = 'json-long-string';
      pre.textContent = value;

      details.appendChild(summary);
      details.appendChild(pre);
      return details;
    }

    const row = document.createElement('div');
    row.className = 'json-leaf';
    if (!isRoot) row.appendChild(createJsonKeySpan(key));

    const valSpan = document.createElement('span');
    if (value === null) {
      valSpan.className = 'json-null';
      valSpan.textContent = 'null';
    } else if (typeof value === 'string') {
      valSpan.className = 'json-string';
      valSpan.textContent = JSON.stringify(value);
    } else if (typeof value === 'number') {
      valSpan.className = 'json-number';
      valSpan.textContent = String(value);
    } else if (typeof value === 'boolean') {
      valSpan.className = 'json-boolean';
      valSpan.textContent = String(value);
    } else {
      valSpan.className = 'json-null';
      valSpan.textContent = String(value);
    }
    row.appendChild(valSpan);
    return row;
  }

  const isArray = Array.isArray(value);
  const entries = isArray
    ? value.map((item, idx) => [String(idx), item])
    : Object.entries(value);

  if (entries.length === 0) {
    const row = document.createElement('div');
    row.className = 'json-leaf';
    if (!isRoot) row.appendChild(createJsonKeySpan(key));
    const emptySpan = document.createElement('span');
    emptySpan.className = 'json-punct';
    emptySpan.textContent = isArray ? '[]' : '{}';
    row.appendChild(emptySpan);
    return row;
  }

  const details = document.createElement('details');
  details.className = depth === 0 ? 'json-node json-node-root' : 'json-node';
  if (depth === 0) details.open = true;

  const summary = document.createElement('summary');
  summary.className = 'json-summary';
  if (!isRoot) summary.appendChild(createJsonKeySpan(key));

  const openBrace = document.createElement('span');
  openBrace.className = 'json-punct';
  openBrace.textContent = isArray ? '[' : '{';
  summary.appendChild(openBrace);

  const meta = document.createElement('span');
  meta.className = 'json-meta';
  meta.textContent = ` ${t(isArray ? 'modelInfo.itemsCount' : 'modelInfo.keysCount', {
    count: entries.length.toLocaleString(getLocale()),
  })} `;
  summary.appendChild(meta);

  const closeBrace = document.createElement('span');
  closeBrace.className = 'json-punct';
  closeBrace.textContent = isArray ? ']' : '}';
  summary.appendChild(closeBrace);

  const children = document.createElement('div');
  children.className = 'json-children';
  for (const [childKey, childVal] of entries) {
    children.appendChild(createJsonTreeNode(childKey, childVal, depth + 1));
  }

  details.appendChild(summary);
  details.appendChild(children);
  return details;
}

function setModelInfoDialogState({ statusText = '', isError = false, showContent = false }) {
  if (els.modelInfoStatus) {
    els.modelInfoStatus.textContent = statusText;
    els.modelInfoStatus.classList.toggle('model-info-status-error', isError);
    els.modelInfoStatus.hidden = !statusText;
  }
  if (els.modelInfoJsonSection) els.modelInfoJsonSection.hidden = !showContent;
}

function renderModelInfoDialogContent(modelName, info) {
  modelInfoDialogData = { name: modelName, info };
  if (els.modelInfoDialogModel) {
    els.modelInfoDialogModel.textContent = modelName || '';
    els.modelInfoDialogModel.hidden = !modelName;
  }

  if (els.modelInfoJsonTree) {
    els.modelInfoJsonTree.innerHTML = '';
    els.modelInfoJsonTree.appendChild(createJsonTreeNode(null, info, 0));
  }

  setModelInfoDialogState({ showContent: true });
}

async function loadModelInfoDialogData({ forceRefresh = false } = {}) {
  const modelName = state.currentModel;
  if (els.modelInfoDialogModel) {
    els.modelInfoDialogModel.textContent = modelName || '';
    els.modelInfoDialogModel.hidden = !modelName;
  }

  if (!modelName) {
    modelInfoDialogData = null;
    setModelInfoDialogState({ statusText: t('modelInfo.noModel') });
    return;
  }

  if (!forceRefresh && lastModelDetails && lastModelDetails.name === modelName && lastModelDetails.info) {
    renderModelInfoDialogContent(modelName, lastModelDetails.info);
    return;
  }

  if (!state.client) {
    modelInfoDialogData = null;
    setModelInfoDialogState({ statusText: t('modelInfo.notConnected'), isError: true });
    return;
  }

  const reqId = ++modelInfoRequestId;
  setModelInfoDialogState({ statusText: t('modelInfo.loading') });
  if (els.modelInfoRefreshBtn) els.modelInfoRefreshBtn.disabled = true;

  try {
    const info = await state.client.showModel(modelName);
    if (reqId !== modelInfoRequestId || !els.modelInfoDialog?.open || state.currentModel !== modelName) {
      return;
    }
    lastModelDetails = { name: modelName, info };
    renderModelDetails(info);
    renderModelInfoDialogContent(modelName, info);
  } catch (err) {
    if (reqId !== modelInfoRequestId || !els.modelInfoDialog?.open) return;
    modelInfoDialogData = null;
    setModelInfoDialogState({
      statusText: t('modelInfo.fetchError', { error: err?.message || String(err) }),
      isError: true,
    });
  } finally {
    if (reqId === modelInfoRequestId && els.modelInfoRefreshBtn) {
      els.modelInfoRefreshBtn.disabled = false;
    }
  }
}

function openModelInfoDialog() {
  if (!state.currentModel) {
    showToast(t('modelInfo.noModel'), 'info');
    return;
  }
  if (!els.modelInfoDialog) return;
  if (!els.modelInfoDialog.open) {
    els.modelInfoDialog.showModal();
  }
  loadModelInfoDialogData({ forceRefresh: false });
}

els.modelInfoBtn?.addEventListener('click', openModelInfoDialog);
els.modelInfoCloseBtn?.addEventListener('click', () => els.modelInfoDialog?.close());
els.modelInfoRefreshBtn?.addEventListener('click', () => loadModelInfoDialogData({ forceRefresh: true }));
els.modelInfoExpandAllBtn?.addEventListener('click', () => {
  els.modelInfoJsonTree?.querySelectorAll('details').forEach((d) => { d.open = true; });
});
els.modelInfoCollapseAllBtn?.addEventListener('click', () => {
  els.modelInfoJsonTree?.querySelectorAll('details').forEach((d) => {
    d.open = d.classList.contains('json-node-root');
  });
});
els.modelInfoCopyBtn?.addEventListener('click', async () => {
  if (!modelInfoDialogData?.info) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(modelInfoDialogData.info, null, 2));
    showToast(t('modelInfo.copiedToast'), 'success');
  } catch {
    showToast(t('code.copyFailed'), 'error');
  }
});

els.sendBtn.addEventListener('click', sendMessage);
els.stopBtn.addEventListener('click', stopStreaming);

els.promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});
els.promptInput.addEventListener('input', autoResize);

// Datei-Anhänge
els.attachBtn.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => {
  handleFiles(els.fileInput.files);
  els.fileInput.value = ''; // gleiche Datei erneut auswählbar
});

// Screenshot-Funktionalität: nutzt die native Browser-Capture-Auswahl
// (getDisplayMedia). Der User wählt den Bereich über die Browser-UI;
// das erste Frame wird als PNG-Anhang übernommen.
let screenshotBusy = false;

async function captureScreenshot() {
  if (screenshotBusy) return;
  screenshotBusy = true;
  els.screenshotBtn.disabled = true;

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });

    const track = stream.getVideoTracks()[0];
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();

    // Auf geladene Metadaten warten
    if (video.readyState < 2) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(t('toast.videoTimeout'))), 5000);
        video.onloadeddata = () => { clearTimeout(timer); resolve(); };
        video.onerror = () => { clearTimeout(timer); reject(new Error(t('toast.videoFailed'))); };
      });
    }

    // Kurze Verzögerung, damit das erste Frame gerendert ist
    await new Promise((r) => setTimeout(r, 150));

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Bildschirmfreigabe sofort beenden, bevor der Zuschneide-Dialog öffnet
    track.stop();
    stream = null;

    const blob = await openCropDialog(canvas);
    if (blob) {
      const file = new File([blob], `screenshot-${Date.now()}.png`, { type: 'image/png' });
      await handleFiles([file]);
      showToast(t('toast.screenshotAttached'), 'success');
    }
  } catch (err) {
    // Nutzer hat abgebrochen (NotAllowedError) -> still ignorieren
    if (err.name !== 'NotAllowedError') {
      console.error('Screenshot fehlgeschlagen:', err);
      showToast(t('toast.screenshotFailed', { error: err.message }), 'error');
    }
    if (stream) stream.getTracks().forEach((t) => t.stop());
  } finally {
    screenshotBusy = false;
    els.screenshotBtn.disabled = false;
  }
}

els.screenshotBtn.addEventListener('click', captureScreenshot);

// Bilder direkt aus der Zwischenablage einfügen (Strg+V, z. B. nach Win+Shift+S)
document.addEventListener('paste', async (e) => {
  if (document.querySelector('dialog[open]')) return;
  const items = e.clipboardData?.items;
  if (!items) return;

  const imageFiles = [];
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (!file) continue;
      const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
      const namedFile = (!file.name || file.name === 'image.png')
        ? new File([file], `clipboard-${Date.now()}.${ext}`, { type: file.type })
        : file;
      imageFiles.push(namedFile);
    }
  }

  if (imageFiles.length > 0) {
    e.preventDefault();
    await handleFiles(imageFiles);
    showToast(
      imageFiles.length === 1
        ? t('toast.clipboardSingle')
        : t('toast.clipboardMulti', { count: imageFiles.length }),
      'success',
    );
  }
});

// Sprachname -> Dateiendung für den Code-Download
const LANG_EXTENSIONS = {
  javascript: 'js',
  typescript: 'ts',
  python: 'py',
  ruby: 'rb',
  rust: 'rs',
  kotlin: 'kt',
  csharp: 'cs',
  'c#': 'cs',
  'c++': 'cpp',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  powershell: 'ps1',
  markdown: 'md',
  yaml: 'yml',
  plaintext: 'txt',
  text: 'txt',
  code: 'txt',
};

function getFileExtension(lang) {
  const normalized = (lang || '').trim().toLowerCase();
  if (!normalized) return 'txt';
  if (LANG_EXTENSIONS[normalized]) return LANG_EXTENSIONS[normalized];
  const cleaned = normalized.replace(/[^a-z0-9]/g, '');
  return cleaned || 'txt';
}

const COPY_CHECK_ICON = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

// Codeblock-Aktionen: Kopieren & Speichern (Event-Delegation)
els.messages.addEventListener('click', (e) => {
  const btn = e.target.closest('.code-btn');
  if (!btn) return;
  const codeBlock = btn.closest('.code-block');
  const code = codeBlock?.querySelector('code')?.textContent ?? '';
  const lang = codeBlock?.dataset.language || 'txt';

  if (btn.dataset.action === 'copy') {
    navigator.clipboard.writeText(code).then(() => {
      if (!btn.dataset.originalIcon) {
        btn.dataset.originalIcon = btn.innerHTML;
      }
      clearTimeout(Number(btn.dataset.copyTimer));
      btn.innerHTML = COPY_CHECK_ICON;
      btn.classList.add('copied');
      btn.title = t('code.copiedTitle');
      const timerId = setTimeout(() => {
        if (btn.dataset.originalIcon) {
          btn.innerHTML = btn.dataset.originalIcon;
        }
        btn.classList.remove('copied');
        btn.title = t('code.copyTitle');
      }, 1500);
      btn.dataset.copyTimer = String(timerId);
    }).catch(() => showToast(t('code.copyFailed'), 'error'));
  } else if (btn.dataset.action === 'download') {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `code-${Date.now()}.${getFileExtension(lang)}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
});

// Drag & Drop auf den Chat-Bereich
const dropZone = document.querySelector('.main');
let dragCounter = 0;
dropZone.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter++;
  dropZone.classList.add('drag-over');
});
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
});
dropZone.addEventListener('dragleave', () => {
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) dropZone.classList.remove('drag-over');
});
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dragCounter = 0;
  dropZone.classList.remove('drag-over');
  if (e.dataTransfer.files.length > 0) handleFiles(e.dataTransfer.files);
});

// ---------- Tool-Manager ----------
let toolManagerController = null;

function updateToolsButtonLabel() {
  const globallyEnabled = areToolsGloballyEnabled();
  if (els.toolsEnabled) {
    els.toolsEnabled.checked = globallyEnabled;
  }
  if (!els.toolsBtn) return;

  if (!globallyEnabled) {
    const label = t('sidebar.toolsManageOffTitle');
    els.toolsBtn.setAttribute('data-tooltip', label);
    els.toolsBtn.setAttribute('aria-label', label);
    els.toolsBtn.classList.add('is-muted');
    if (els.toolsCountBadge) {
      els.toolsCountBadge.hidden = true;
      els.toolsCountBadge.textContent = '';
    }
    return;
  }

  els.toolsBtn.classList.remove('is-muted');
  const count = getEnabledTools().length;
  const label = count > 0
    ? t('sidebar.toolsManageCountTitle', { count })
    : t('sidebar.toolsManageTitle');
  els.toolsBtn.setAttribute('data-tooltip', label);
  els.toolsBtn.setAttribute('aria-label', label);
  if (els.toolsCountBadge) {
    els.toolsCountBadge.hidden = count === 0;
    els.toolsCountBadge.textContent = count > 0 ? String(count) : '';
  }
}

// ---------- Start ----------
if (els.language) {
  els.language.value = getLanguage();
}
if (els.appVersionValue) {
  els.appVersionValue.textContent = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
}
applyTranslations();
serverManagerController = initServerManagerUi({
  defaultUrl: DEFAULT_OLLAMA_URL,
  showToast,
  getProxyAuth: () => state.proxyAuth,
  onProxyAuthRequired: promptForProxyAuth,
  onServersChanged: (_activeServer, { reconnect = false } = {}) => {
    renderServerSelector();
    if (reconnect) {
      connect();
    }
  },
});
settingsManagerController = initSettingsManagerUi({
  showToast,
  onSettingsChanged: () => {
    applyActiveSettings();
    renderSettingsSelector();
  },
});
toolManagerController = initToolManagerUi({
  showToast,
  onToolsChanged: updateToolsButtonLabel,
});
els.toolsEnabled?.addEventListener('change', () => {
  setToolsGloballyEnabled(els.toolsEnabled.checked);
  updateToolsButtonLabel();
});
els.toolsBtn?.addEventListener('click', () => toolManagerController.open());
updateToolsButtonLabel();

function syncCodingWorkspaceUi() {
  const current = getCodingWorkspaceRoot();
  if (els.codingWorkspaceInput && els.codingWorkspaceInput.value !== current) {
    els.codingWorkspaceInput.value = current;
  }
  if (els.codingWorkspaceClearBtn) {
    els.codingWorkspaceClearBtn.hidden = !current;
  }
}

els.codingWorkspaceInput?.addEventListener('input', () => {
  const value = els.codingWorkspaceInput.value.trim();
  setCodingWorkspaceRoot(value);
  if (els.codingWorkspaceClearBtn) {
    els.codingWorkspaceClearBtn.hidden = !value;
  }
});

els.codingWorkspaceInput?.addEventListener('change', () => {
  const value = els.codingWorkspaceInput.value.trim();
  setCodingWorkspaceRoot(value);
  syncCodingWorkspaceUi();
});

els.codingWorkspaceBrowseBtn?.addEventListener('click', async () => {
  if (!els.codingWorkspaceBrowseBtn) return;
  els.codingWorkspaceBrowseBtn.disabled = true;
  try {
    const result = await pickLocalFolder({
      initialPath: getCodingWorkspaceRoot(),
      title: t('sidebar.codingWorkspaceDialogTitle'),
    });
    if (!result.cancelled && result.path) {
      setCodingWorkspaceRoot(result.path);
      syncCodingWorkspaceUi();
    }
  } catch (err) {
    showToast(err?.message || String(err), 'error');
  } finally {
    els.codingWorkspaceBrowseBtn.disabled = false;
  }
});

els.codingWorkspaceClearBtn?.addEventListener('click', () => {
  setCodingWorkspaceRoot('');
  syncCodingWorkspaceUi();
  els.codingWorkspaceInput?.focus();
});

// ---------- PythonRunner Status-Chip & Hinweis-Dialog ----------
let pythonRunnerState = {
  status: 'checking', // 'checking' | 'online' | 'no-python' | 'offline'
  reachable: false,
  pythonAvailable: null,
  pythonVersion: '',
  pythonCommand: '',
  runner: '',
  endpoint: '',
  error: '',
  legacy: false,
};
let pythonRunnerCheckInFlight = false;

function renderPythonRunnerStatus() {
  const s = pythonRunnerState;
  const visualClass = s.status === 'online'
    ? 'is-online'
    : s.status === 'checking'
      ? 'is-checking'
      : 'is-offline';

  if (els.pythonRunnerChip) {
    els.pythonRunnerChip.classList.remove('is-online', 'is-offline', 'is-checking');
    els.pythonRunnerChip.classList.add(visualClass);

    let tooltip = t('pythonRunner.chipTooltipOffline');
    if (s.status === 'checking') {
      tooltip = t('pythonRunner.chipTooltipChecking');
    } else if (s.status === 'online') {
      tooltip = s.pythonVersion
        ? t('pythonRunner.chipTooltipOnline', { version: s.pythonVersion })
        : t('pythonRunner.chipTooltipOnlineSimple');
    } else if (s.status === 'no-python') {
      tooltip = t('pythonRunner.chipTooltipNoPython');
    }
    els.pythonRunnerChip.title = tooltip;
    els.pythonRunnerChip.setAttribute('aria-label', tooltip);
  }

  if (els.pythonRunnerStatusCard) {
    els.pythonRunnerStatusCard.classList.remove('is-online', 'is-offline', 'is-checking');
    els.pythonRunnerStatusCard.classList.add(visualClass);
  }

  if (els.pythonRunnerStatusTitle && els.pythonRunnerStatusDetail && els.pythonRunnerStatusEndpoint) {
    if (s.status === 'checking') {
      els.pythonRunnerStatusTitle.textContent = t('pythonRunner.statusChecking');
      els.pythonRunnerStatusDetail.textContent = t('pythonRunner.statusCheckingDetail');
      els.pythonRunnerStatusEndpoint.hidden = true;
      els.pythonRunnerStatusEndpoint.textContent = '';
    } else if (s.status === 'online') {
      if (s.legacy) {
        els.pythonRunnerStatusTitle.textContent = t('pythonRunner.statusOnlineLegacy');
        els.pythonRunnerStatusDetail.textContent = t('pythonRunner.statusOnlineLegacyDetail');
      } else {
        els.pythonRunnerStatusTitle.textContent = s.pythonVersion
          ? t('pythonRunner.statusOnlineWithVersion', { version: s.pythonVersion })
          : t('pythonRunner.statusOnline');
        els.pythonRunnerStatusDetail.textContent = t('pythonRunner.statusOnlineDetail');
      }
      if (s.endpoint) {
        els.pythonRunnerStatusEndpoint.textContent = t('pythonRunner.statusEndpointLabel', { endpoint: s.endpoint });
        els.pythonRunnerStatusEndpoint.hidden = false;
      } else {
        els.pythonRunnerStatusEndpoint.hidden = true;
      }
    } else if (s.status === 'no-python') {
      els.pythonRunnerStatusTitle.textContent = t('pythonRunner.statusNoPython');
      els.pythonRunnerStatusDetail.textContent = t('pythonRunner.statusNoPythonDetail');
      const parts = [];
      if (s.endpoint) parts.push(t('pythonRunner.statusEndpointLabel', { endpoint: s.endpoint }));
      if (s.error) parts.push(t('pythonRunner.statusErrorLabel', { error: s.error }));
      els.pythonRunnerStatusEndpoint.textContent = parts.join(' · ');
      els.pythonRunnerStatusEndpoint.hidden = parts.length === 0;
    } else {
      els.pythonRunnerStatusTitle.textContent = t('pythonRunner.statusOffline');
      els.pythonRunnerStatusDetail.textContent = t('pythonRunner.statusOfflineDetail');
      if (s.error) {
        els.pythonRunnerStatusEndpoint.textContent = t('pythonRunner.statusErrorLabel', { error: s.error });
        els.pythonRunnerStatusEndpoint.hidden = false;
      } else {
        els.pythonRunnerStatusEndpoint.hidden = true;
      }
    }
  }

  if (els.pythonRunnerRecheckBtn) {
    els.pythonRunnerRecheckBtn.disabled = pythonRunnerCheckInFlight;
  }
}

function syncPythonRunnerUrlInput() {
  const custom = getCustomPythonRunnerUrl();
  if (els.pythonRunnerUrlInput) {
    els.pythonRunnerUrlInput.value = custom;
  }
  if (els.pythonRunnerUrlResetBtn) {
    els.pythonRunnerUrlResetBtn.hidden = !custom;
  }
}

async function refreshPythonRunnerStatus() {
  if (pythonRunnerCheckInFlight) return;
  pythonRunnerCheckInFlight = true;
  pythonRunnerState = {
    ...pythonRunnerState,
    status: 'checking',
    error: '',
  };
  renderPythonRunnerStatus();

  try {
    const result = await checkPythonRunnerStatus({ timeoutMs: 4000 });
    pythonRunnerState = result;
  } catch (err) {
    pythonRunnerState = {
      status: 'offline',
      reachable: false,
      pythonAvailable: false,
      pythonVersion: '',
      pythonCommand: '',
      runner: '',
      endpoint: '',
      error: err?.message || String(err),
      legacy: false,
    };
  } finally {
    pythonRunnerCheckInFlight = false;
    renderPythonRunnerStatus();
  }
}

function openPythonRunnerDialog() {
  syncPythonRunnerUrlInput();
  renderPythonRunnerStatus();
  if (els.pythonRunnerDialog && !els.pythonRunnerDialog.open) {
    els.pythonRunnerDialog.showModal();
  }
}

els.pythonRunnerChip?.addEventListener('click', openPythonRunnerDialog);
els.pythonRunnerCloseBtn?.addEventListener('click', () => els.pythonRunnerDialog?.close());
els.pythonRunnerRecheckBtn?.addEventListener('click', () => {
  refreshPythonRunnerStatus();
});
els.pythonRunnerUrlForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const saved = setCustomPythonRunnerUrl(els.pythonRunnerUrlInput?.value || '');
  syncPythonRunnerUrlInput();
  showToast(saved ? t('pythonRunner.toastUrlSaved') : t('pythonRunner.toastUrlReset'), 'success');
  refreshPythonRunnerStatus();
});
els.pythonRunnerUrlResetBtn?.addEventListener('click', () => {
  setCustomPythonRunnerUrl('');
  syncPythonRunnerUrlInput();
  showToast(t('pythonRunner.toastUrlReset'), 'success');
  refreshPythonRunnerStatus();
});

syncCodingWorkspaceUi();
setSidebarCollapsed(lsBool('ollama_sidebar_collapsed'));
renderServerSelector();
renderSettingsSelector();
els.currentModelLabel.textContent = state.currentModel || t('header.noModelSelected');
renderConnectionStatus();
renderPythonRunnerStatus();
renderMessages();
connect();
refreshPythonRunnerStatus();

// PWA Service Worker registrieren (ermöglicht Installation als eigenständige Web-App)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // z. B. bei selbstsigniertem Zertifikat ohne Ausnahme still ignorieren
    });
  });
}

// Lokale Server-Sitzung offen halten, damit server.mjs sich automatisch beendet,
// sobald das letzte App-Fenster geschlossen wird (mit Grace-Period für Reloads).
if (typeof EventSource !== 'undefined') {
  fetch('/__health', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return;
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('text/plain')) return;
      const body = (await res.text()).trim();
      if (body !== 'ok') return;
      if (res.headers.get('x-auto-shutdown') === '0') return;

      const session = new EventSource('/__session');
      const closeSession = () => {
        try {
          session.close();
        } catch {
          // ignorieren
        }
      };
      window.addEventListener('pagehide', closeSession);
      window.addEventListener('beforeunload', closeSession);
    })
    .catch(() => {
      // Im Dev-Server oder hinter Nginx nicht relevant
    });
}