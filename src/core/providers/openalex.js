// Data access for OpenAlex (https://openalex.org, CC0 data).
//
// Cost model that shapes this file (credits per request, checked live in December 2026):
//   0  single work by OpenAlex id / doi: / pmid: / pmcid:, and /autocomplete/works
//   1  any list or filter call (up to 200 works per page)
//   10 full-text search (search=)
// Without a key a network shares 1,000 credits per day, so searching goes through the free
// autocomplete endpoint first and the graph builder uses as few list calls as it can.
import { createHttp } from '../http.js';
import { StarmapError } from '../errors.js';
import { arxivDoi } from '../ids.js';

const API = 'https://api.openalex.org';
const S2_API = 'https://api.semanticscholar.org/graph/v1';

export const LIGHT_FIELDS = 'id,display_name,publication_year,cited_by_count,referenced_works,type';
const FULL_FIELDS = 'id,doi,display_name,publication_year,publication_date,type,cited_by_count,referenced_works_count,referenced_works,authorships,primary_location,best_oa_location,open_access,ids,abstract_inverted_index';
const SEARCH_FIELDS = 'id,doi,display_name,publication_year,publication_date,type,cited_by_count,referenced_works_count,authorships,primary_location,best_oa_location,open_access,ids';

export const shortId = value => {
  const text = String(value ?? '');
  const i = text.lastIndexOf('/');
  return (i >= 0 ? text.slice(i + 1) : text).toUpperCase();
};

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'", '&nbsp;': ' ' };

/** Titles and names sometimes carry markup such as <i> or <sub>; keep the text only. */
export function cleanText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/<\/?[a-zA-Z][^<>]{0,60}>/g, '')
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, m => ENTITIES[m])
    .replace(/\s+/g, ' ')
    .trim();
}

/** OpenAlex ships abstracts as {word: [positions]}; put the words back in order. */
export function abstractFromIndex(index) {
  if (!index || typeof index !== 'object') return null;
  const words = [];
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const p of positions) if (Number.isInteger(p) && p >= 0 && p < 12000) words[p] = word;
  }
  const text = cleanText(words.filter(w => w !== undefined).join(' '));
  return text ? text.slice(0, 12000) : null;
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with', 'de', 'la', 'et', 'und', 'der', 'di']);

function venueName(location) {
  let display = cleanText(location?.source?.display_name);
  if (!display) return cleanText(location?.raw_source_name).slice(0, 160) || null;
  const halves = display.split(' - ');
  if (halves.length === 2 && halves[0] === halves[1]) display = halves[0];
  // Some sources are stored in all-lowercase ("neural information processing systems"): give
  // them title case rather than showing them as if they were unfinished.
  if (display === display.toLowerCase() && /[a-z]/.test(display)) {
    return display.split(' ').map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(' ');
  }
  return display;
}

