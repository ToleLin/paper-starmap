// Everything the UI can *do*: search, build, open, save, export.
import { batch } from '@preact/signals';
import { createClient, parseIdentifier, describeError, StarmapError, toBibtex, toRis, toCsv } from '../../core/index.js';
import * as S from './store.js';
import * as db from './db.js';
import { t } from '../i18n/index.js';
import { saveFile, copyText, pickTextFile } from '../lib/download.js';
import { slug } from '../lib/format.js';
import { sanitizeGraph, graphToFile, toPlainPaper } from '../lib/graphfile.js';
import { renderOffscreen } from '../graph/offscreen.js';
import { desktop } from '../lib/desktop.js';

const params = new URLSearchParams(window.location.search);
/** Test mode: synthetic data, no network. */
export const MOCK = params.get('mock') === '1';

let sharedClient = null;
let sharedKey = null;

/** One client per API key, so request pacing and the usage budget are tracked in one place. */
export function makeClient() {
  const key = MOCK ? '(mock)' : S.settings.value.openalexKey.trim();
  if (!sharedClient || sharedKey !== key) {
    sharedClient = MOCK
      ? createClient({ provider: 'mock', delay: Number(params.get('delay') || 120) })
      : createClient({ provider: 'openalex', apiKey: key || undefined });
    sharedKey = key;
  }
  return sharedClient;
}

function noteBudget() {
  const b = sharedClient?.budget?.();
  if (b) S.budget.value = { ...b };
}

const isAbort = err => err?.name === 'AbortError' || err?.code === 'ABORTED';

export function errorText(err) {
  const e = describeError(err);
  const detail = e.status ? `HTTP ${e.status}` : (e.message || e.code);
  const key = `errors.${e.code}`;
  const text = t(key, { detail });
  return text === key ? t('errors.generic', { detail }) : text;
}

// ---------------------------------------------------------------------------------- search
let searchCtl = null;

export async function submitQuery(text) {
  const q = String(text ?? '').trim();
  S.query.value = q;
  if (!q) { S.toast(t('errors.BAD_INPUT'), { kind: 'warn' }); return; }
  const id = parseIdentifier(q);
  if (id.kind !== 'text') { await startBuild([id]); return; }
  await runSearch(q);
}

async function runSearch(q, { deep = false } = {}) {
  searchCtl?.abort();
  const ctl = searchCtl = new AbortController();
  S.searchState.value = { status: 'loading', query: q, results: [], mode: deep ? 'deep' : 'quick', error: null };
  S.view.value = 'search';
  try {
    const found = await makeClient().search(q, { limit: 12, deep, signal: ctl.signal });
    if (ctl.signal.aborted) return;
    S.searchState.value = { status: 'done', query: q, results: found.papers, mode: found.mode, error: null };
  } catch (err) {
    if (ctl.signal.aborted || isAbort(err)) return;
    S.searchState.value = { status: 'error', query: q, results: [], mode: deep ? 'deep' : 'quick', error: describeError(err) };
  } finally {
    noteBudget();
  }
}

export function retrySearch() {
  const s = S.searchState.value;
  return runSearch(s.query, { deep: s.mode === 'deep' });
}

/** The thorough (and costlier) full-text search, for when the quick title lookup misses. */
export function deepSearch() {
  return runSearch(S.searchState.value.query, { deep: true });
}

// ---------------------------------------------------------------------------------- build
let buildCtl = null;
const idleBuild = () => ({ status: 'idle', origins: [], inputs: [], progress: null, error: null, from: 'home' });

const isPaper = o => Boolean(o && typeof o === 'object' && typeof o.id === 'string' && typeof o.title === 'string');

/**
 * @param {Array<object>} inputs papers, or parsed identifiers ({kind, value, raw})
 */
