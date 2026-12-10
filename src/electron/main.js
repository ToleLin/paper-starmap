// Electron main process for Paper Starmap.
// The renderer is a self-contained web app served from the custom app:// scheme; the main
// process only provides the window, the menu, "save file" dialogs and safe external links.
import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, protocol, screen, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { writeGuide, describeAiError } from './ai.js';

const APP_ID = 'com.paperstarmap.app';
const ORIGIN = 'app://starmap';
const isMac = process.platform === 'darwin';
const env = process.env;

// ---------------------------------------------------------------------------- data location
// The portable build keeps everything in a folder next to the .exe, so it can live on a USB
// stick and leaves nothing behind in the user profile.
const portableDir = env.PORTABLE_EXECUTABLE_DIR || '';
let portable = false;
function tryUserData(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    app.setPath('userData', dir);
    return true;
  } catch {
    return false;
  }
}
if (env.STARMAP_USER_DATA) {
  tryUserData(path.resolve(env.STARMAP_USER_DATA));
  portable = Boolean(portableDir);
} else if (portableDir) {
  portable = tryUserData(path.join(portableDir, 'PaperStarmap-data'));
}

app.setAppUserModelId(APP_ID);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false, stream: true } },
]);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// ---------------------------------------------------------------------------- app:// files
const rendererDir = path.join(__dirname, 'renderer');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function serveAppFile(request) {
  let url;
  try { url = new URL(request.url); } catch { return new Response('Bad request', { status: 400 }); }
  if (url.host !== 'starmap' || (request.method !== 'GET' && request.method !== 'HEAD')) {
    return new Response('Not found', { status: 404 });
  }
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return new Response('Bad request', { status: 400 }); }
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(rendererDir, rel));
  const inside = path.relative(rendererDir, file);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return new Response('Forbidden', { status: 403 });
  try {
    const body = fs.readFileSync(file);
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// ---------------------------------------------------------------------------- helpers
function openExternal(target) {
  try {
    const url = new URL(String(target));
    if (url.protocol === 'https:' || url.protocol === 'http:') shell.openExternal(url.href);
  } catch { /* not a URL: ignore */ }
}

function isAppUrl(url) {
  return typeof url === 'string' && (url === ORIGIN || url.startsWith(`${ORIGIN}/`));
}

function trustedSender(event) {
  const frame = event.senderFrame;
  return Boolean(mainWindow && event.sender === mainWindow.webContents && frame && isAppUrl(frame.url));
}

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadWindowState() {
  const fallback = { width: 1360, height: 860 };
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    const width = Math.max(720, Math.min(4000, Math.round(s.width)));
    const height = Math.max(520, Math.min(3000, Math.round(s.height)));
    if (!Number.isFinite(width) || !Number.isFinite(height)) return fallback;
    const state = { width, height, maximized: Boolean(s.maximized) };
    if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
      // Only restore the position when it is still on a connected display.
      const area = screen.getDisplayMatching({ x: s.x, y: s.y, width, height }).workArea;
      const visible = s.x < area.x + area.width - 80 && s.x + width > area.x + 80 && s.y >= area.y - 10 && s.y < area.y + area.height - 80;
      if (visible) { state.x = Math.round(s.x); state.y = Math.round(s.y); }
    }
    return state;
  } catch {
    return fallback;
  }
}
function saveWindowState(win) {
  try {
    const bounds = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...bounds, maximized: win.isMaximized() }));
  } catch { /* best effort */ }
}

