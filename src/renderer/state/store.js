// Global UI state, held in signals. Components read `.value` and re-render automatically.
import { signal, computed, effect } from '@preact/signals';
import { desktop } from '../lib/desktop.js';

const SETTINGS_KEY = 'starmap.settings';

const DEFAULT_SETTINGS = {
  lang: null,            // 'zh-TW' | 'en' (null = follow the system on first run)
  theme: 'light',        // 'light' | 'dark' | 'system'
  openalexKey: '',       // the user's own OpenAlex API key (optional)
  graphSize: 40,
  includeRecent: true,
  claudeKey: '',         // Anthropic API key for the optional AI reading guide
  aiFullText: false,     // let the AI fetch the open-access full text   // keep part of each map for papers of the last four years
  showLabels: true,
  showHelpOnFirstGraph: true,
};

function detectLang() {
  return (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh-TW' : 'en';
}

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch { saved = {}; }
  const merged = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (saved[key] !== undefined && typeof saved[key] === typeof DEFAULT_SETTINGS[key]) merged[key] = saved[key];
  }
  if (saved.lang === 'zh-TW' || saved.lang === 'en') merged.lang = saved.lang; else merged.lang = detectLang();
  if (!['system', 'light', 'dark'].includes(merged.theme)) merged.theme = 'light';
  merged.graphSize = Math.min(80, Math.max(15, Math.round(Number(merged.graphSize) || 40)));
  return merged;
}

export const settings = signal(loadSettings());

export function updateSettings(patch) {
  settings.value = { ...settings.value, ...patch };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings.value)); } catch { /* storage unavailable: keep in memory */ }
}

// --- theme & language ---------------------------------------------------------
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const systemDark = signal(darkQuery.matches);
darkQuery.addEventListener('change', e => { systemDark.value = e.matches; });

export const theme = computed(() => {
  const t = settings.value.theme;
  return t === 'light' || t === 'dark' ? t : (systemDark.value ? 'dark' : 'light');
});
export const lang = computed(() => settings.value.lang);

effect(() => { document.documentElement.dataset.theme = theme.value; });
effect(() => { document.documentElement.lang = lang.value === 'zh-TW' ? 'zh-Hant-TW' : 'en'; });
// Keep the native window chrome (title bar, menu language) in step with the app.
effect(() => { desktop?.setTheme(settings.value.theme); });
effect(() => { desktop?.setLanguage(lang.value); });

// --- navigation -----------------------------------------------------------------
/** 'home' | 'search' | 'building' | 'graph' */
export const view = signal('home');
export const query = signal('');

/** mode: 'quick' (free title lookup) or 'deep' (full-text search) */
export const searchState = signal({ status: 'idle', query: '', results: [], mode: 'quick', error: null });

/** The data source's usage allowance as last reported: {remaining, limit, resetSeconds, at} or null. */
export const budget = signal(null);

/** status: 'idle' | 'running' | 'error' */
export const buildState = signal({ status: 'idle', origins: [], progress: null, error: null });

// --- the open graph -------------------------------------------------------------
export const graph = signal(null);
/** 'graph' | 'prior' | 'derivative' | 'list' */
export const tab = signal('graph');
export const selectedId = signal(null);
export const hoveredId = signal(null);
/** A prior/derivative entry being inspected: its linked graph papers are highlighted. */
export const focusLinks = signal(null);

export const EMPTY_FILTERS = { text: '', yearMin: null, yearMax: null, minCitations: 0, oaOnly: false };
export const filters = signal({ ...EMPTY_FILTERS });
export const listSort = signal({ key: 'similarity', dir: 'desc' });

export const leftOpen = signal(false);   // narrow layouts: list drawer
export const rightOpen = signal(false);  // narrow layouts: details sheet

export const dialog = signal(null);      // null | 'settings' | 'about' | 'history' | 'help'
export const library = signal([]);       // saved graph summaries, newest first

/** The AI reading guide being written: {paperId, requestId, status: 'running'|'error', text, error} */
export const guide = signal(null);
/** Bumped whenever a guide is saved into the open graph, so the details pane re-reads it. */
export const notesVersion = signal(0);

// --- toasts ---------------------------------------------------------------------
export const toasts = signal([]);
let toastSeq = 0;
export function toast(message, { kind = 'info', ms = 4200 } = {}) {
  const id = ++toastSeq;
  toasts.value = [...toasts.value, { id, message, kind }].slice(-3); // never stack more than three
  if (ms > 0) setTimeout(() => dismissToast(id), ms);
  return id;
}
export function dismissToast(id) {
  toasts.value = toasts.value.filter(t => t.id !== id);
}

// --- derived ---------------------------------------------------------------------
export const nodeById = computed(() => {
  const map = new Map();
  for (const n of graph.value?.nodes || []) map.set(n.id, n);
  return map;
});

/** Any paper known to the open graph (node, prior work or derivative work) by id. */
export const paperById = computed(() => {
  const map = new Map();
  const g = graph.value;
  if (!g) return map;
  for (const r of g.prior || []) map.set(r.paper.id, r.paper);
  for (const r of g.derivative || []) map.set(r.paper.id, r.paper);
  for (const n of g.nodes) map.set(n.id, n);
  return map;
});

export const filtersActive = computed(() => {
  const f = filters.value;
  return Boolean(f.text.trim() || f.yearMin !== null || f.yearMax !== null || f.minCitations > 0 || f.oaOnly);
});

export function matchesFilters(paper, f) {
  if (f.oaOnly && !paper.oaUrl) return false;
  if (f.minCitations > 0 && (paper.citedByCount || 0) < f.minCitations) return false;
  if (f.yearMin !== null && (paper.year === null || paper.year === undefined || paper.year < f.yearMin)) return false;
  if (f.yearMax !== null && (paper.year === null || paper.year === undefined || paper.year > f.yearMax)) return false;
  const text = f.text.trim().toLowerCase();
  if (text) {
    const hay = `${paper.title || ''}\n${(paper.authors || []).map(a => a.name).join(' ')}\n${paper.venue || ''}\n${paper.abstract || ''}`.toLowerCase();
    for (const word of text.split(/\s+/)) if (!hay.includes(word)) return false;
  }
  return true;
}

/** Ids of graph nodes hidden by the current filters (origins always stay visible). */
export const dimmedIds = computed(() => {
  const out = new Set();
  if (!filtersActive.value) return out;
  const f = filters.value;
  for (const n of graph.value?.nodes || []) if (!n.isOrigin && !matchesFilters(n, f)) out.add(n.id);
  return out;
});

export const yearExtent = computed(() => {
  const years = (graph.value?.nodes || []).map(n => n.year).filter(y => Number.isFinite(y));
  return years.length ? [Math.min(...years), Math.max(...years)] : [null, null];
});
