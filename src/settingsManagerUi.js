// Benutzeroberfläche für den Einstellungs-Manager (Profile, Editor, JSON-Import/-Export)

import {
  NUM_CTX_OPTIONS,
  clampMaxToolIterations,
  createDefaultSettingsValues,
  loadSettingsProfiles,
  getActiveSettingsId,
  setActiveSettingsId,
  upsertSettingsProfile,
  deleteSettingsProfile,
  generateSettingsId,
  validateSettingsProfile,
  serializeSettingsProfileForExport,
  serializeAllSettingsProfilesForExport,
  parseImportedSettingsJson,
  importSettingsProfiles,
} from './settingsStorage.js';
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

function safeFloat(value, fallback) {
  const num = parseFloat(value);
  return Number.isFinite(num) ? num : fallback;
}

function safeInt(value, fallback) {
  const num = parseInt(value, 10);
  return Number.isFinite(num) ? num : fallback;
}

export function formatCtx(n) {
  return n >= 1048576 ? `${n / 1048576}M` : n >= 1024 ? `${n / 1024}K` : `${n}`;
}

/** Erzeugt eine kompakte Übersicht der aktiven Parameter eines Einstellungs-Profils. */
export function formatSettingsSummary(profile) {
  if (!profile) return '';
  const parts = [];
  if (profile.temperature?.enabled) parts.push(`temperature\u00a0${profile.temperature.value}`);
  if (profile.topP?.enabled) parts.push(`top_p\u00a0${profile.topP.value}`);
  if (profile.topK?.enabled) parts.push(`top_k\u00a0${profile.topK.value}`);
  if (profile.minP?.enabled) parts.push(`min_p\u00a0${profile.minP.value}`);
  if (profile.repeatPenalty?.enabled) parts.push(`repeat_penalty\u00a0${profile.repeatPenalty.value}`);
  if (profile.repeatLastN?.enabled) parts.push(`repeat_last_n\u00a0${profile.repeatLastN.value}`);
  if (profile.presencePenalty?.enabled) parts.push(`presence_penalty\u00a0${profile.presencePenalty.value}`);
  if (profile.frequencyPenalty?.enabled) parts.push(`frequency_penalty\u00a0${profile.frequencyPenalty.value}`);
  if (profile.seed?.enabled) parts.push(`seed\u00a0${profile.seed.value}`);
  if (profile.numCtx?.enabled) parts.push(`num_ctx\u00a0${formatCtx(profile.numCtx.value)}`);
  if (profile.numKeep?.enabled) parts.push(`num_keep\u00a0${profile.numKeep.value}`);
  if (profile.maxTokens?.enabled) parts.push(`num_predict\u00a0${profile.maxTokens.value}`);
  if (profile.draftNumPredict?.enabled) parts.push(`draft_num_predict\u00a0${profile.draftNumPredict.value}`);
  if (profile.stop?.enabled && Array.isArray(profile.stop.value) && profile.stop.value.length > 0) {
    parts.push(`stop\u00a0(${profile.stop.value.length})`);
  }
  if (profile.systemPrompt && profile.systemPrompt.trim()) {
    parts.push(t('settingsManager.summarySystemPrompt'));
  }
  if (!profile.keepAlive) {
    parts.push('keep_alive\u00a00');
  } else if (profile.keepAliveDuration && profile.keepAliveDuration !== '5m') {
    parts.push(`keep_alive\u00a0${profile.keepAliveDuration}`);
  }
  if (parts.length === 0) {
    return t('settingsManager.summaryDefaults');
  }
  return parts.join(' · ');
}

/**
 * Initialisiert den Einstellungs-Manager-Dialog (Listenansicht + Editor).
 * @param {object} opts
 * @param {(message: string, type?: string) => void} opts.showToast
 * @param {(profile: object|null) => void} opts.onSettingsChanged
 */