// ---------------------------------------------------------------------------- menu
const MENU_TEXT = {
  'zh-TW': {
    file: '檔案', open: '開啟星圖檔案…', save: '儲存星圖檔案…', history: '歷史紀錄', settings: '設定…', quit: '結束', home: '回到首頁', search: '搜尋論文',
    edit: '編輯', undo: '復原', redo: '重做', cut: '剪下', copy: '複製', paste: '貼上', selectAll: '全選',
    view: '檢視', fit: '顯示全圖', theme: '切換淺色／深色主題', zoomIn: '放大介面', zoomOut: '縮小介面', zoomReset: '實際大小', fullscreen: '切換全螢幕', devtools: '開發人員工具',
    window: '視窗', minimize: '最小化', zoom: '縮放', front: '全部移到最前',
    help: '說明', about: '關於文獻星圖', hide: '隱藏文獻星圖', hideOthers: '隱藏其他', unhide: '顯示全部', services: '服務',
  },
  en: {
    file: 'File', open: 'Open Starmap File…', save: 'Save Starmap File…', history: 'History', settings: 'Settings…', quit: 'Quit', home: 'Home', search: 'Search Papers',
    edit: 'Edit', undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    view: 'View', fit: 'Fit Map to View', theme: 'Toggle Light / Dark Theme', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', zoomReset: 'Actual Size', fullscreen: 'Toggle Full Screen', devtools: 'Developer Tools',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', front: 'Bring All to Front',
    help: 'Help', about: 'About Paper Starmap', hide: 'Hide Paper Starmap', hideOthers: 'Hide Others', unhide: 'Show All', services: 'Services',
  },
};
let menuLang = app.getLocale().toLowerCase().startsWith('zh') ? 'zh-TW' : 'en';

function sendMenu(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.webContents.send('desktop:menu', action);
}

function buildMenu() {
  const m = MENU_TEXT[menuLang] || MENU_TEXT.en;
  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { label: m.about, click: () => sendMenu('about') },
        { type: 'separator' },
        { label: m.settings, accelerator: 'Cmd+,', click: () => sendMenu('settings') },
        { type: 'separator' },
        { role: 'services', label: m.services },
        { type: 'separator' },
        { role: 'hide', label: m.hide },
        { role: 'hideOthers', label: m.hideOthers },
        { role: 'unhide', label: m.unhide },
        { type: 'separator' },
        { role: 'quit', label: m.quit },
      ],
    }] : []),
    {
      label: m.file,
      submenu: [
        { label: m.home, click: () => sendMenu('home') },
        { label: m.search, accelerator: 'CmdOrCtrl+F', click: () => sendMenu('search') },
        { type: 'separator' },
        { label: m.open, accelerator: 'CmdOrCtrl+O', click: () => sendMenu('open-file') },
        { label: m.save, accelerator: 'CmdOrCtrl+S', click: () => sendMenu('save-file') },
        { type: 'separator' },
        { label: m.history, accelerator: 'CmdOrCtrl+Y', click: () => sendMenu('history') },
        ...(isMac ? [] : [
          { label: m.settings, accelerator: 'Ctrl+,', click: () => sendMenu('settings') },
          { type: 'separator' },
          { role: 'quit', label: m.quit },
        ]),
      ],
    },
    {
      label: m.edit,
      submenu: [
        { role: 'undo', label: m.undo },
        { role: 'redo', label: m.redo },
        { type: 'separator' },
        { role: 'cut', label: m.cut },
        { role: 'copy', label: m.copy },
        { role: 'paste', label: m.paste },
        { role: 'selectAll', label: m.selectAll },
      ],
    },
    {
      label: m.view,
      submenu: [
        { label: m.fit, click: () => sendMenu('fit') },
        { label: m.theme, accelerator: 'CmdOrCtrl+Shift+L', click: () => sendMenu('toggle-theme') },
        { type: 'separator' },
        { role: 'resetZoom', label: m.zoomReset },
        { role: 'zoomIn', label: m.zoomIn },
        { role: 'zoomOut', label: m.zoomOut },
        { type: 'separator' },
        { role: 'togglefullscreen', label: m.fullscreen },
        { role: 'toggleDevTools', label: m.devtools },
      ],
    },
    ...(isMac ? [{
      label: m.window,
      submenu: [
        { role: 'minimize', label: m.minimize },
        { role: 'zoom', label: m.zoom },
        { type: 'separator' },
        { role: 'front', label: m.front },
      ],
    }] : []),
    {
      label: m.help,
      submenu: [
        { label: m.about, click: () => sendMenu('about') },
        { type: 'separator' },
        { label: 'OpenAlex', click: () => openExternal('https://openalex.org') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------- window
let mainWindow = null;

function createWindow() {
  const state = loadWindowState();
  const dark = nativeTheme.shouldUseDarkColors;
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: 'Paper Starmap',
    backgroundColor: dark ? '#0b0d14' : '#f4f2ec',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      additionalArguments: [`--starmap-portable=${portable ? '1' : '0'}`],
    },
  });
  mainWindow = win;
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => { if (!env.STARMAP_HIDDEN) win.show(); });
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  wc.on('will-attach-webview', event => event.preventDefault());

  const query = env.STARMAP_MOCK === '1' ? '?mock=1' : '';
  win.loadURL(`${ORIGIN}/index.html${query}`);
  if (env.STARMAP_SMOKE_OUT) runSmokeTest(win);
  return win;
}

