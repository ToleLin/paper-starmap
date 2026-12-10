// Saving files and copying text. The desktop app shows a native "Save as" dialog through the
// preload bridge; in a browser the file lands in the downloads folder.
import { desktop } from './desktop.js';

/**
 * Saves text or a Blob under a suggested file name.
 * @returns {Promise<{saved: boolean, name?: string, error?: string}>}
 */
export async function saveFile({ name, text, blob, mime = 'text/plain' }) {
  if (desktop?.saveFile) {
    const payload = typeof text === 'string' ? { name, text } : { name, bytes: await blob.arrayBuffer() };
    const result = await desktop.saveFile(payload);
    return result && typeof result === 'object' ? result : { saved: false };
  }
  if (typeof text === 'string') downloadText(text, name, mime);
  else downloadBlob(blob, name);
  return { saved: true, name };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function downloadText(text, filename, mime = 'text/plain') {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API can be refused (no focus / permissions); fall back to a hidden textarea.
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Opens a file picker and resolves with the chosen file's text (or null if cancelled). */
export function pickTextFile(accept = '.json,application/json') {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let settled = false;
    const finish = value => { if (!settled) { settled = true; input.remove(); resolve(value); } };
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return finish(null);
      try { finish({ name: file.name, text: await file.text() }); } catch { finish(null); }
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}