export function initSettingsManagerUi({
  showToast,
  onSettingsChanged,
}) {
  const $ = (id) => document.getElementById(id);

  const dialog = $('settings-dialog');
  const listView = $('settings-list-view');
  const listEl = $('settings-list');
  const newBtn = $('settings-new-btn');
  const importBtn = $('settings-import-btn');
  const importInput = $('settings-import-input');
  const exportAllBtn = $('settings-export-all-btn');
  const closeBtn = $('settings-close-btn');

  const editorForm = $('settings-editor-form');
  const editorTitle = $('settings-editor-title');
  const backBtn = $('settings-editor-back-btn');
  const editorCloseBtn = $('settings-editor-close-btn');
  const cancelBtn = $('settings-editor-cancel-btn');
  const editorErrorEl = $('settings-editor-error');

  const nameInput = $('setting-profile-name');
  const enableTemperature = $('enable-temperature');
  const temperature = $('setting-temperature');
  const temperatureValue = $('temperature-value');
  const enableTopP = $('enable-top-p');
  const topP = $('setting-top-p');
  const topPValue = $('top-p-value');
  const enableTopK = $('enable-top-k');
  const topK = $('setting-top-k');
  const enableMinP = $('enable-min-p');
  const minP = $('setting-min-p');
  const minPValue = $('min-p-value');
  const enableRepeatPenalty = $('enable-repeat-penalty');
  const repeatPenalty = $('setting-repeat-penalty');
  const repeatPenaltyValue = $('repeat-penalty-value');
  const enableRepeatLastN = $('enable-repeat-last-n');
  const repeatLastN = $('setting-repeat-last-n');
  const enablePresencePenalty = $('enable-presence-penalty');
  const presencePenalty = $('setting-presence-penalty');
  const presencePenaltyValue = $('presence-penalty-value');
  const enableFrequencyPenalty = $('enable-frequency-penalty');
  const frequencyPenalty = $('setting-frequency-penalty');
  const frequencyPenaltyValue = $('frequency-penalty-value');
  const enableSeed = $('enable-seed');
  const seed = $('setting-seed');
  const enableNumCtx = $('enable-num-ctx');
  const numCtx = $('setting-num-ctx');
  const enableNumKeep = $('enable-num-keep');
  const numKeep = $('setting-num-keep');
  const enableMaxTokens = $('enable-max-tokens');
  const maxTokens = $('setting-max-tokens');
  const enableDraftNumPredict = $('enable-draft-num-predict');
  const draftNumPredict = $('setting-draft-num-predict');
  const enableStop = $('enable-stop');
  const stopInput = $('setting-stop');
  const systemPrompt = $('setting-system-prompt');
  const keepAlive = $('setting-keep-alive');
  const keepAliveDuration = $('setting-keep-alive-duration');
  const keepAliveCustom = $('setting-keep-alive-custom');
  const maxToolIterations = $('setting-max-tool-iterations');
  const editorBody = editorForm?.querySelector('.settings-editor-body');
  const paramTooltipEl = $('settings-param-tooltip');

  if (!dialog) {
    return {
      open: () => {},
      refreshTranslations: () => {},
    };
  }

  let editingProfileId = null;
  let editingMode = 'new'; // 'new' | 'edit' | 'duplicate'
  let activeTooltipBtn = null;
  let pinnedTooltipBtn = null;

  function buildDuplicateName(baseName) {
    const existingNames = new Set(
      loadSettingsProfiles().map((p) => (p.name || '').trim().toLowerCase()),
    );
    const cleanBase = String(baseName || '').trim();
    const firstCandidate = t('settingsManager.duplicateName', { name: cleanBase });
    if (!existingNames.has(firstCandidate.toLowerCase())) {
      return firstCandidate;
    }
    let idx = 2;
    while (idx < 1000) {
      const candidate = t('settingsManager.duplicateNameIndexed', { name: cleanBase, index: idx });
      if (!existingNames.has(candidate.toLowerCase())) {
        return candidate;
      }
      idx++;
    }
    return firstCandidate;
  }

  function updateEditorTitle() {
    if (!editorTitle) return;
    if (editingMode === 'edit') {
      editorTitle.textContent = t('settingsManager.editorTitleEdit');
    } else if (editingMode === 'duplicate') {
      editorTitle.textContent = t('settingsManager.editorTitleDuplicate');
    } else {
      editorTitle.textContent = t('settingsManager.editorTitleNew');
    }
  }

  function hideParamTooltip() {
    activeTooltipBtn = null;
    pinnedTooltipBtn = null;
    if (!paramTooltipEl) return;
    paramTooltipEl.hidden = true;
    paramTooltipEl.classList.remove('is-visible', 'is-below');
  }

  function showParamTooltip(btn) {
    if (!paramTooltipEl || !btn) return;
    const text = btn.getAttribute('data-tooltip')?.trim();
    if (!text) return;

    activeTooltipBtn = btn;
    paramTooltipEl.textContent = text;
    paramTooltipEl.classList.remove('is-visible', 'is-below');
    paramTooltipEl.hidden = false;

    const rect = btn.getBoundingClientRect();
    const tipRect = paramTooltipEl.getBoundingClientRect();
    const margin = 10;
    const gap = 8;

    let top = rect.top - tipRect.height - gap;
    let isBelow = false;
    if (top < margin) {
      top = rect.bottom + gap;
      isBelow = true;
    }

    let left = rect.left + rect.width / 2 - tipRect.width / 2;
    const maxLeft = window.innerWidth - tipRect.width - margin;
    left = Math.max(margin, Math.min(left, maxLeft));

    paramTooltipEl.style.top = `${Math.round(top)}px`;
    paramTooltipEl.style.left = `${Math.round(left)}px`;
    paramTooltipEl.classList.toggle('is-below', isBelow);
    paramTooltipEl.classList.add('is-visible');
  }

  function populateNumCtxOptions() {
    if (!numCtx) return;
    const previousValue = numCtx.value;
    numCtx.innerHTML = '';
    for (const value of NUM_CTX_OPTIONS) {
      const option = document.createElement('option');
      option.value = String(value);
      option.textContent = t('settings.numCtxTokenOption', {
        count: value.toLocaleString(getLocale()),
        short: formatCtx(value),
      });
      numCtx.appendChild(option);
    }
    if (previousValue) numCtx.value = previousValue;
  }

  function syncParam(checkbox, input, setting, valueEl = null) {
    checkbox.checked = !!setting.enabled;
    const value = Number.isFinite(setting.value) ? setting.value : 0;
    input.value = String(value);
    input.disabled = !setting.enabled;
    if (valueEl) valueEl.textContent = input.value;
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
      case 'SETTINGS_NAME_REQUIRED':
        return t('settingsManager.errNameRequired');
      case 'INVALID_JSON':
        return t('settingsManager.errInvalidJson');
      case 'INVALID_FORMAT':
        return t('settingsManager.errInvalidFormat');
      case 'NO_VALID_PROFILES':
        return t('settingsManager.errNoValidProfiles');
      default:
        return code || t('settingsManager.errUnknown');
    }
  }

  function renderSettingsList() {
    const profiles = loadSettingsProfiles().sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', getLocale(), { sensitivity: 'base', numeric: true }),
    );
    const activeId = getActiveSettingsId();
    listEl.innerHTML = '';

    if (profiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tools-empty';
      empty.textContent = t('settingsManager.empty');
      listEl.appendChild(empty);
      return;
    }

    for (const profile of profiles) {
      const isActive = profile.id === activeId;
      const card = document.createElement('div');
      card.className = 'server-card' + (isActive ? ' server-card-active' : '');
      card.dataset.settingsId = profile.id;

      const header = document.createElement('div');
      header.className = 'server-card-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'server-card-title-group';

      const nameEl = document.createElement('span');
      nameEl.className = 'server-card-name';
      nameEl.textContent = profile.name;
      titleGroup.appendChild(nameEl);

      if (isActive) {
        const activeBadge = document.createElement('span');
        activeBadge.className = 'server-badge server-badge-active';
        activeBadge.textContent = t('settingsManager.activeBadge');
        titleGroup.appendChild(activeBadge);
      }

      const actions = document.createElement('div');
      actions.className = 'server-card-actions';

      if (!isActive) {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'btn btn-small btn-primary';
        useBtn.textContent = t('settingsManager.use');
        useBtn.addEventListener('click', () => {
          setActiveSettingsId(profile.id);
          renderSettingsList();
          onSettingsChanged?.(profile);
          showToast(t('settingsManager.toastSwitched', { name: profile.name }), 'info');
        });
        actions.appendChild(useBtn);
      }

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-small btn-ghost';
      editBtn.textContent = t('settingsManager.edit');
      editBtn.addEventListener('click', () => openEditor(profile));

      const duplicateBtn = document.createElement('button');
      duplicateBtn.type = 'button';
      duplicateBtn.className = 'btn btn-small btn-ghost';
      duplicateBtn.textContent = t('settingsManager.duplicate');
      duplicateBtn.addEventListener('click', () => openEditor(profile, { duplicate: true }));

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'btn btn-small btn-ghost';
      exportBtn.textContent = t('settingsManager.export');
      exportBtn.addEventListener('click', () => {
        const slug = profile.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || profile.id;
        downloadJsonFile(`settings-${slug}.json`, serializeSettingsProfileForExport(profile));
        showToast(t('settingsManager.toastExported'), 'success');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-small btn-ghost tool-delete-btn';
      delBtn.textContent = t('settingsManager.delete');
      delBtn.addEventListener('click', () => {
        if (!window.confirm(t('settingsManager.deleteConfirm', { name: profile.name }))) return;
        const remaining = deleteSettingsProfile(profile.id);
        const nextActive = remaining.find((p) => p.id === getActiveSettingsId()) || remaining[0] || null;
        renderSettingsList();
        onSettingsChanged?.(nextActive);
        showToast(t('settingsManager.toastDeleted', { name: profile.name }), 'info');
      });

      actions.appendChild(editBtn);
      actions.appendChild(duplicateBtn);
      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);

      header.appendChild(titleGroup);
      header.appendChild(actions);

      const summaryEl = document.createElement('div');
      summaryEl.className = 'settings-card-summary';
      summaryEl.textContent = formatSettingsSummary(profile);

      card.appendChild(header);
      card.appendChild(summaryEl);

      if (profile.systemPrompt && profile.systemPrompt.trim()) {
        const promptPreview = document.createElement('div');
        promptPreview.className = 'settings-card-prompt';
        promptPreview.textContent = profile.systemPrompt.trim();
        card.appendChild(promptPreview);
      }

      listEl.appendChild(card);
    }
  }

  function showListView() {
    hideParamTooltip();
    listView.hidden = false;
    editorForm.hidden = true;
    renderSettingsList();
  }

  function openEditor(profile = null, { duplicate = false } = {}) {
    const isDuplicate = Boolean(profile && duplicate);
    editingProfileId = profile && !isDuplicate ? profile.id : null;
    editingMode = isDuplicate ? 'duplicate' : (profile ? 'edit' : 'new');
    updateEditorTitle();

    const src = profile || createDefaultSettingsValues();

    nameInput.value = isDuplicate
      ? buildDuplicateName(profile.name)
      : (profile?.name ?? '');
    syncParam(enableTemperature, temperature, src.temperature, temperatureValue);

    syncParam(enableTopP, topP, src.topP, topPValue);
    syncParam(enableTopK, topK, src.topK);
    syncParam(enableMinP, minP, src.minP, minPValue);
    syncParam(enableRepeatPenalty, repeatPenalty, src.repeatPenalty, repeatPenaltyValue);
    syncParam(enableRepeatLastN, repeatLastN, src.repeatLastN);
    syncParam(enablePresencePenalty, presencePenalty, src.presencePenalty, presencePenaltyValue);
    syncParam(enableFrequencyPenalty, frequencyPenalty, src.frequencyPenalty, frequencyPenaltyValue);
    syncParam(enableSeed, seed, src.seed);
    syncParam(enableNumKeep, numKeep, src.numKeep);
    syncParam(enableMaxTokens, maxTokens, src.maxTokens);
    syncParam(enableDraftNumPredict, draftNumPredict, src.draftNumPredict);

    if (enableStop && stopInput) {
      const stopSetting = src.stop || { enabled: false, value: [] };
      enableStop.checked = !!stopSetting.enabled;
      stopInput.value = Array.isArray(stopSetting.value) ? stopSetting.value.join('\n') : '';
      stopInput.disabled = !stopSetting.enabled;
    }

    populateNumCtxOptions();
    const ctxValue = NUM_CTX_OPTIONS.includes(src.numCtx.value) ? src.numCtx.value : 2048;
    numCtx.value = String(ctxValue);
    enableNumCtx.checked = !!src.numCtx.enabled;
    numCtx.disabled = !src.numCtx.enabled;

    systemPrompt.value = src.systemPrompt || '';
    keepAlive.checked = src.keepAlive !== false;
    const presetValues = [...keepAliveDuration.options]
      .map((o) => o.value)
      .filter((v) => v !== 'custom');
    if (presetValues.includes(src.keepAliveDuration)) {
      keepAliveDuration.value = src.keepAliveDuration;
      keepAliveCustom.value = '';
      keepAliveCustom.hidden = true;
    } else {
      keepAliveDuration.value = 'custom';
      keepAliveCustom.value = src.keepAliveDuration || '5m';
      keepAliveCustom.hidden = false;
    }
    keepAliveDuration.disabled = !keepAlive.checked;
    keepAliveCustom.disabled = !keepAlive.checked;
    if (maxToolIterations) {
      maxToolIterations.value = String(clampMaxToolIterations(src.maxToolIterations));
    }

    showEditorError('');
    listView.hidden = true;
    editorForm.hidden = false;
    nameInput.focus();
    if (isDuplicate) {
      nameInput.select();
    }
  }

  function handleSave(e) {
    e.preventDefault();
    const stopValues = (stopInput?.value || '')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);

    const candidate = {
      id: editingProfileId || generateSettingsId(),
      name: nameInput.value.trim(),
      temperature: { enabled: enableTemperature.checked, value: safeFloat(temperature.value, 0.7) },
      topP: { enabled: enableTopP.checked, value: safeFloat(topP.value, 0.9) },
      topK: { enabled: enableTopK.checked, value: safeInt(topK.value, 40) },
      minP: { enabled: enableMinP.checked, value: safeFloat(minP.value, 0.05) },
      repeatPenalty: { enabled: enableRepeatPenalty.checked, value: safeFloat(repeatPenalty.value, 1.1) },
      repeatLastN: { enabled: enableRepeatLastN.checked, value: safeInt(repeatLastN.value, 64) },
      presencePenalty: { enabled: enablePresencePenalty.checked, value: safeFloat(presencePenalty.value, 0) },
      frequencyPenalty: { enabled: enableFrequencyPenalty.checked, value: safeFloat(frequencyPenalty.value, 0) },
      seed: { enabled: enableSeed.checked, value: safeInt(seed.value, 0) },
      maxTokens: { enabled: enableMaxTokens.checked, value: safeInt(maxTokens.value, 0) },
      numCtx: { enabled: enableNumCtx.checked, value: safeInt(numCtx.value, 2048) },
      numKeep: { enabled: enableNumKeep.checked, value: safeInt(numKeep.value, 0) },
      draftNumPredict: { enabled: enableDraftNumPredict.checked, value: safeInt(draftNumPredict.value, 0) },
      stop: { enabled: Boolean(enableStop?.checked), value: stopValues },
      systemPrompt: systemPrompt.value,
      keepAlive: keepAlive.checked,
      keepAliveDuration: keepAliveDuration.value === 'custom'
        ? (keepAliveCustom.value.trim() || '5m')
        : keepAliveDuration.value,
      maxToolIterations: maxToolIterations
        ? clampMaxToolIterations(maxToolIterations.value)
        : clampMaxToolIterations(20),
    };

    const validationErr = validateSettingsProfile(candidate);
    if (validationErr) {
      showEditorError(mapValidationError(validationErr));
      nameInput.focus();
      return;
    }

    const { profiles, profile: saved } = upsertSettingsProfile(candidate);
    const active = profiles.find((p) => p.id === getActiveSettingsId()) || saved;

    showEditorError('');
    showListView();
    onSettingsChanged?.(active);
    showToast(t('settingsManager.toastSaved', { name: saved.name }), 'success');
  }

  function handleExportAll() {
    const profiles = loadSettingsProfiles();
    if (profiles.length === 0) {
      showToast(t('settingsManager.toastNothingToExport'), 'info');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`ollama-settings-${stamp}.json`, serializeAllSettingsProfilesForExport(profiles));
    showToast(t('settingsManager.toastExported'), 'success');
  }

  async function handleImportFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportedSettingsJson(text);
      const { profiles, added, updated } = importSettingsProfiles(parsed);
      const active = profiles.find((p) => p.id === getActiveSettingsId()) || profiles[0] || null;
      renderSettingsList();
      onSettingsChanged?.(active);
      showToast(t('settingsManager.toastImported', { added, updated }), 'success');
    } catch (err) {
      showToast(t('settingsManager.toastImportError', { error: mapValidationError(err.message) }), 'error');
    }
  }

  // Event-Listener für Parameter-Checkboxen & Slider
  const rangeOutputs = [
    [temperature, temperatureValue],
    [topP, topPValue],
    [minP, minPValue],
    [repeatPenalty, repeatPenaltyValue],
    [presencePenalty, presencePenaltyValue],
    [frequencyPenalty, frequencyPenaltyValue],
  ];
  for (const [rangeInput, valueEl] of rangeOutputs) {
    rangeInput?.addEventListener('input', () => {
      if (valueEl) valueEl.textContent = rangeInput.value;
    });
  }

  const paramPairs = [
    [enableTemperature, temperature],
    [enableTopP, topP],
    [enableTopK, topK],
    [enableMinP, minP],
    [enableRepeatPenalty, repeatPenalty],
    [enableRepeatLastN, repeatLastN],
    [enablePresencePenalty, presencePenalty],
    [enableFrequencyPenalty, frequencyPenalty],
    [enableSeed, seed],
    [enableNumCtx, numCtx],
    [enableNumKeep, numKeep],
    [enableMaxTokens, maxTokens],
    [enableDraftNumPredict, draftNumPredict],
    [enableStop, stopInput],
    [keepAlive, keepAliveDuration],
    [keepAlive, keepAliveCustom],
  ];
  for (const [checkbox, input] of paramPairs) {
    checkbox?.addEventListener('change', () => {
      if (input) input.disabled = !checkbox.checked;
    });
  }

  keepAliveDuration?.addEventListener('change', () => {
    const isCustom = keepAliveDuration.value === 'custom';
    keepAliveCustom.hidden = !isCustom;
    if (isCustom) keepAliveCustom.focus();
  });

  // Parameter-Tooltips (Hover auf Label-Gruppe oder Hilfe-Icon, Fokus & Klick)
  if (editorForm && paramTooltipEl) {
    const labelContainers = editorForm.querySelectorAll('.param-label-group, .param-field-label-row');
    for (const container of labelContainers) {
      const helpBtn = container.querySelector('[data-param-tooltip]');
      if (!helpBtn) continue;

      container.addEventListener('mouseenter', () => showParamTooltip(helpBtn));
      container.addEventListener('mouseleave', () => {
        if (pinnedTooltipBtn !== helpBtn) {
          hideParamTooltip();
        }
      });

      helpBtn.addEventListener('focus', () => showParamTooltip(helpBtn));
      helpBtn.addEventListener('blur', () => hideParamTooltip());
      helpBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (pinnedTooltipBtn === helpBtn) {
          helpBtn.blur();
          hideParamTooltip();
        } else {
          pinnedTooltipBtn = helpBtn;
          showParamTooltip(helpBtn);
        }
      });
    }

    editorBody?.addEventListener('scroll', hideParamTooltip, { passive: true });
    dialog.addEventListener('close', hideParamTooltip);
    window.addEventListener('resize', hideParamTooltip);
  }

  // Manager-Buttons
  newBtn?.addEventListener('click', () => openEditor(null));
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
  editorForm?.addEventListener('submit', handleSave);

  populateNumCtxOptions();

  return {
    open() {
      showListView();
      if (!dialog.open) {
        dialog.showModal();
      }
    },
    refreshTranslations() {
      populateNumCtxOptions();
      if (activeTooltipBtn && paramTooltipEl && !paramTooltipEl.hidden) {
        showParamTooltip(activeTooltipBtn);
      }
      if (!listView.hidden) {
        renderSettingsList();
      } else {
        updateEditorTitle();
      }
    },
  };
}
