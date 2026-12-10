// Validation for starmap files and saved graphs. A file can come from anywhere, so every field
// is checked and copied explicitly - nothing unexpected reaches the UI.

const str = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : v === null || v === undefined ? null : String(v).slice(0, max));
const num = (v, fallback = null) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const int = (v, fallback = null) => { const n = num(v, null); return n === null ? fallback : Math.round(n); };

function cleanPaper(p) {
  if (!p || typeof p !== 'object') return null;
  const id = str(p.id, 200);
  if (!id) return null;
  const year = int(p.year);
  return {
    id,
    source: str(p.source, 40) || 'unknown',
    doi: str(p.doi, 300),
    title: str(p.title, 1000) || '',
    authors: Array.isArray(p.authors) ? p.authors.slice(0, 400).map(a => ({ name: str(a?.name, 200) || '' })).filter(a => a.name) : [],
    year: year !== null && year > 1000 && year < 2200 ? year : null,
    date: str(p.date, 40),
    venue: str(p.venue, 400),
    type: str(p.type, 60),
    citedByCount: Math.max(0, int(p.citedByCount, 0)),
    referenceCount: Math.max(0, int(p.referenceCount, 0)),
    abstract: str(p.abstract, 20000),
    tldr: str(p.tldr, 4000),
    oaUrl: str(p.oaUrl, 2000),
    url: str(p.url, 2000),
    externalIds: p.externalIds && typeof p.externalIds === 'object'
      ? Object.fromEntries(Object.entries(p.externalIds).slice(0, 12).map(([k, v]) => [String(k).slice(0, 30), str(v, 300)]))
      : {},
  };
}

function cleanRelated(list, nodeIds) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const r of list.slice(0, 200)) {
    const paper = cleanPaper(r?.paper);
    if (!paper) continue;
    const links = Array.isArray(r.links) ? [...new Set(r.links.map(x => String(x)).filter(id => nodeIds.has(id)))] : [];
    out.push({ paper, count: Math.max(links.length, int(r.count, links.length)), links, inGraph: nodeIds.has(paper.id) });
  }
  return out;
}

/** AI reading guides saved with the map: {paperId: {text, model, lang, at}}. */
function cleanNotes(notes) {
  const out = {};
  if (!notes || typeof notes !== 'object') return out;
  for (const [id, note] of Object.entries(notes).slice(0, 400)) {
    const text = str(note?.text, 8000);
    if (!text) continue;
    out[String(id).slice(0, 200)] = { text, model: str(note.model, 80) || '', lang: note.lang === 'zh-TW' ? 'zh-TW' : 'en', at: str(note.at, 40) || '' };
  }
  return out;
}

/**
 * @param {unknown} input a graph object, or a starmap file ({format: 'paper-starmap', graph})
 * @returns a clean graph object
 * @throws {Error} when the input is not a usable graph
 */
export function sanitizeGraph(input) {
  const raw = input && typeof input === 'object' && input.graph && typeof input.graph === 'object' ? input.graph : input;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes) || !raw.nodes.length || raw.nodes.length > 600) {
    throw new Error('not a starmap');
  }
  const nodes = [];
  const seen = new Set();
  for (const n of raw.nodes) {
    const paper = cleanPaper(n);
    if (!paper || seen.has(paper.id)) continue;
    seen.add(paper.id);
    const parts = n.parts && typeof n.parts === 'object' ? n.parts : {};
    const node = {
      ...paper,
      isOrigin: Boolean(n.isOrigin),
      similarity: Math.min(1, Math.max(0, num(n.similarity, 0))),
      parts: {
        coupling: Math.min(1, Math.max(0, num(parts.coupling, 0))),
        cocitation: Math.min(1, Math.max(0, num(parts.cocitation, 0))),
        direct: num(parts.direct, 0) ? 1 : 0,
      },
    };
    if (num(n.x) !== null && num(n.y) !== null) { node.x = n.x; node.y = n.y; }
    nodes.push(node);
  }
  if (!nodes.length) throw new Error('not a starmap');
  if (!nodes.some(n => n.isOrigin)) nodes[0].isOrigin = true;

  const edges = [];
  const edgeSeen = new Set();
  for (const e of Array.isArray(raw.edges) ? raw.edges.slice(0, 20000) : []) {
    const s = String(e?.source ?? ''), t = String(e?.target ?? '');
    const w = num(e?.weight, null);
    if (!seen.has(s) || !seen.has(t) || s === t || w === null || w <= 0) continue;
    const key = s < t ? `${s}|${t}` : `${t}|${s}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    edges.push({ source: s, target: t, weight: w });
  }

  const origins = nodes.filter(n => n.isOrigin).map(n => n.id);
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const createdAt = str(raw.createdAt, 40);
  return {
    schema: 1,
    id: str(raw.id, 300) || `file-${origins.join('+')}-${Date.now()}`,
    provider: str(raw.provider, 40) || 'unknown',
    createdAt: createdAt && !Number.isNaN(Date.parse(createdAt)) ? createdAt : new Date().toISOString(),
    params: { size: int(raw.params?.size, nodes.length) },
    origins,
    nodes,
    edges,
    notes: cleanNotes(raw.notes),
    prior: cleanRelated(raw.prior, seen),
    derivative: cleanRelated(raw.derivative, seen),
    stats: {
      requests: Math.max(0, int(stats.requests, 0)),
      corpusSize: Math.max(0, int(stats.corpusSize, 0)),
      candidates: Math.max(0, int(stats.candidates, 0)),
      elapsedMs: Math.max(0, int(stats.elapsedMs, 0)),
    },
  };
}

export function graphToFile(graph) {
  return JSON.stringify({ format: 'paper-starmap', version: 1, graph });
}

/** A plain paper record (no graph-only fields) suitable for handing back to the data layer. */
export function toPlainPaper(node) {
  return cleanPaper(node);
}
