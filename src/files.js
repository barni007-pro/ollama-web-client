// Verarbeitung angehängter Dateien für den Ollama-Client
//
// - Bilder  -> Base64, werden als `images`-Feld an Ollama übergeben (Vision)
// - Text    -> als Text in den Prompt eingebettet
// - PDF     -> Textextraktion mit pdf.js

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { t } from './i18n.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'];

/**
 * Liest eine Datei und liefert ein strukturiertes Ergebnis.
 * @param {File} file
 * @returns {Promise<{name: string, kind: 'image'|'text'|'pdf', content?: string, base64?: string, error?: string}>}
 */
export async function readFile(file) {
  const name = file.name;
  const dotIdx = name.lastIndexOf('.');
  const ext = dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : '';

  // Bilder -> Base64 für Ollama Vision
  if (IMAGE_TYPES.includes(file.type) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) {
    try {
      const base64 = await fileToBase64(file);
      return { name, kind: 'image', base64 };
    } catch (err) {
      return { name, kind: 'image', error: t('files.imageReadError', { error: err?.message ?? err }) };
    }
  }

  // PDF -> Textextraktion
  if (file.type === 'application/pdf' || ext === 'pdf') {
    try {
      const text = await extractPdfText(file);
      return { name, kind: 'pdf', content: text };
    } catch (err) {
      return { name, kind: 'pdf', error: t('files.pdfExtractError', { error: err.message }) };
    }
  }

  // Textdateien (TXT, XML, JSON, CSV, LOG, …) oder Fallback
  try {
    const content = await file.text();
    return { name, kind: 'text', content };
  } catch (err) {
    return { name, kind: 'text', error: t('files.readError', { error: err.message }) };
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]); // data:image/...;base64, entfernen
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

const PDF_BASE_URL = import.meta.env.BASE_URL || '/';
const PDF_CMAP_URL = `${PDF_BASE_URL}pdfjs/cmaps/`;
const PDF_STANDARD_FONT_URL = `${PDF_BASE_URL}pdfjs/standard_fonts/`;

function extractPageText(items) {
  const lines = [];
  let currentLine = '';
  let lastY = null;
  let lastEndX = null;
  let lastHeight = 0;

  const flushLine = () => {
    lines.push(currentLine);
    currentLine = '';
    lastEndX = null;
  };

  for (const item of items) {
    if (typeof item.str !== 'string') continue;

    const text = item.str;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform ? transform[4] : null;
    const y = transform ? transform[5] : null;
    const height = Math.abs(item.height || (transform ? transform[3] : 0) || 10);

    // Zeilenwechsel anhand der Y-Koordinate erkennen, falls hasEOL im PDF fehlt
    if (y !== null && lastY !== null && currentLine.length > 0) {
      const yDiff = Math.abs(y - lastY);
      const lineThreshold = Math.max(height, lastHeight, 8) * 0.6;
      if (yDiff > lineThreshold) {
        flushLine();
        if (yDiff > Math.max(height, lastHeight, 8) * 1.8) {
          lines.push('');
        }
      }
    }

    if (text.length > 0) {
      if (currentLine.length > 0) {
        const needsSpace = !/\s$/.test(currentLine) && !/^\s/.test(text);
        if (needsSpace) {
          if (x !== null && lastEndX !== null) {
            const gap = x - lastEndX;
            const spaceThreshold = Math.max(height * 0.18, 1.2);
            if (gap > spaceThreshold) {
              currentLine += ' ';
            }
          } else {
            currentLine += ' ';
          }
        }
      }
      currentLine += text;
      if (x !== null) {
        lastEndX = x + (typeof item.width === 'number' ? item.width : 0);
      }
      if (y !== null) {
        lastY = y;
        lastHeight = height;
      }
    }

    if (item.hasEOL) {
      flushLine();
      lastY = null;
    }
  }

  if (currentLine.length > 0) {
    flushLine();
  }

  return cleanPdfText(lines.join('\n'));
}

function cleanPdfText(text) {
  return text
    // Ungültige Steuerzeichen (außer Tab & Zeilenumbruch) entfernen
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // Lange Ketten aus Replacement-Zeichen (z. B. Füllpunkte bei defekter /ToUnicode-Tabelle)
    .replace(/[ \t]*\uFFFD{3,}[ \t]*/g, ' … ')
    // Einzelne Replacement-Zeichen durch Leerzeichen ersetzen
    .replace(/\uFFFD+/g, ' ')
    // Mehrfache horizontale Leerzeichen reduzieren und Zeilenränder säubern
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    // Maximal eine Leerzeile zwischen Absätzen
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractPdfText(file) {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({
    data: buffer,
    cMapUrl: PDF_CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: PDF_STANDARD_FONT_URL,
  }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    const pageText = extractPageText(textContent.items);
    if (pageText) pages.push(pageText);
  }
  return pages.join('\n\n');
}

/**
 * Baut aus den angehängten Dateien den Text-Block für den Prompt.
 * @param {Array} attachments - Ergebnisse von readFile()
 * @returns {string}
 */
export function buildAttachmentPrompt(attachments) {
  const parts = [];
  for (const att of attachments) {
    if (att.error) {
      parts.push(t('files.promptUnreadable', { name: att.name, error: att.error }));
    } else if (att.kind === 'image') {
      parts.push(t('files.promptImage', { name: att.name }));
    } else {
      parts.push(`${t('files.promptFileStart', { name: att.name })}\n${att.content}\n${t('files.promptFileEnd', { name: att.name })}`);
    }
  }
  return parts.join('\n\n');
}