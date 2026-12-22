import { renderMarkdown } from './markdown.js';
import { t, getLocale } from './i18n.js';

function detectImageMime(base64) {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('R0lGOD')) return 'image/gif';
  if (base64.startsWith('UklGR')) return 'image/webp';
  if (base64.startsWith('Qk')) return 'image/bmp';
  return 'image/png';
}

function getRoleLabel(role) {
  if (role === 'user') return t('export.roleUser');
  if (role === 'assistant') return t('export.roleAssistant');
  if (role === 'system') return t('export.roleSystem');
  if (role === 'tool') return t('export.roleTool');
  return role || t('export.roleFallback');
}

function buildExportDom(messages, modelName) {
  const fragment = document.createDocumentFragment();

  const header = document.createElement('header');
  header.className = 'pdf-header';

  const title = document.createElement('h1');
  title.className = 'pdf-title';
  title.textContent = 'Ollama Chat';
  header.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'pdf-meta';
  const modelSpan = document.createElement('span');
  modelSpan.textContent = t('export.pdfModel', { model: modelName || t('export.unknownModel') });
  const dateSpan = document.createElement('span');
  dateSpan.textContent = t('export.pdfDate', { date: new Date().toLocaleString(getLocale()) });
  meta.appendChild(modelSpan);
  meta.appendChild(dateSpan);
  header.appendChild(meta);

  fragment.appendChild(header);

  const list = document.createElement('div');
  list.className = 'pdf-messages';

  for (const msg of messages) {
    // Tool-Blöcke beim PDF-Export/Drucken ausblenden
    if (msg.role === 'tool') {
      continue;
    }

    // Assistenten-Nachrichten ohne eigentlichen Antworttext (z. B. nur Thinking oder Tool-Calls) überspringen
    const hasAudio = Boolean(msg.audio && typeof msg.audio === 'object');
    if (msg.role === 'assistant' && (!msg.content || !msg.content.trim()) && !hasAudio) {
      continue;
    }

    const article = document.createElement('article');
    article.className = `pdf-message pdf-role-${msg.role || 'assistant'}`;

    const roleHeading = document.createElement('div');
    roleHeading.className = 'pdf-message-role';
    roleHeading.textContent = getRoleLabel(msg.role);
    article.appendChild(roleHeading);

    if (msg.role === 'assistant') {
      if (hasAudio) {
        const audioNote = document.createElement('div');
        audioNote.className = 'pdf-user-text';
        audioNote.textContent = `🔊 ${t('speech.exportLabel', { voice: msg.audio.voice || 'default' })}`;
        article.appendChild(audioNote);
      }
      if (msg.content && msg.content.trim()) {
        const body = document.createElement('div');
        body.className = 'markdown-body pdf-markdown';
        body.innerHTML = renderMarkdown(msg.content || '');
        article.appendChild(body);
      }
    } else {
      if (Array.isArray(msg.images) && msg.images.length > 0) {
        const gallery = document.createElement('div');
        gallery.className = 'pdf-images';
        for (const b64 of msg.images) {
          const img = document.createElement('img');
          img.className = 'pdf-image';
          img.src = `data:${detectImageMime(b64)};base64,${b64}`;
          img.alt = t('message.attachedImageAlt');
          gallery.appendChild(img);
        }
        article.appendChild(gallery);
      }

      if (msg.content) {
        const textEl = document.createElement('div');
        textEl.className = 'pdf-user-text';
        textEl.textContent = msg.content;
        article.appendChild(textEl);
      }
    }

    if (msg.meta) {
      const msgMeta = document.createElement('div');
      msgMeta.className = 'pdf-message-meta';
      msgMeta.textContent = msg.meta;
      article.appendChild(msgMeta);
    }

    list.appendChild(article);
  }

  fragment.appendChild(list);
  return fragment;
}

function getOrCreatePrintRoot() {
  let root = document.getElementById('pdf-export-root');
  if (!root) {
    root = document.createElement('section');
    root.id = 'pdf-export-root';
    root.className = 'pdf-export';
    root.setAttribute('aria-hidden', 'true');
    document.body.appendChild(root);
  }
  return root;
}

let activeCleanup = null;

/**
 * Exportiert den Chat-Verlauf über die Druck-/PDF-Ausgabe des Browsers.
 * Erzeugt scharfen, durchsuchbaren Vektor-Text inkl. KaTeX-Formeln,
 * Syntax-Highlighting, Tabellen und angehängten Bildern.
 *
 * @param {Array} messages
 * @param {string} modelName
 */
export async function exportChatToPdf(messages, modelName) {
  if (activeCleanup) {
    activeCleanup();
  }

  const root = getOrCreatePrintRoot();
  root.innerHTML = '';
  root.appendChild(buildExportDom(messages, modelName));

  // Warten, bis eingebettete Bilder dekodiert sind
  const imgs = [...root.querySelectorAll('img')];
  if (imgs.length > 0) {
    await Promise.allSettled(
      imgs.map((img) => (typeof img.decode === 'function' ? img.decode() : Promise.resolve())),
    );
  }

  const originalTitle = document.title;
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  document.title = `ollama-chat-${timestamp}`;
  document.body.classList.add('printing-export');

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    activeCleanup = null;
    window.removeEventListener('afterprint', cleanup);
    document.title = originalTitle;
    document.body.classList.remove('printing-export');
    root.innerHTML = '';
  };
  activeCleanup = cleanup;

  window.addEventListener('afterprint', cleanup, { once: true });

  // Einen Frame abwarten, damit der Browser Layout & Fonts aktualisiert
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  window.print();
}
