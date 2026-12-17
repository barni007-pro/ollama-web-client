import { marked } from 'marked';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { t } from './i18n.js';

marked.setOptions({
  gfm: true,
  breaks: true,
});

const renderer = new marked.Renderer();
renderer.code = function (code, infostring) {
  const language = (infostring || '').trim().split(/\s+/)[0] || '';
  let highlighted;
  if (language && hljs.getLanguage(language)) {
    try {
      highlighted = hljs.highlight(code, { language, ignoreIllegals: true }).value;
    } catch {
      highlighted = escapeHtml(code);
    }
  } else {
    highlighted = escapeHtml(code);
  }
  const langAttr = language ? ` data-language="${escapeHtml(language)}"` : '';
  const copyTitle = escapeHtml(t('code.copyTitle'));
  const copyAria = escapeHtml(t('code.copyAria'));
  const downloadTitle = escapeHtml(t('code.downloadTitle'));
  const downloadAria = escapeHtml(t('code.downloadAria'));
  return `
    <div class="code-block${language ? ` language-${escapeHtml(language)}` : ''}"${langAttr}>
      <div class="code-block-header">
        <span class="code-lang">${escapeHtml(language || 'code')}</span>
        <span class="code-actions">
          <button type="button" class="btn btn-ghost code-btn" data-action="copy" title="${copyTitle}" aria-label="${copyAria}">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
              <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
            </svg>
          </button>
          <button type="button" class="btn btn-ghost code-btn" data-action="download" title="${downloadTitle}" aria-label="${downloadAria}">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/>
              <path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/>
              <path d="M7 3v4a1 1 0 0 0 1 1h7"/>
            </svg>
          </button>
        </span>
      </div>
      <pre><code class="hljs">${highlighted}</code></pre>
    </div>`;
};

marked.use({ renderer });

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.hasAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

// Extrahiert LaTeX-Formeln vor marked.parse, lässt Code-Blöcke & Inline-Code unberührt.
// Unterstützt $$...$$, \[...\], \(...\) sowie Inline $...$ (ohne Währungsbeträge wie "$5 und $10").
function extractMath(text) {
  const mathTokens = [];
  const addToken = (expr, displayMode) => {
    const id = mathTokens.length;
    mathTokens.push({ expr: expr.trim(), displayMode });
    return displayMode ? `KATEXBLOCKPLACEHOLDER${id}END` : `KATEXINLINEPLACEHOLDER${id}END`;
  };

  // Code-Blöcke (``` / ~~~) und Inline-Code (`...`) zuerst unverändert überspringen
  const tokenRegex = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$(?!\d))/g;

  const protectedText = text.replace(tokenRegex, (match) => {
    // Code-Blöcke und Inline-Code unverändert lassen
    if (match.startsWith('```') || match.startsWith('~~~') || match.startsWith('`')) {
      return match;
    }
    if (match.startsWith('$$') && match.endsWith('$$')) {
      return addToken(match.slice(2, -2), true);
    }
    if (match.startsWith('\\[') && match.endsWith('\\]')) {
      return addToken(match.slice(2, -2), true);
    }
    if (match.startsWith('\\(') && match.endsWith('\\)')) {
      return addToken(match.slice(2, -2), false);
    }
    if (match.startsWith('$') && match.endsWith('$')) {
      return addToken(match.slice(1, -1), false);
    }
    return match;
  });

  return { protectedText, mathTokens };
}

function restoreMath(html, mathTokens) {
  if (mathTokens.length === 0) return html;

  let result = html;
  mathTokens.forEach(({ expr, displayMode }, id) => {
    let rendered;
    try {
      rendered = katex.renderToString(expr, {
        displayMode,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      rendered = `<code>${escapeHtml(expr)}</code>`;
    }

    if (displayMode) {
      const placeholder = `KATEXBLOCKPLACEHOLDER${id}END`;
      const wrapped = `<div class="math-block">${rendered}</div>`;
      // Falls marked den Block-Platzhalter allein in <p>...</p> verpackt hat, sauber ersetzen
      const pWrapped = `<p>${placeholder}</p>`;
      if (result.includes(pWrapped)) {
        result = result.replace(pWrapped, wrapped);
      } else {
        result = result.replace(placeholder, wrapped);
      }
    } else {
      const placeholder = `KATEXINLINEPLACEHOLDER${id}END`;
      result = result.replace(placeholder, rendered);
    }
  });

  return result;
}

export function renderMarkdown(text) {
  const { protectedText, mathTokens } = extractMath(text ?? '');
  const rawHtml = marked.parse(protectedText);
  const sanitized = DOMPurify.sanitize(rawHtml, {
    ADD_ATTR: ['target', 'rel', 'data-language', 'data-action'],
    ADD_TAGS: [],
  });
  return restoreMath(sanitized, mathTokens);
}