export async function startBuild(inputs) {
  buildCtl?.abort();
  searchCtl?.abort();
  const ctl = buildCtl = new AbortController();
  const display = inputs.map(o => (isPaper(o) ? { title: o.title, year: o.year ?? null, authors: o.authors || [] } : { title: o.raw || o.value || '', year: null, authors: [], pending: true }));
  const from = S.view.value === 'building' ? (S.buildState.value.from || 'home') : S.view.value;
  S.buildState.value = { status: 'running', origins: display, inputs, progress: { phase: 'origin', step: 0, steps: 7, requests: 0, papers: 0 }, error: null, from };
  S.view.value = 'building';
  S.dialog.value = null;
  try {
    const client = makeClient();
    const resolved = [];
    for (const input of inputs) {
      if (isPaper(input)) { resolved.push(toPlainPaper(input)); continue; }
      const paper = await client.resolve(input, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      if (!paper) throw new StarmapError('NOT_FOUND', `Not found: ${input.raw || input.value}`);
      resolved.push(paper);
    }
    S.buildState.value = { ...S.buildState.value, origins: resolved.map(p => ({ title: p.title, year: p.year ?? null, authors: p.authors || [] })) };
    const result = await client.buildGraph({
      origins: resolved,
      size: S.settings.value.graphSize,
      recentShare: S.settings.value.includeRecent ? 0.3 : 0,
      signal: ctl.signal,
      onProgress: progress => {
        if (!ctl.signal.aborted && buildCtl === ctl) S.buildState.value = { ...S.buildState.value, progress };
      },
    });
    if (ctl.signal.aborted) return;
    await showGraph(sanitizeGraph(result), { save: true });
  } catch (err) {
    if (ctl.signal.aborted || isAbort(err)) return;
    if (__DEV__) console.error(err);
    S.buildState.value = { ...S.buildState.value, status: 'error', error: describeError(err) };
  } finally {
    noteBudget();
    if (buildCtl === ctl && S.buildState.value.status !== 'error') buildCtl = null;
  }
}

export function cancelBuild() {
  buildCtl?.abort();
  buildCtl = null;
  const from = S.buildState.value.from;
  S.buildState.value = idleBuild();
  if (from === 'graph' && S.graph.value) S.view.value = 'graph';
  else if (from === 'search' && S.searchState.value.status !== 'idle') S.view.value = 'search';
  else S.view.value = 'home';
}

export function retryBuild() {
  return startBuild(S.buildState.value.inputs);
}

export function buildFromPaper(paper) {
  return startBuild([paper]);
}

export function addOrigin(paper) {
  const g = S.graph.value;
  const current = g ? g.nodes.filter(n => n.isOrigin) : [];
  if (current.some(o => o.id === paper.id)) return undefined;
  return startBuild([...current, paper]);
}

export function rebuildCurrent() {
  const g = S.graph.value;
  if (!g) return undefined;
  return startBuild(g.nodes.filter(n => n.isOrigin));
}

// ---------------------------------------------------------------------------------- graphs
/** Ids of graphs that live in the history. Only those are written back when their layout or notes change;
 *  a graph that was merely opened (the bundled sample) stays out of the history. */
const persisted = new Set();

export async function refreshLibrary() {
  S.library.value = await db.listGraphs();
}

export async function showGraph(g, { save = false } = {}) {
  batch(() => {
    S.graph.value = g;
    S.tab.value = 'graph';
    S.selectedId.value = g.origins[0] ?? null;
    S.hoveredId.value = null;
    S.focusLinks.value = null;
    S.filters.value = { ...S.EMPTY_FILTERS };
    S.listSort.value = { key: 'similarity', dir: 'desc' };
    S.leftOpen.value = false;
    S.rightOpen.value = false;
    S.dialog.value = null;
    S.buildState.value = idleBuild();
    S.view.value = 'graph';
  });
  if (save) {
    await db.saveGraph(g);
    persisted.add(g.id);
    await refreshLibrary();
  }
}

export async function openSavedGraph(id) {
  const stored = await db.loadGraph(id);
  if (!stored) {
    S.toast(t('errors.BAD_FILE'), { kind: 'error' });
    await refreshLibrary();
    return;
  }
  try {
    persisted.add(id);
    await showGraph(sanitizeGraph(stored));
  } catch {
    S.toast(t('errors.BAD_FILE'), { kind: 'error' });
  }
}

export async function deleteSavedGraph(id) {
  persisted.delete(id);
  await db.deleteGraph(id);
  await refreshLibrary();
  if (S.graph.value?.id === id && S.view.value !== 'graph') S.graph.value = null;
  S.toast(t('history.deleted'));
}

export async function clearLibrary() {
  persisted.clear();
  await db.clearGraphs();
  await refreshLibrary();
  S.toast(t('history.cleared'));
}

/** Remembers node positions (after the layout settles or the user drags a node). */
let layoutTimer = null;
export function rememberLayout(graphId, positions) {
  const g = S.graph.peek();
  if (!g || g.id !== graphId) return;
  for (const n of g.nodes) {
    const p = positions[n.id];
    if (p) { n.x = p[0]; n.y = p[1]; }
  }
  clearTimeout(layoutTimer);
  if (!persisted.has(g.id)) return;
  layoutTimer = setTimeout(() => { db.saveGraph(g).then(refreshLibrary).catch(() => {}); }, 600);
}

export async function openGraphFile() {
  const file = await pickTextFile('.json,application/json');
  if (!file) return;
  await openGraphText(file.text);
}

export async function openGraphText(text) {
  try {
    const g = sanitizeGraph(JSON.parse(text));
    await showGraph(g, { save: true });
  } catch {
    S.toast(t('errors.BAD_FILE'), { kind: 'error' });
  }
}

export async function openSample() {
  try {
    const res = await fetch('samples/sample.starmap.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await showGraph(sanitizeGraph(await res.json()));
  } catch (err) {
    S.toast(errorText(err), { kind: 'error' });
  }
}

// ---------------------------------------------------------------------------------- selection
export function selectPaper(id) {
  batch(() => {
    S.selectedId.value = id || null;
    if (id) { S.rightOpen.value = true; S.leftOpen.value = false; }
  });
}

// ---------------------------------------------------------------------------------- AI reading guide
let guideSeq = 0;
let offGuideDelta = null;

export const guideAvailable = Boolean(desktop?.aiGuide);

export async function requestGuide(paper) {
  const g = S.graph.value;
  if (!desktop?.aiGuide || !g || !paper) return;
  cancelGuide();
  const requestId = `guide-${Date.now()}-${++guideSeq}`;
  const s = S.settings.value;
  const origin = g.nodes.find(n => n.isOrigin);
  S.guide.value = { paperId: paper.id, requestId, status: 'running', text: '', error: null };
  offGuideDelta = desktop.onAiDelta(({ requestId: rid, delta }) => {
    const cur = S.guide.value;
    if (cur && cur.requestId === rid && cur.status === 'running') S.guide.value = { ...cur, text: cur.text + delta };
  });
  let result;
  try {
    result = await desktop.aiGuide({
      requestId,
      apiKey: s.claudeKey,
      lang: s.lang,
      paper: { id: paper.id, title: paper.title, authors: (paper.authors || []).map(a => a.name), year: paper.year, venue: paper.venue || '', abstract: paper.abstract || '' },
      origin: origin ? { id: origin.id, title: origin.title, abstract: origin.abstract || '' } : null,
      readFullText: Boolean(s.aiFullText && paper.oaUrl),
      fullTextUrl: paper.oaUrl || '',
    });
  } catch (err) {
    result = { ok: false, code: 'AI_ERROR', message: String(err?.message || err) };
  }
  const cur = S.guide.value;
  if (!cur || cur.requestId !== requestId) return; // superseded or cancelled
  offGuideDelta?.();
  offGuideDelta = null;
  if (result?.ok) {
    const live = S.graph.peek();
    if (live && live.id === g.id) {
      live.notes = { ...(live.notes || {}), [paper.id]: { text: result.text, model: result.model || '', lang: s.lang, at: new Date().toISOString() } };
      if (persisted.has(live.id)) db.saveGraph(live).catch(() => {});
    }
    batch(() => { S.guide.value = null; S.notesVersion.value += 1; });
  } else if (result?.code === 'ABORTED') {
    S.guide.value = null;
  } else {
    S.guide.value = { ...cur, status: 'error', error: { code: result?.code || 'AI_ERROR', message: result?.message || '', status: result?.status } };
  }
}

export function cancelGuide() {
  const cur = S.guide.value;
  if (cur?.status === 'running') desktop?.aiCancel(cur.requestId);
  offGuideDelta?.();
  offGuideDelta = null;
  S.guide.value = null;
}

export function clearSelection() {
  batch(() => {
    S.selectedId.value = null;
    S.focusLinks.value = null;
    S.rightOpen.value = false;
  });
}

export function setTab(next) {
  batch(() => {
    S.tab.value = next;
    S.focusLinks.value = null;
    S.hoveredId.value = null;
  });
}

export function goHome() {
  searchCtl?.abort();
  S.view.value = 'home';
  refreshLibrary();
}

// ---------------------------------------------------------------------------------- export
function exportBase() {
  const g = S.graph.value;
  const origin = g?.nodes.find(n => n.isOrigin);
  const first = slug(origin?.title || 'starmap', 40);
  return origin?.year ? `${first}-${origin.year}` : first;
}

function exportNodes(scope) {
  const g = S.graph.value;
  if (!g) return [];
  const dim = S.dimmedIds.value;
  const nodes = scope === 'filtered' ? g.nodes.filter(n => !dim.has(n.id)) : g.nodes;
  return [...nodes].sort((a, b) => (b.isOrigin - a.isOrigin) || (b.similarity - a.similarity));
}

export async function exportAs(format, scope = 'all') {
  const g = S.graph.value;
  if (!g) return;
  const base = exportBase();
  try {
    let result;
    if (format === 'bibtex') result = await saveFile({ name: `${base}.bib`, text: toBibtex(exportNodes(scope)), mime: 'application/x-bibtex' });
    else if (format === 'ris') result = await saveFile({ name: `${base}.ris`, text: toRis(exportNodes(scope)), mime: 'application/x-research-info-systems' });
    else if (format === 'csv') result = await saveFile({ name: `${base}.csv`, text: toCsv(exportNodes(scope)), mime: 'text/csv' });
    else if (format === 'file') result = await saveFile({ name: `${base}.starmap.json`, text: graphToFile(g), mime: 'application/json' });
    else if (format === 'svg' || format === 'png') {
      const origin = g.nodes.find(n => n.isOrigin);
      const options = {
        title: origin ? `${origin.title}${origin.year ? ` (${origin.year})` : ''}` : '',
        footer: `${t('app.name')} · ${t('graph.legend.size')} · ${t('graph.legend.link')}`,
      };
      const off = renderOffscreen(g, { theme: S.theme.value, dimmed: scope === 'filtered' ? S.dimmedIds.value : new Set() });
      try {
        if (format === 'svg') result = await saveFile({ name: `${base}.svg`, text: off.toSvgString(options).svg, mime: 'image/svg+xml' });
        else result = await saveFile({ name: `${base}.png`, blob: await off.toPngBlob(options, 2) });
      } finally {
        off.dispose();
      }
    } else {
      return;
    }
    if (result?.error) throw new Error(result.error);
    // In the desktop app the user may cancel the "Save as" dialog: then nothing was exported.
    if (result?.saved) S.toast(t('export.done', { name: result.name || '' }), { kind: 'success' });
  } catch (err) {
    S.toast(t('export.failed', { detail: String(err?.message || err) }), { kind: 'error' });
  }
}

export async function copyBibtex(paper) {
  const ok = await copyText(toBibtex([paper]));
  S.toast(ok ? t('paper.copied') : t('paper.copyFailed'), { kind: ok ? 'success' : 'error' });
}