// Used by the packaging checks: start, prove the UI rendered, write a report, quit.
function runSmokeTest(win) {
  const out = path.resolve(env.STARMAP_SMOKE_OUT);
  const report = {
    ok: false,
    version: app.getVersion(),
    name: app.getName(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    portable,
    userData: app.getPath('userData'),
    exe: app.getPath('exe'),
  };
  const finish = () => {
    try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(report, null, 2)); } catch { /* nothing else to do */ }
    app.exit(report.ok ? 0 : 1);
  };
  const timer = setTimeout(() => { report.error = 'timeout'; finish(); }, 25000);
  win.webContents.once('did-fail-load', (_e, code, desc) => { clearTimeout(timer); report.error = `did-fail-load ${code} ${desc}`; finish(); });
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      try {
        const dom = await win.webContents.executeJavaScript(`({
          title: document.title,
          view: document.querySelector('.app') ? document.querySelector('.app').dataset.view : null,
          heading: document.querySelector('h1') ? document.querySelector('h1').textContent : null,
          bridge: typeof window.desktop === 'object' && window.desktop !== null,
          lang: document.documentElement.lang,
        })`);
        Object.assign(report, dom);
        report.ok = Boolean(dom.view && dom.bridge);
      } catch (err) {
        report.error = String(err && err.message ? err.message : err);
      }
      clearTimeout(timer);
      finish();
    }, 1500);
  });
}

// ---------------------------------------------------------------------------- IPC
const SAVE_FILTERS = {
  bib: { name: 'BibTeX', extensions: ['bib'] },
  ris: { name: 'RIS', extensions: ['ris'] },
  csv: { name: 'CSV', extensions: ['csv'] },
  json: { name: 'Starmap', extensions: ['json'] },
  svg: { name: 'SVG', extensions: ['svg'] },
  png: { name: 'PNG', extensions: ['png'] },
};
let lastSaveDir = null;

ipcMain.handle('desktop:save-file', async (event, payload) => {
  if (!trustedSender(event) || !payload || typeof payload !== 'object') return { saved: false };
  const name = path.basename(String(payload.name || 'starmap.txt')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 180) || 'starmap.txt';
  const ext = path.extname(name).slice(1).toLowerCase();
  if (!SAVE_FILTERS[ext]) return { saved: false };
  let data;
  if (typeof payload.text === 'string') data = Buffer.from(payload.text, 'utf8');
  else if (payload.bytes instanceof ArrayBuffer) data = Buffer.from(payload.bytes);
  else if (ArrayBuffer.isView(payload.bytes)) data = Buffer.from(payload.bytes.buffer, payload.bytes.byteOffset, payload.bytes.byteLength);
  else return { saved: false };
  if (data.length > 200 * 1024 * 1024) return { saved: false };

  // Automated tests cannot click through a native dialog: they name a folder to save into instead.
  if (env.STARMAP_SAVE_DIR) {
    try {
      const target = path.join(path.resolve(env.STARMAP_SAVE_DIR), name);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      await fs.promises.writeFile(target, data);
      return { saved: true, name };
    } catch (err) {
      return { saved: false, error: String(err && err.message ? err.message : err) };
    }
  }

  const dir = lastSaveDir && fs.existsSync(lastSaveDir) ? lastSaveDir : app.getPath('documents');
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(dir, name),
    filters: [SAVE_FILTERS[ext]],
  });
  if (result.canceled || !result.filePath) return { saved: false };
  try {
    await fs.promises.writeFile(result.filePath, data);
    lastSaveDir = path.dirname(result.filePath);
    return { saved: true, name: path.basename(result.filePath) };
  } catch (err) {
    return { saved: false, error: String(err && err.message ? err.message : err) };
  }
});

