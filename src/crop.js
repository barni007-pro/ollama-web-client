// Interaktiver Zuschneide-Dialog für Screenshots
import { t } from './i18n.js';

/**
 * Öffnet den Zuschneide-Dialog für ein aufgenommenes Canvas.
 * @param {HTMLCanvasElement} sourceCanvas - Vollbild-Screenshot
 * @returns {Promise<Blob|null>} PNG-Blob (zugeschnitten oder komplett) oder null bei Abbruch
 */
export function openCropDialog(sourceCanvas) {
  const dialog = document.getElementById('crop-dialog');
  const imageWrap = document.getElementById('crop-image-wrap');
  const img = document.getElementById('crop-image');
  const selectionEl = document.getElementById('crop-selection');
  const infoEl = document.getElementById('crop-info');
  const confirmBtn = document.getElementById('crop-confirm-btn');
  const fullBtn = document.getElementById('crop-full-btn');
  const cancelBtn = document.getElementById('crop-cancel-btn');

  return new Promise((resolve) => {
    let settled = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let selection = null; // { x, y, w, h } in Anzeige-Pixeln

    const dataUrl = sourceCanvas.toDataURL('image/png');
    img.src = dataUrl;
    selectionEl.hidden = true;
    confirmBtn.disabled = true;
    infoEl.textContent = t('crop.hintWithSize', { width: sourceCanvas.width, height: sourceCanvas.height });

    function getImageMetrics() {
      const rect = img.getBoundingClientRect();
      return {
        rect,
        scaleX: rect.width > 0 ? sourceCanvas.width / rect.width : 1,
        scaleY: rect.height > 0 ? sourceCanvas.height / rect.height : 1,
      };
    }

    function updateSelectionUI() {
      if (!selection || selection.w < 4 || selection.h < 4) {
        selectionEl.hidden = true;
        confirmBtn.disabled = true;
        infoEl.textContent = t('crop.hintWithSize', { width: sourceCanvas.width, height: sourceCanvas.height });
        return;
      }
      selectionEl.hidden = false;
      selectionEl.style.left = `${selection.x}px`;
      selectionEl.style.top = `${selection.y}px`;
      selectionEl.style.width = `${selection.w}px`;
      selectionEl.style.height = `${selection.h}px`;

      const { scaleX, scaleY } = getImageMetrics();
      const realW = Math.max(1, Math.round(selection.w * scaleX));
      const realH = Math.max(1, Math.round(selection.h * scaleY));
      infoEl.textContent = t('crop.selectionSize', { width: realW, height: realH });
      confirmBtn.disabled = false;
    }

    function clampPoint(clientX, clientY) {
      const { rect } = getImageMetrics();
      return {
        x: Math.max(0, Math.min(rect.width, clientX - rect.left)),
        y: Math.max(0, Math.min(rect.height, clientY - rect.top)),
      };
    }

    function onPointerDown(e) {
      if (e.button !== 0) return;
      e.preventDefault();
      imageWrap.setPointerCapture(e.pointerId);
      const pt = clampPoint(e.clientX, e.clientY);
      dragging = true;
      startX = pt.x;
      startY = pt.y;
      selection = { x: startX, y: startY, w: 0, h: 0 };
      updateSelectionUI();
    }

    function onPointerMove(e) {
      if (!dragging) return;
      const pt = clampPoint(e.clientX, e.clientY);
      selection = {
        x: Math.min(startX, pt.x),
        y: Math.min(startY, pt.y),
        w: Math.abs(pt.x - startX),
        h: Math.abs(pt.y - startY),
      };
      updateSelectionUI();
    }

    function onPointerUp(e) {
      if (!dragging) return;
      dragging = false;
      if (imageWrap.hasPointerCapture(e.pointerId)) {
        imageWrap.releasePointerCapture(e.pointerId);
      }
      updateSelectionUI();
    }

    function cleanup() {
      imageWrap.removeEventListener('pointerdown', onPointerDown);
      imageWrap.removeEventListener('pointermove', onPointerMove);
      imageWrap.removeEventListener('pointerup', onPointerUp);
      imageWrap.removeEventListener('pointercancel', onPointerUp);
      confirmBtn.removeEventListener('click', onConfirm);
      fullBtn.removeEventListener('click', onFull);
      cancelBtn.removeEventListener('click', onCancel);
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('keydown', onKeyDown);
      if (dialog.open) dialog.close();
      img.removeAttribute('src');
    }

    function finish(blob) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(blob);
    }

    function onConfirm() {
      if (!selection || selection.w < 4 || selection.h < 4) return;
      const { scaleX, scaleY } = getImageMetrics();
      const sx = Math.max(0, Math.round(selection.x * scaleX));
      const sy = Math.max(0, Math.round(selection.y * scaleY));
      const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.round(selection.w * scaleX)));
      const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.round(selection.h * scaleY)));

      const out = document.createElement('canvas');
      out.width = sw;
      out.height = sh;
      out.getContext('2d').drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      out.toBlob((blob) => finish(blob), 'image/png');
    }

    function onFull() {
      sourceCanvas.toBlob((blob) => finish(blob), 'image/png');
    }

    function onCancel(e) {
      if (e) e.preventDefault();
      finish(null);
    }

    function onKeyDown(e) {
      if (e.key === 'Enter' && !confirmBtn.disabled) {
        e.preventDefault();
        onConfirm();
      }
    }

    imageWrap.addEventListener('pointerdown', onPointerDown);
    imageWrap.addEventListener('pointermove', onPointerMove);
    imageWrap.addEventListener('pointerup', onPointerUp);
    imageWrap.addEventListener('pointercancel', onPointerUp);
    confirmBtn.addEventListener('click', onConfirm);
    fullBtn.addEventListener('click', onFull);
    cancelBtn.addEventListener('click', onCancel);
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('keydown', onKeyDown);

    if (!dialog.open) {
      dialog.showModal();
    }
  });
}
