// Builds a "starmap": the few dozen papers most similar to one (or several) origin papers.
//
// Similarity follows two classic bibliometric measures:
//   bibliographic coupling  - two papers cite the same works
//   co-citation             - the same later papers cite both
// Both are cosine-normalised (shared / sqrt(size_a * size_b)) so that long reference lists and
// heavily cited "hub" papers do not dominate, then added.
//
// The data source bills per list request, so the whole build is designed around a small, fixed
// number of calls (about 20-30): see the phases below.
import { StarmapError } from '../errors.js';
import { normTitle } from '../providers/openalex.js';

export const K_REF = 4;          // damping against tiny reference lists
export const K_CIT = 8;          // damping against tiny citation counts
export const DIRECT_BONUS = 0.03; // a direct citation link is weak evidence on its own
export const TAU = 0.35;         // maps a raw score to the 0-100% shown in the UI
// When plenty of the origin's citers were sampled and none of them cites a candidate, a large
// overlap of reference lists is more often a data artefact (duplicate or wrongly merged records,
// copied bibliographies) than real kinship - so uncorroborated coupling only counts up to a cap.
export const UNCONFIRMED_COUPLING_CAP = 0.15;
export const CONFIRMATION_SAMPLE = 50;

const EXCLUDED_TYPES = new Set(['paratext', 'erratum', 'retraction', 'peer-review', 'grant', 'supplementary-materials', 'libguides']);

/** Raw similarity score -> the bounded value shown to people (monotone, 0..1). */
export const toDisplay = score => 1 - Math.exp(-Math.max(0, score) / TAU);

export function couplingCosine(shared, sizeA, sizeB) {
  if (!shared || !sizeA || !sizeB) return 0;
  return shared / Math.sqrt((sizeA + K_REF) * (sizeB + K_REF));
}

/**
 * Co-citation cosine for the origin and a candidate, estimated from a sample of the origin's
 * citers: `hits` of the `sampleSize` sampled citers also cite the candidate.
 */
export function cocitationCosine(hits, sampleSize, originCited, candidateCited) {
  if (!hits || !sampleSize) return 0;
  const total = Math.max(originCited, sampleSize);
  const theirs = Math.max(candidateCited || 0, hits);
  const estimate = Math.min(hits * (total / sampleSize), total, theirs);
  return estimate / Math.sqrt((total + K_CIT) * (theirs + K_CIT));
}

/** How many "papers citing one of the origin's references" lists to fetch. */
export function siblingBudget(originCited) {
  if (originCited >= 400) return 6;
  if (originCited >= 100) return 9;
  if (originCited >= 20) return 12;
  return 16;
}

/**
 * Keeps each node's strongest links, then adds the best bridging links until the graph is one
 * connected piece (so nothing floats away in the layout).
 * @param {string[]} ids
 * @param {{a: string, b: string, w: number}[]} pairs every pair with w > 0
 * @param {{k?: number, anchor?: string}} [options]
 */
export function pruneEdges(ids, pairs, { k = 3, anchor = ids[0] } = {}) {
  const sorted = [...pairs].filter(p => p.w > 0 && p.a !== p.b).sort((x, y) => y.w - x.w);
  const keep = new Set();
  // Every node keeps its k strongest links.
  const best = new Map(ids.map(id => [id, []]));
  for (const p of sorted) { best.get(p.a)?.push(p); best.get(p.b)?.push(p); }
  for (const id of ids) for (const p of best.get(id).slice(0, k)) keep.add(p);

  const parent = new Map(ids.map(id => [id, id]));
  const find = x => { let r = x; while (parent.get(r) !== r) r = parent.get(r); let c = x; while (parent.get(c) !== r) { const nxt = parent.get(c); parent.set(c, r); c = nxt; } return r; };
  const union = (x, y) => { const rx = find(x), ry = find(y); if (rx !== ry) parent.set(rx, ry); return rx !== ry; };
  for (const p of keep) union(p.a, p.b);
  for (const p of sorted) if (!keep.has(p) && find(p.a) !== find(p.b)) { keep.add(p); union(p.a, p.b); }

  const edges = [...keep].map(p => ({ source: p.a, target: p.b, weight: p.w }));
  // Anything still unconnected has no measurable link to the rest: tie it loosely to the anchor.
  const floor = edges.length ? Math.min(...edges.map(e => e.weight)) * 0.5 : 0.01;
  for (const id of ids) {
    if (id !== anchor && find(id) !== find(anchor)) { edges.push({ source: anchor, target: id, weight: floor }); union(id, anchor); }
  }
  return edges;
}