// --- AI reading guide ---------------------------------------------------------------------------
const aiJobs = new Map();
const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

ipcMain.handle('desktop:ai-guide', async (event, payload) => {
  if (!trustedSender(event) || !payload || typeof payload !== 'object') return { ok: false, code: 'AI_ERROR', message: 'Bad request' };
  const requestId = clip(String(payload.requestId || ''), 64);
  const p = payload.paper && typeof payload.paper === 'object' ? payload.paper : {};
  const o = payload.origin && typeof payload.origin === 'object' ? payload.origin : null;
  const paper = {
    id: clip(p.id, 200), title: clip(p.title, 1000), venue: clip(p.venue, 400), abstract: clip(p.abstract, 12000),
    year: Number.isInteger(p.year) ? p.year : null,
    authors: Array.isArray(p.authors) ? p.authors.slice(0, 20).map(a => clip(a, 200)).filter(Boolean) : [],
  };
  if (!requestId || !paper.title) return { ok: false, code: 'AI_ERROR', message: 'Bad request' };
  const origin = o ? { id: clip(o.id, 200), title: clip(o.title, 1000), abstract: clip(o.abstract, 12000) } : null;
  let fullTextUrl;
  if (payload.readFullText && typeof payload.fullTextUrl === 'string') {
    try { const u = new URL(payload.fullTextUrl); if (u.protocol === 'https:' || u.protocol === 'http:') fullTextUrl = u.href.slice(0, 2000); } catch { /* ignore */ }
  }
  const controller = new AbortController();
  aiJobs.set(requestId, controller);
  try {
    const result = await writeGuide({
      apiKey: clip(payload.apiKey, 400).trim() || undefined,
      lang: payload.lang === 'zh-TW' ? 'zh-TW' : 'en',
      paper, origin, fullTextUrl,
      signal: controller.signal,
      onText: delta => { if (!event.sender.isDestroyed()) event.sender.send('desktop:ai-delta', { requestId, delta: String(delta) }); },
    });
    return { ok: true, text: result.text, model: result.model, truncated: Boolean(result.truncated) };
  } catch (err) {
    return { ok: false, ...describeAiError(err, controller.signal) };
  } finally {
    aiJobs.delete(requestId);
  }
});

ipcMain.on('desktop:ai-cancel', (event, requestId) => {
  if (trustedSender(event)) aiJobs.get(String(requestId))?.abort();
});

ipcMain.on('desktop:set-language', (event, lang) => {
  if (!trustedSender(event)) return;
  const next = lang === 'zh-TW' ? 'zh-TW' : 'en';
  if (next !== menuLang) { menuLang = next; buildMenu(); }
});

ipcMain.on('desktop:set-theme', (event, theme) => {
  if (!trustedSender(event)) return;
  nativeTheme.themeSource = theme === 'dark' || theme === 'light' ? theme : 'system';
});

// ---------------------------------------------------------------------------- lifecycle
app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', event => event.preventDefault());
});

app.whenReady().then(() => {
  if (!gotLock) return;
  protocol.handle('app', serveAppFile);

  const ses = session.defaultSession;
  // The app needs no device permissions; copying text to the clipboard is the only exception.
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write');
  // Files are saved through the "save file" dialog above, never as browser downloads.
  ses.on('will-download', event => event.preventDefault());

  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
