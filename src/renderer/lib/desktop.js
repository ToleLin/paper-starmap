// The bridge exposed by the Electron preload script (absent when running in a plain browser).
const raw = typeof window !== 'undefined' ? window.desktop : undefined;
const fn = (f, fallback) => (typeof f === 'function' ? f : fallback);

export const desktop = raw && typeof raw === 'object'
  ? {
      platform: String(raw.platform || ''),
      version: String(raw.version || ''),
      portable: Boolean(raw.portable),
      saveFile: fn(raw.saveFile, null),
      setLanguage: fn(raw.setLanguage, () => {}),
      setTheme: fn(raw.setTheme, () => {}),
      onMenu: fn(raw.onMenu, () => () => {}),
      aiGuide: fn(raw.aiGuide, null),
      aiCancel: fn(raw.aiCancel, () => {}),
      onAiDelta: fn(raw.onAiDelta, () => () => {}),
    }
  : null;
