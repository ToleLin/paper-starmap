// Preload script (sandboxed): the only bridge between the web UI and the desktop shell.
// It exposes a small, fixed API - no Node.js, no generic IPC.
import { contextBridge, ipcRenderer } from 'electron';

const portable = process.argv.includes('--starmap-portable=1');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  version: __APP_VERSION__,
  portable,

  /** Shows a "Save as" dialog and writes the file. Resolves to {saved, name?, error?}. */
  saveFile(payload) {
    const name = String(payload && payload.name ? payload.name : '');
    if (payload && typeof payload.text === 'string') return ipcRenderer.invoke('desktop:save-file', { name, text: payload.text });
    if (payload && payload.bytes instanceof ArrayBuffer) return ipcRenderer.invoke('desktop:save-file', { name, bytes: payload.bytes });
    return Promise.resolve({ saved: false });
  },

  setLanguage(lang) {
    ipcRenderer.send('desktop:set-language', lang === 'zh-TW' ? 'zh-TW' : 'en');
  },

  setTheme(theme) {
    ipcRenderer.send('desktop:set-theme', theme === 'dark' || theme === 'light' ? theme : 'system');
  },

  /** Asks for an AI reading guide. Resolves to {ok, text, model} or {ok: false, code, message}. */
  aiGuide(payload) {
    return ipcRenderer.invoke('desktop:ai-guide', payload);
  },

  aiCancel(requestId) {
    ipcRenderer.send('desktop:ai-cancel', String(requestId));
  },

  /** Streams the guide's text as it is written. Returns an unsubscribe function. */
  onAiDelta(callback) {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, message) => callback({ requestId: String(message.requestId), delta: String(message.delta) });
    ipcRenderer.on('desktop:ai-delta', handler);
    return () => ipcRenderer.removeListener('desktop:ai-delta', handler);
  },

  /** Subscribes to menu commands. Returns an unsubscribe function. */
  onMenu(callback) {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, action) => callback(String(action));
    ipcRenderer.on('desktop:menu', handler);
    return () => ipcRenderer.removeListener('desktop:menu', handler);
  },
});