/** Converts an OpenAlex work object into the app's paper record. */
export function toPaper(work) {
  if (!work || typeof work !== 'object' || !work.id) return null;
  const id = shortId(work.id);
  const doi = work.doi ? String(work.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase() : null;
  const references = Array.isArray(work.referenced_works) ? [...new Set(work.referenced_works.map(shortId))].filter(r => r !== id) : null;
  const ids = work.ids && typeof work.ids === 'object' ? work.ids : {};
  const pmid = ids.pmid ? String(ids.pmid).match(/(\d+)\/?$/)?.[1] || null : null;
  const arxiv = ids.arxiv ? String(ids.arxiv).replace(/^https?:\/\/arxiv\.org\/abs\//i, '') : null;
  const best = work.best_oa_location || null;
  const oaUrl = best?.pdf_url || work.open_access?.oa_url || (best?.is_oa ? best?.landing_page_url : null) || null;
  const year = Number.isInteger(work.publication_year) ? work.publication_year : null;
  return {
    id,
    source: 'openalex',
    doi,
    title: cleanText(work.display_name ?? work.title),
    authors: Array.isArray(work.authorships)
      ? work.authorships.map(a => ({ name: cleanText(a?.author?.display_name || a?.raw_author_name) })).filter(a => a.name)
      : [],
    year,
    date: work.publication_date ? String(work.publication_date) : null,
    venue: venueName(work.primary_location),
    type: work.type ? String(work.type) : null,
    citedByCount: Number.isFinite(work.cited_by_count) ? work.cited_by_count : 0,
    referenceCount: Number.isFinite(work.referenced_works_count) ? work.referenced_works_count : (references ? references.length : 0),
    references,
    abstract: abstractFromIndex(work.abstract_inverted_index),
    tldr: null,
    oaUrl: oaUrl ? String(oaUrl) : null,
    url: `https://openalex.org/${id}`,
    externalIds: { doi, pmid, arxiv, openalex: id },
  };
}

/** Lower-case letters and digits only: used to recognise the same title in two records. */
export function normTitle(title) {
  return cleanText(title).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

const encodeDoiPath = doi => encodeURIComponent(doi).replace(/%2F/gi, '/');

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * @param {object} [options]
 * @param {string} [options.apiKey]       the user's own OpenAlex key (optional)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(event: object) => void} [options.onActivity]
 */
export function createOpenAlex({ apiKey, fetchImpl, onActivity } = {}) {
  const key = apiKey ? String(apiKey).trim() : '';
  // With a key OpenAlex allows 30 requests/second, without one 10.
  const http = createHttp({ fetchImpl, onActivity, concurrency: key ? 6 : 4, minGapMs: key ? 60 : 125 });
  let perPage = 200; // falls back to 100 the day OpenAlex stops accepting 200

  function url(path, params = {}) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
    if (key) q.set('api_key', key);
    const qs = q.toString();
    return `${API}${path}${qs ? `?${qs}` : ''}`;
  }

  async function getWork(idPath, { signal, fields = FULL_FIELDS } = {}) {
    const body = await http.getJson(url(`/works/${idPath}`, { select: fields }), { signal, allow404: true });
    return body ? toPaper(body) : null;
  }

  /** One list call; retries once with a smaller page if the page size is refused. */
  async function listPage(params, signal) {
    try {
      return await http.getJson(url('/works', { ...params, 'per-page': Math.min(perPage, params['per-page'] || perPage) }), { signal });
    } catch (err) {
      if (err?.status === 400 && perPage > 100 && /per[-_]page/i.test(String(err.message))) {
        perPage = 100;
        return http.getJson(url('/works', { ...params, 'per-page': Math.min(100, params['per-page'] || 100) }), { signal });
      }
      throw err;
    }
  }

  /**
   * Lists works matching a filter. The first page tells how many there are; any further pages
   * are then fetched side by side.
   * @returns {Promise<{papers: object[], total: number}>}
   */
  async function list(filter, { sort, pages = 1, fields = LIGHT_FIELDS, signal, max = Infinity } = {}) {
    const first = await listPage({ filter, sort, page: 1, select: fields }, signal);
    const size = perPage; // listPage may just have lowered it
    const results = Array.isArray(first?.results) ? [...first.results] : [];
    const total = Number(first?.meta?.count) || results.length;
    const lastPage = Math.min(pages, Math.ceil(Math.min(total, 10000) / size), Math.ceil(max / size));
    if (lastPage > 1 && results.length >= size) {
      const rest = await Promise.all(Array.from({ length: lastPage - 1 }, (_, i) => listPage({ filter, sort, page: i + 2, select: fields }, signal)));
      for (const body of rest) if (Array.isArray(body?.results)) results.push(...body.results);
    }
    const papers = [];
    for (const w of results) { const p = toPaper(w); if (p) papers.push(p); }
    return { papers: papers.slice(0, max), total };
  }

  /** Records for specific ids (up to 100 per list call). */
  async function getMany(ids, { signal, fields = LIGHT_FIELDS, batch = 100 } = {}) {
    const unique = [...new Set(ids)].filter(Boolean);
    const groups = chunk(unique, Math.min(100, batch));
    const pages = await Promise.all(groups.map(group => listPage({ filter: `openalex:${group.join('|')}`, select: fields, 'per-page': group.length }, signal)));
    const byId = new Map();
    for (const body of pages) for (const w of body?.results || []) { const p = toPaper(w); if (p) byId.set(p.id, p); }
    return byId;
  }

  const getFull = (ids, opts = {}) => getMany(ids, { ...opts, fields: FULL_FIELDS, batch: 50 });

  /**
   * Works that cite any of `ids` (at most 100 ids per call), most cited or most recent first.
   * `fromYear` restricts them to papers published in that year or later.
   */
  function citersOf(ids, { sort = 'cited', pages = 1, signal, max, fromYear } = {}) {
    const since = Number.isInteger(fromYear) ? `,publication_year:>${fromYear - 1}` : '';
    return list(`cites:${ids.slice(0, 100).join('|')}${since}`, { sort: sort === 'recent' ? 'publication_date:desc' : 'cited_by_count:desc', pages, signal, max });
  }

  /** The works a paper cites, as records (with their own reference lists). */
  function referencesOf(id, { signal, pages = 3 } = {}) {
    return list(`cited_by:${id}`, { pages, signal });
  }

  /** Up to ten semantically nearest works according to OpenAlex. */
  function relatedTo(id, { signal } = {}) {
    return list(`related_to:${id}`, { signal });
  }

  async function autocomplete(query, { signal } = {}) {
    const body = await http.getJson(url('/autocomplete/works', { q: String(query).slice(0, 300) }), { signal });
    return (Array.isArray(body?.results) ? body.results : [])
      .filter(r => r && r.id)
      .map(r => ({ id: shortId(r.id), title: cleanText(r.display_name), hint: cleanText(r.hint), citedByCount: Number(r.cited_by_count) || 0 }));
  }

  /** Keeps one record per title: the most cited one (preprint and published copies often coexist). */
  function dedupeByTitle(papers) {
    const best = new Map();
    const order = [];
    for (const p of papers) {
      const k = normTitle(p.title) || p.id;
      const prev = best.get(k);
      if (!prev) { best.set(k, p); order.push(k); }
      else if ((p.citedByCount || 0) > (prev.citedByCount || 0)) best.set(k, p);
    }
    return order.map(k => best.get(k));
  }

  /**
   * Finds papers for a free-text query.
   * The quick mode costs nothing (title autocomplete + single lookups). `deep` runs a full-text
   * search, which is far more forgiving but costs ten credits.
   * @returns {Promise<{papers: object[], mode: 'quick'|'deep'}>}
   */
  async function search(query, { limit = 12, deep = false, signal } = {}) {
    const q = String(query ?? '').trim();
    if (!q) throw new StarmapError('BAD_INPUT', 'Empty query');
    if (!deep) {
      const hits = await autocomplete(q, { signal });
      if (hits.length) {
        const ids = [...new Set(hits.map(h => h.id))].slice(0, limit);
        const found = await Promise.all(ids.map(id => getWork(id, { signal, fields: SEARCH_FIELDS }).catch(err => { if (err?.code === 'ABORTED') throw err; return null; })));
        const papers = dedupeByTitle(found.filter(Boolean));
        if (papers.length) return { papers, mode: 'quick' };
      }
    }
    const body = await http.getJson(url('/works', { search: q, 'per-page': Math.min(25, limit), select: SEARCH_FIELDS }), { signal });
    const papers = dedupeByTitle((body?.results || []).map(toPaper).filter(Boolean));
    return { papers, mode: 'deep' };
  }

  /** Semantic Scholar ids are mapped to a DOI / arXiv id there, then looked up here. */
  async function resolveViaSemanticScholar(idPath, signal) {
    const s2 = createHttp({ fetchImpl, concurrency: 1, minGapMs: 1100 });
    let body = null;
    try {
      // Without a key Semantic Scholar refuses roughly every second call, so retry patiently.
      body = await s2.getJson(`${S2_API}/paper/${idPath}?fields=externalIds,title`, { signal, allow404: true, retries: 5, rateRetries: 5 });
    } catch (err) {
      if (err?.code === 'ABORTED') throw err;
      throw new StarmapError('PROVIDER', 'Semantic Scholar did not answer; paste the DOI or the title instead', { status: err?.status });
    }
    if (!body) return null;
    const ext = body.externalIds || {};
    if (ext.DOI) { const p = await getWork(`doi:${encodeDoiPath(String(ext.DOI).toLowerCase())}`, { signal }); if (p) return p; }
    if (ext.ArXiv) { const p = await getWork(`doi:${encodeDoiPath(arxivDoi(ext.ArXiv))}`, { signal }); if (p) return p; }
    if (ext.PubMed) { const p = await getWork(`pmid:${ext.PubMed}`, { signal }); if (p) return p; }
    if (body.title) { const r = await search(body.title, { limit: 3, signal }); return r.papers[0] || null; }
    return null;
  }

  /** Turns a parsed identifier ({kind, value}) into a paper, or null when it does not exist. */
  async function resolve(identifier, { signal } = {}) {
    const { kind, value } = identifier || {};
    switch (kind) {
      case 'openalex': return getWork(value, { signal });
      case 'doi': return getWork(`doi:${encodeDoiPath(value)}`, { signal });
      case 'arxiv': {
        const viaDoi = await getWork(`doi:${encodeDoiPath(arxivDoi(value))}`, { signal });
        return viaDoi || getWork(`arxiv:${encodeURIComponent(value)}`, { signal });
      }
      case 'pmid': return getWork(`pmid:${value}`, { signal });
      case 'pmcid': return getWork(`pmcid:${value}`, { signal });
      case 's2': return resolveViaSemanticScholar(value, signal);
      case 'corpusid': return resolveViaSemanticScholar(`CorpusId:${value}`, signal);
      case 'text': { const r = await search(value, { limit: 1, signal }); return r.papers[0] || null; }
      default: throw new StarmapError('BAD_INPUT', 'Nothing to look up');
    }
  }

  /**
   * Other records of the same work (same title, compatible first author and year) - typically the
   * preprint next to the published version. Costs nothing.
   */
  async function findAliases(paper, { signal } = {}) {
    const key = normTitle(paper.title);
    if (key.length < 14) return [];
    let hits;
    try { hits = await autocomplete(paper.title.slice(0, 200), { signal }); } catch (err) { if (err?.code === 'ABORTED') throw err; return []; }
    const ids = hits.filter(h => h.id !== paper.id && normTitle(h.title) === key).map(h => h.id).slice(0, 4);
    if (!ids.length) return [];
    const records = await Promise.all(ids.map(id => getWork(id, { signal }).catch(err => { if (err?.code === 'ABORTED') throw err; return null; })));
    const family = p => normTitle(String(p.authors?.[0]?.name || '').split(/\s+/).pop() || '');
    const mine = family(paper);
    return records.filter(Boolean).filter(other => {
      const theirs = family(other);
      if (mine && theirs && mine !== theirs) return false;
      if (paper.year && other.year && Math.abs(paper.year - other.year) > 4) return false;
      return true;
    });
  }

  return {
    name: 'openalex',
    stats: http.stats,
    getWork, getMany, getFull, citersOf, referencesOf, relatedTo, autocomplete, search, resolve, findAliases,
  };
}