const yearOk = (refYear, paperYear) => !Number.isFinite(refYear) || !Number.isFinite(paperYear) || refYear <= paperYear + 1;

/**
 * @param {object} api    data access (see providers/openalex.js)
 * @param {object} options
 * @param {Array<object|string>} options.origins  papers (with an id) or ids
 * @param {number} [options.size]                 number of papers in the map, origins included
 * @param {number} [options.recentShare]          share of the map kept for papers of the last four years (0 = off)
 * @param {Date} [options.now]
 * @param {AbortSignal} [options.signal]
 * @param {(progress: object) => void} [options.onProgress]
 */
export async function buildGraph(api, { origins, size = 40, recentShare = 0.3, now = new Date(), signal, onProgress } = {}) {
  const started = Date.now();
  const target = Math.max(8, Math.min(80, Math.round(Number(size) || 40)));
  const requestsAtStart = api.stats.requests;
  const creditsAtStart = api.stats.credits;
  const corpus = new Map();
  let phase = 'origin';
  let fraction = 0;
  const emit = (extra = {}) => onProgress?.({ phase, fraction, requests: api.stats.requests - requestsAtStart, papers: corpus.size, ...extra });
  const step = (nextPhase, nextFraction = 0) => { phase = nextPhase; fraction = nextFraction; emit(); };
  const check = () => { if (signal?.aborted) throw new StarmapError('ABORTED', 'Cancelled'); };

  // ------------------------------------------------------------------ 1. origin papers
  step('origin');
  const seeds = [];
  const originInputs = (origins || []).map(o => (typeof o === 'string' ? o : o?.id)).filter(Boolean);
  if (!originInputs.length) throw new StarmapError('BAD_INPUT', 'No origin paper');
  for (const id of originInputs) {
    const paper = await api.getWork(id, { signal });
    if (!paper) throw new StarmapError('NOT_FOUND', `Paper ${id} was not found`);
    if (seeds.some(s => s.ids.includes(paper.id))) continue;
    // The same work often exists twice (preprint + published). Treat them as one paper and
    // show the record that the rest of the literature actually cites.
    const copies = [paper, ...await api.findAliases(paper, { signal })].filter(p => !seeds.some(s => s.ids.includes(p.id)));
    copies.sort((a, b) => (b.citedByCount || 0) - (a.citedByCount || 0));
    seeds.push({ id: copies[0].id, paper: copies[0], copies, ids: copies.map(p => p.id), refs: new Set(), cc: new Map(), sample: new Set(), cited: 0 });
    fraction = seeds.length / originInputs.length;
    emit();
  }
  const seedOf = new Map();
  for (const s of seeds) for (const id of s.ids) seedOf.set(id, s.id);
  const canon = id => seedOf.get(id) || id;

  function ingest(papers, tag) {
    for (const p of papers) {
      if (!p || seedOf.has(p.id)) continue;
      const refs = Array.isArray(p.references) ? [...new Set(p.references.map(canon))] : null;
      const known = corpus.get(p.id);
      if (known) {
        if (!known.refs.length && refs?.length) known.refs = refs;
        known.tags.add(tag);
        continue;
      }
      corpus.set(p.id, { id: p.id, title: p.title || '', year: p.year ?? null, cited: p.citedByCount || 0, refs: refs || [], type: p.type || null, tags: new Set([tag]) });
    }
  }

  // ------------------------------------------------------------------ 2. papers citing the origin
  step('citations');
  for (const [i, seed] of seeds.entries()) {
    const known = Math.max(...seed.copies.map(p => p.citedByCount || 0));
    let sample = [];
    let total = 0;
    if (known > 0) {
      const top = await api.citersOf(seed.ids, { sort: 'cited', pages: 3, signal });
      sample = top.papers;
      total = top.total;
      if (total > 600 && total > sample.length) {
        const recent = await api.citersOf(seed.ids, { sort: 'recent', pages: 1, signal });
        sample = sample.concat(recent.papers);
      }
    }
    ingest(sample, 'citer');
    seed.sample = new Set(sample.map(p => p.id).filter(id => corpus.has(id)));
    seed.cited = Math.max(total, known, seed.sample.size);
    fraction = (i + 1) / seeds.length;
    emit();
  }

  // ------------------------------------------------------------------ 3. the origin's references
  step('references');
  for (const [i, seed] of seeds.entries()) {
    const raw = new Set();
    for (const copy of seed.copies) for (const r of copy.references || []) if (!seed.ids.includes(r)) raw.add(canon(r));
    const year = seed.paper.year;
    const listed = [];
    for (const copy of seed.copies) {
      if (!(copy.references || []).length) continue;
      listed.push(...(await api.referencesOf(copy.id, { signal })).papers);
    }
    // A reference published after the paper that cites it is a data error (wrongly merged
    // records): drop it so it cannot distort the similarity.
    const wrong = new Set(listed.filter(p => !yearOk(p.year, year)).map(p => canon(p.id)));
    seed.refs = new Set([...raw].filter(r => !wrong.has(r)));
    ingest(listed.filter(p => !wrong.has(canon(p.id))), 'reference');
    fraction = (i + 1) / seeds.length;
    emit();
  }
  if (seeds.every(s => s.refs.size === 0 && s.sample.size === 0)) {
    throw new StarmapError('NO_DATA', 'The data source has no references and no citations for this paper');
  }

  // ------------------------------------------------------------------ 4. candidate papers
  step('candidates');
  const seedIds = new Set(seeds.map(s => s.id));
  for (const seed of seeds) {
    for (const id of seed.sample) {
      for (const r of corpus.get(id).refs) if (!seedIds.has(r)) seed.cc.set(r, (seed.cc.get(r) || 0) + 1);
    }
  }
  // 4a. "siblings": papers that cite the same works as the origin, found through the citers of
  //     a few well-chosen references (the ones most tied to the origin, and mid-sized ones).
  const jobs = [];
  for (const seed of seeds) {
    const budget = Math.max(3, Math.round(siblingBudget(seed.cited) / seeds.length));
    const refs = [...seed.refs].map(id => ({ id, rec: corpus.get(id) })).filter(r => r.rec && r.rec.cited >= 2);
    const core = refs.map(r => ({ ...r, score: (seed.cc.get(r.id) || 0) / Math.sqrt(r.rec.cited + 10) })).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.ceil(budget / 2));
    const picked = new Set(core.map(r => r.id));
    const specific = refs.filter(r => !picked.has(r.id) && r.rec.cited >= 3 && r.rec.cited <= 5000)
      .sort((a, b) => Math.abs(Math.log(a.rec.cited / 150)) - Math.abs(Math.log(b.rec.cited / 150)))
      .slice(0, budget - core.length);
    for (const r of [...core, ...specific]) jobs.push(() => api.citersOf([r.id], { sort: 'cited', pages: 1, signal }).then(res => ingest(res.papers, 'sibling')));
    jobs.push(() => api.relatedTo(seed.id, { signal }).then(res => ingest(res.papers, 'related')));
  }
  let finished = 0;
  await Promise.all(jobs.map(job => job().then(() => { finished++; fraction = 0.8 * finished / jobs.length; emit(); })));
  check();

  // 4b. papers co-cited with the origin that are not known yet: fetch the most frequent ones.
  const wanted = new Map();
  for (const seed of seeds) {
    const min = seed.sample.size >= 15 ? 2 : 1;
    for (const [id, n] of seed.cc) if (n >= min && !corpus.has(id)) wanted.set(id, Math.max(wanted.get(id) || 0, n));
  }
  const cocitedIds = [...wanted].sort((a, b) => b[1] - a[1]).slice(0, 200).map(e => e[0]);
  if (cocitedIds.length) ingest([...(await api.getMany(cocitedIds, { signal })).values()], 'cocited');
  fraction = 1;
  emit();

  // ------------------------------------------------------------------ 5. scoring and selection
  step('scoring');
  const scored = [];
  for (const z of corpus.values()) {
    if (EXCLUDED_TYPES.has(z.type) || !z.title) continue;
    let sum = 0, bcSum = 0, ccSum = 0, direct = 0, evidence = false, touched = 0;
    for (const seed of seeds) {
      let shared = 0;
      if (seed.refs.size && z.refs.length) for (const r of z.refs) if (seed.refs.has(r)) shared++;
      const hits = seed.cc.get(z.id) || 0;
      let bc = couplingCosine(shared, seed.refs.size, z.refs.length);
      if (!hits && seed.sample.size >= CONFIRMATION_SAMPLE) bc = Math.min(bc, UNCONFIRMED_COUPLING_CAP);
      const cc = cocitationCosine(hits, seed.sample.size, seed.cited, z.cited);
      const d = seed.refs.has(z.id) || z.refs.includes(seed.id) ? 1 : 0;
      const s = bc + cc + DIRECT_BONUS * d;
      if (s > 0) touched++;
      if (shared >= 2 || hits >= 2 || (d && (shared >= 1 || hits >= 1))) evidence = true;
      sum += s; bcSum += bc; ccSum += cc; direct = direct || d;
    }
    if (sum <= 0) continue;
    const coverage = seeds.length > 1 ? 0.6 + 0.4 * (touched / seeds.length) : 1;
    scored.push({ id: z.id, score: (sum / seeds.length) * coverage, bc: bcSum / seeds.length, cc: ccSum / seeds.length, direct, evidence });
  }
  scored.sort((a, b) => b.score - a.score);
  const wantedCount = target - seeds.length;
  const titles = new Set(seeds.flatMap(s => s.copies.map(p => normTitle(p.title))));
  const selected = [];
  const chosen = new Set();
  const accept = c => {
    const key = normTitle(corpus.get(c.id).title);
    if (key.length >= 14 && titles.has(key)) return false; // another copy of a paper already chosen
    titles.add(key);
    chosen.add(c.id);
    selected.push(c);
    return true;
  };
  /** Adds the best remaining candidates until `count` papers are selected. */
  const fill = count => {
    for (const strict of [true, false]) {
      for (const c of scored) {
        if (selected.length >= count) return;
        if (chosen.has(c.id) || (strict && !c.evidence)) continue;
        accept(c);
      }
      if (selected.length >= Math.min(count, 12)) return; // enough well-supported papers
    }
  };
  // Co-citation takes years to build up, so a pure similarity ranking shows almost no new work.
  // A share of the map is therefore kept for papers of the last four years (chosen in step 6).
  const currentYear = now.getFullYear();
  const recentFrom = currentYear - 3;
  const recentQuota = Math.round(wantedCount * Math.max(0, Math.min(0.6, Number(recentShare) || 0)));
  fill(wantedCount - recentQuota);
  if (!selected.length) throw new StarmapError('NO_DATA', 'No related papers could be found for this paper');
  emit();

  // ------------------------------------------------------------------ 6. links between the chosen papers, and their details
  step('details');
  const coreIds = [...seeds.map(s => s.id), ...selected.map(c => c.id)];
  // Papers citing the chosen ones: evidence for co-citation between them, the pool for
  // "derivative works", and (restricted to recent years) the candidates for the recent share.
  for (let i = 0; i < coreIds.length; i += 100) {
    const group = coreIds.slice(i, i + 100).flatMap(id => (seedIds.has(id) ? seeds.find(s => s.id === id).ids : [id])).slice(0, 100);
    const requests = [
      api.citersOf(group, { sort: 'cited', pages: 2, signal }),
      api.citersOf(group, { sort: 'recent', pages: 1, signal }),
    ];
    if (recentQuota > 0) requests.push(api.citersOf(group, { sort: 'cited', pages: 1, fromYear: recentFrom, signal }));
    for (const res of await Promise.all(requests)) ingest(res.papers, 'nodeciter');
  }
  fraction = 0.4;
  emit();

  if (recentQuota > 0) {
    // A recent paper belongs in the map when it builds on the papers already chosen: it cites
    // several of them and shares references with the origin.
    const coreSet = new Set(coreIds);
    const scoreOf = new Map(scored.map(c => [c.id, c]));
    const alreadyRecent = selected.filter(c => (corpus.get(c.id).year || 0) >= recentFrom).length;
    const need = Math.max(0, recentQuota - alreadyRecent);
    const fresh = [];
    for (const z of corpus.values()) {
      if (chosen.has(z.id) || !(z.year >= recentFrom) || z.year > currentYear + 1) continue;
      if (EXCLUDED_TYPES.has(z.type) || !z.title || !z.refs.length) continue;
      let links = 0;
      for (const r of z.refs) if (coreSet.has(r)) links++;
      if (links < 2) continue;
      let coupling = 0, direct = 0;
      for (const seed of seeds) {
        let shared = 0;
        for (const r of z.refs) if (seed.refs.has(r)) shared++;
        coupling += couplingCosine(shared, seed.refs.size, z.refs.length);
        if (z.refs.includes(seed.id)) direct = 1;
      }
      coupling /= seeds.length;
      const cc = scoreOf.get(z.id)?.cc || 0;
      // A near-identical bibliography that nobody co-cites is a copy, not a neighbour.
      if (coupling >= 0.55 && !cc) continue;
      const topic = links / Math.sqrt((z.refs.length + K_REF) * (coreSet.size + K_REF));
      const bc = Math.min(coupling, 0.4) + topic;
      fresh.push({ id: z.id, score: bc + cc + DIRECT_BONUS * direct + 0.03 * Math.log10(1 + z.cited), bc, cc, direct, evidence: true, year: z.year, cited: z.cited });
    }
    fresh.sort((a, b) => (b.score - a.score) || (b.cited - a.cited));
    // Make sure the newest work (this year and last) is represented, then take the best of the rest.
    const newest = fresh.filter(c => c.year >= currentYear - 1).slice(0, Math.min(need, Math.max(2, Math.round(need / 3))));
    const before = selected.length;
    for (const c of [...newest, ...fresh]) {
      if (selected.length - before >= need) break;
      if (!chosen.has(c.id)) accept(c);
    }
    fill(wantedCount); // if recent years could not fill their share, use the best remaining papers
  }
  selected.sort((a, b) => b.score - a.score);
  const nodeIds = [...seeds.map(s => s.id), ...selected.map(c => c.id)];
  const nodeSet = new Set(nodeIds);
  fraction = 0.5;
  emit();

  const refsOf = new Map(nodeIds.map(id => [id, seedIds.has(id) ? seeds.find(s => s.id === id).refs : new Set(corpus.get(id).refs)]));
  const citedBy = new Map(nodeIds.map(id => [id, 0]));
  const together = new Map();
  const citing = [...corpus.values()].map(z => z.refs).concat(seeds.map(s => [...s.refs]));
  for (const refs of citing) {
    const hit = [];
    for (const r of refs) if (nodeSet.has(r)) hit.push(r);
    if (!hit.length) continue;
    hit.sort();
    for (let i = 0; i < hit.length; i++) {
      citedBy.set(hit[i], citedBy.get(hit[i]) + 1);
      for (let j = i + 1; j < hit.length; j++) { const key = `${hit[i]}|${hit[j]}`; together.set(key, (together.get(key) || 0) + 1); }
    }
  }
  const pairs = [];
  for (let i = 0; i < nodeIds.length; i++) {
    for (let j = i + 1; j < nodeIds.length; j++) {
      const a = nodeIds[i], b = nodeIds[j];
      const ra = refsOf.get(a), rb = refsOf.get(b);
      let shared = 0;
      const [small, large] = ra.size <= rb.size ? [ra, rb] : [rb, ra];
      for (const r of small) if (large.has(r)) shared++;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const both = together.get(key) || 0;
      const cc = both ? both / Math.sqrt((citedBy.get(a) + K_CIT) * (citedBy.get(b) + K_CIT)) : 0;
      const direct = ra.has(b) || rb.has(a) ? 1 : 0;
      const w = couplingCosine(shared, ra.size, rb.size) + cc + DIRECT_BONUS * direct;
      if (w > 0) pairs.push({ a, b, w });
    }
  }
  const rawEdges = pruneEdges(nodeIds, pairs, { k: 3, anchor: seeds[0].id });
  const maxWeight = Math.max(1e-9, ...rawEdges.map(e => e.weight));
  const edges = rawEdges.map(e => ({ source: e.source, target: e.target, weight: Math.round((e.weight / maxWeight) * 10000) / 10000 }));

  const full = await api.getFull(nodeIds, { signal });
  fraction = 1;
  emit();

  // ------------------------------------------------------------------ 7. prior and derivative works
  step('related');
  const minLinks = Math.max(2, Math.round(nodeIds.length * 0.08));
  const priorCount = new Map();
  for (const id of nodeIds) for (const r of refsOf.get(id)) if (!seedIds.has(r)) { let l = priorCount.get(r); if (!l) priorCount.set(r, l = []); l.push(id); }
  const priorTop = [...priorCount].filter(([, links]) => links.length >= minLinks)
    .sort((x, y) => (y[1].length - x[1].length) || ((corpus.get(y[0])?.cited || 0) - (corpus.get(x[0])?.cited || 0))).slice(0, 20);

  const derivativeTop = [];
  for (const z of corpus.values()) {
    if (nodeSet.has(z.id) || EXCLUDED_TYPES.has(z.type) || !z.title) continue;
    const links = z.refs.filter(r => nodeSet.has(r));
    if (links.length >= minLinks) derivativeTop.push([z.id, links]);
  }
  derivativeTop.sort((x, y) => (y[1].length - x[1].length) || ((corpus.get(y[0]).year || 0) - (corpus.get(x[0]).year || 0)) || (corpus.get(y[0]).cited - corpus.get(x[0]).cited));
  derivativeTop.length = Math.min(derivativeTop.length, 20);

  const extraIds = [...new Set([...priorTop, ...derivativeTop].map(e => e[0]).filter(id => !full.has(id)))];
  const extra = extraIds.length ? await api.getFull(extraIds, { signal }) : new Map();
  const paperFor = id => full.get(id) || extra.get(id) || null;
  const related = list => list.map(([id, links]) => ({ paper: paperFor(id), count: links.length, links, inGraph: nodeSet.has(id) })).filter(r => r.paper);
  fraction = 1;
  emit();

  // ------------------------------------------------------------------ result
  const publicPaper = p => { const { references, ...rest } = p; return rest; };
  const nodes = [];
  for (const seed of seeds) {
    const p = full.get(seed.id) || seed.paper;
    nodes.push({ ...publicPaper(p), citedByCount: Math.max(p.citedByCount || 0, seed.cited), isOrigin: true, similarity: 1, parts: { coupling: 1, cocitation: 1, direct: 0 } });
  }
  for (const c of selected) {
    const p = full.get(c.id);
    if (!p) continue; // hidden from list results by the data source
    nodes.push({ ...publicPaper(p), isOrigin: false, similarity: Math.round(toDisplay(c.score) * 1000) / 1000, parts: { coupling: c.bc, cocitation: c.cc, direct: c.direct } });
  }
  const present = new Set(nodes.map(n => n.id));
  phase = 'done';
  emit();
  return {
    schema: 1,
    id: `${api.name}-${seeds.map(s => s.id).join('+')}-n${target}${recentQuota > 0 ? 'r' : ''}`,
    provider: api.name,
    createdAt: new Date(started).toISOString(),
    params: { size: target, recentShare: recentQuota > 0 ? Number(recentShare) : 0 },
    origins: seeds.map(s => s.id),
    nodes,
    edges: edges.filter(e => present.has(e.source) && present.has(e.target)),
    prior: related(priorTop).map(r => ({ ...r, paper: publicPaper(r.paper), links: r.links.filter(id => present.has(id)) })),
    derivative: related(derivativeTop).map(r => ({ ...r, paper: publicPaper(r.paper), links: r.links.filter(id => present.has(id)) })),
    stats: {
      requests: api.stats.requests - requestsAtStart,
      credits: api.stats.credits - creditsAtStart,
      corpusSize: corpus.size,
      candidates: scored.length,
      elapsedMs: Date.now() - started,
    },
  };
}
