// Unit tests for the data layer. Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIdentifier, normalizeDoi, toBibtex, toRis, toCsv, familyName,
  buildGraph, toDisplay, couplingCosine, cocitationCosine, pruneEdges, siblingBudget, describeError, StarmapError,
} from '../src/core/index.js';
import { toPaper, abstractFromIndex, cleanText, normTitle, createOpenAlex } from '../src/core/providers/openalex.js';
import { createHttp } from '../src/core/http.js';
import { sanitizeGraph } from '../src/renderer/lib/graphfile.js';

// ---------------------------------------------------------------------------- identifiers
test('parseIdentifier recognises the common identifier forms', () => {
  const cases = [
    ['10.1126/science.1210713', 'doi', '10.1126/science.1210713'],
    ['https://doi.org/10.1038/NATURE14539', 'doi', '10.1038/nature14539'],
    ['doi:10.1103/PhysRevLett.116.061102.', 'doi', '10.1103/physrevlett.116.061102'],
    ['(10.1016/j.cell.2014.05.010)', 'doi', '10.1016/j.cell.2014.05.010'],
    ['10.1002/(SICI)1097-4636(199823)43:1<1::AID-JBM1>3.0.CO;2-9', 'doi', '10.1002/(sici)1097-4636(199823)43:1<1::aid-jbm1>3.0.co;2-9'],
    ['arXiv:1706.03762v5', 'arxiv', '1706.03762'],
    ['1512.03385', 'arxiv', '1512.03385'],
    ['https://arxiv.org/abs/1706.03762', 'arxiv', '1706.03762'],
    ['https://arxiv.org/pdf/hep-th/9901001v2', 'arxiv', 'hep-th/9901001'],
    ['PMID: 26017442', 'pmid', '26017442'],
    ['https://pubmed.ncbi.nlm.nih.gov/26017442/', 'pmid', '26017442'],
    ['PMC1234567', 'pmcid', 'PMC1234567'],
    ['https://openalex.org/W2121607567', 'openalex', 'W2121607567'],
    ['w2121607567', 'openalex', 'W2121607567'],
    ['https://www.semanticscholar.org/paper/Attention-is-All-you-Need-Vaswani/204e3073870fae3d05bcbc2f6a8e263d9b72e776', 's2', '204e3073870fae3d05bcbc2f6a8e263d9b72e776'],
    ['204E3073870FAE3D05BCBC2F6A8E263D9B72E776', 's2', '204e3073870fae3d05bcbc2f6a8e263d9b72e776'],
    ['  deep   residual learning ', 'text', 'deep residual learning'],
    ['超穎介面 逆向設計', 'text', '超穎介面 逆向設計'],
    ['', 'empty', ''],
  ];
  for (const [input, kind, value] of cases) {
    const got = parseIdentifier(input);
    assert.equal(got.kind, kind, `kind of ${JSON.stringify(input)}`);
    assert.equal(got.value, value, `value of ${JSON.stringify(input)}`);
  }
  assert.equal(normalizeDoi('https://doi.org/10.1000/ABC'), '10.1000/abc');
  assert.equal(normalizeDoi('nothing'), null);
});

test('a year-like number or a plain phrase is never mistaken for an identifier', () => {
  assert.equal(parseIdentifier('2017').kind, 'text');
  assert.equal(parseIdentifier('attention is all you need 2017').kind, 'text');
});

// ---------------------------------------------------------------------------- OpenAlex records
test('toPaper converts an OpenAlex work', () => {
  const paper = toPaper({
    id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1/ABC', display_name: 'A <i>title</i> &amp; more',
    publication_year: 2020, publication_date: '2020-05-01', type: 'article', cited_by_count: 7, referenced_works_count: 2,
    referenced_works: ['https://openalex.org/W2', 'https://openalex.org/W3', 'https://openalex.org/W2', 'https://openalex.org/W1'],
    authorships: [{ author: { display_name: 'Ada Lovelace' } }, { raw_author_name: 'C. Babbage' }, { author: {} }],
    primary_location: { source: { display_name: 'neural information processing systems' } },
    best_oa_location: { pdf_url: 'https://example.org/a.pdf', is_oa: true },
    ids: { pmid: 'https://pubmed.ncbi.nlm.nih.gov/123', arxiv: 'https://arxiv.org/abs/2001.00001' },
    abstract_inverted_index: { Hello: [0], world: [1, 3], big: [2] },
  });
  assert.equal(paper.id, 'W1');
  assert.equal(paper.doi, '10.1/abc');
  assert.equal(paper.title, 'A title & more');
  assert.deepEqual(paper.authors, [{ name: 'Ada Lovelace' }, { name: 'C. Babbage' }]);
  assert.deepEqual(paper.references, ['W2', 'W3']);
  assert.equal(paper.venue, 'Neural Information Processing Systems');
  assert.equal(paper.abstract, 'Hello world big world');
  assert.equal(paper.oaUrl, 'https://example.org/a.pdf');
  assert.equal(paper.externalIds.pmid, '123');
  assert.equal(paper.externalIds.arxiv, '2001.00001');
  assert.equal(toPaper(null), null);
  assert.equal(toPaper({}), null);
});

test('text helpers', () => {
  assert.equal(cleanText('  a\n <sub>2</sub>  b '), 'a 2 b');
  assert.equal(cleanText('x < y and y > z'), 'x < y and y > z');
  assert.equal(abstractFromIndex(null), null);
  assert.equal(abstractFromIndex({ a: 'nope' }), null);
  assert.equal(normTitle('Deep Résidual-Learning: for  Images!'), 'deepresiduallearningforimages');
  assert.equal(familyName('Ashish Vaswani'), 'Vaswani');
  assert.equal(familyName('Vaswani, Ashish'), 'Vaswani');
});

// ---------------------------------------------------------------------------- exports
const SAMPLE = [
  { id: 'W1', title: 'Flat optics & 100% {efficiency}', authors: [{ name: 'Nanfang Yu' }, { name: 'Federico Capasso' }], year: 2014, venue: 'Nature Materials', type: 'article', doi: '10.1038/nmat3839', citedByCount: 6481, referenceCount: 101, similarity: 0.94, isOrigin: false, url: 'https://openalex.org/W1' },
  { id: 'W2', title: '=HYPERLINK("http://evil")', authors: [], year: null, venue: null, type: 'preprint', doi: null, citedByCount: 0, referenceCount: 0, url: 'https://openalex.org/W2', isOrigin: true },
  { id: 'W3', title: 'Flat optics again', authors: [{ name: 'Nanfang Yu' }], year: 2014, venue: 'Proc. X', type: 'proceedings-article', doi: null, citedByCount: 1, referenceCount: 3, url: 'https://openalex.org/W3' },
];

test('BibTeX export escapes special characters and makes unique keys', () => {
  const bib = toBibtex(SAMPLE);
  assert.match(bib, /@article\{yu2014flat,/);
  assert.match(bib, /title = \{\{Flat optics \\& 100\\% \\\{efficiency\\\}\}\}/);
  assert.match(bib, /author = \{Yu, Nanfang and Capasso, Federico\}/);
  assert.match(bib, /journal = \{Nature Materials\}/);
  assert.match(bib, /@inproceedings\{yu2014flata,/);
  assert.match(bib, /booktitle = \{Proc\. X\}/);
  assert.match(bib, /@misc\{anonnd/);
  assert.equal(toBibtex([]), '');
});

test('RIS and CSV exports', () => {
  const ris = toRis(SAMPLE);
  assert.match(ris, /TY {2}- JOUR\r\nTI {2}- Flat optics & 100% \{efficiency\}\r\nAU {2}- Yu, Nanfang\r\nAU {2}- Capasso, Federico/);
  assert.match(ris, /DO {2}- 10\.1038\/nmat3839/);
  assert.equal((ris.match(/ER {2}- /g) || []).length, 3);
  const csv = toCsv(SAMPLE);
  assert.ok(csv.startsWith('﻿'), 'BOM for Excel');
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^Flat optics & 100% \{efficiency\},Nanfang Yu; Federico Capasso,2014,Nature Materials,6481,101,94\.0,,10\.1038\/nmat3839/);
  assert.match(lines[2], /^"'=HYPERLINK\(""http:\/\/evil""\)"/, 'formula injection is neutralised');
});

// ---------------------------------------------------------------------------- similarity maths
test('similarity building blocks behave sensibly', () => {
  assert.equal(couplingCosine(0, 30, 30), 0);
  assert.equal(couplingCosine(5, 0, 30), 0);
  assert.ok(couplingCosine(20, 40, 40) > couplingCosine(5, 40, 40));
  assert.ok(couplingCosine(2, 2, 40) < couplingCosine(10, 40, 40), 'two shared references of a two-reference paper are weak evidence');
  assert.equal(cocitationCosine(0, 100, 1000, 500), 0);
  // 30% of sampled citers also cite the candidate
  const niche = cocitationCosine(30, 100, 500, 300);
  const hub = cocitationCosine(30, 100, 500, 200000);
  assert.ok(niche > 0.2 && niche < 1);
  assert.ok(hub < niche / 5, 'a hub paper cited by everything is damped');
  assert.ok(cocitationCosine(100, 100, 100, 100) <= 1);
  assert.equal(toDisplay(0), 0);
  assert.ok(toDisplay(0.2) < toDisplay(0.6) && toDisplay(5) <= 1);
  assert.ok(siblingBudget(0) > siblingBudget(5000));
});

test('pruneEdges keeps strong links and always returns a connected graph', () => {
  const ids = ['o', 'a', 'b', 'c', 'x', 'y', 'lonely'];
  const pairs = [
    { a: 'o', b: 'a', w: 0.9 }, { a: 'o', b: 'b', w: 0.8 }, { a: 'a', b: 'b', w: 0.7 }, { a: 'o', b: 'c', w: 0.2 },
    { a: 'x', b: 'y', w: 0.6 }, { a: 'c', b: 'x', w: 0.05 }, { a: 'a', b: 'c', w: 0.1 }, { a: 'b', b: 'c', w: 0.1 },
  ];
  const edges = pruneEdges(ids, pairs, { k: 2, anchor: 'o' });
  const adj = new Map(ids.map(id => [id, new Set()]));
  for (const e of edges) { adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); assert.ok(e.weight > 0); }
  const seen = new Set(['o']);
  const queue = ['o'];
  while (queue.length) for (const n of adj.get(queue.pop())) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  assert.equal(seen.size, ids.length, 'every node is reachable from the origin');
  assert.ok(edges.some(e => (e.source === 'c' && e.target === 'x') || (e.source === 'x' && e.target === 'c')), 'the weak bridge is kept to join the two groups');
  assert.ok(edges.some(e => e.source === 'o' && e.target === 'lonely'), 'an unconnected node is tied to the anchor');
  assert.equal(new Set(edges.map(e => [e.source, e.target].sort().join('|'))).size, edges.length, 'no duplicate links');
});

// ---------------------------------------------------------------------------- the graph builder on a synthetic literature
function makeWorld() {
  // Topic A: foundations F1-F4, origin O, close siblings A1-A12 (share O's references), followers C1-C30 (cite O and A*).
  // Topic B: unrelated papers B1-B20 with their own foundations G1-G4. HUB is cited by everything.
  const papers = new Map();
  const add = (id, year, refs, title) => papers.set(id, { id, year, references: refs, title: title || `Paper ${id}`, type: 'article' });
  for (let i = 1; i <= 4; i++) { add(`F${i}`, 1990 + i, []); add(`G${i}`, 1990 + i, []); }
  add('HUB', 1985, []);
  add('O', 2010, ['F1', 'F2', 'F3', 'F4', 'HUB']);
  for (let i = 1; i <= 12; i++) add(`A${i}`, 2009 + (i % 4), ['F1', 'F2', i % 2 ? 'F3' : 'F4', 'HUB', ...(i > 8 ? ['O'] : [])]);
  for (let i = 1; i <= 20; i++) add(`B${i}`, 2010 + (i % 5), ['G1', 'G2', 'G3', 'HUB']);
  for (let i = 1; i <= 30; i++) add(`C${i}`, 2012 + (i % 8), ['O', `A${1 + (i % 12)}`, `A${1 + ((i + 5) % 12)}`, 'F1', 'HUB']);
  add('REVIEW', 2020, ['O', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'F1', 'F2', 'HUB'], 'A review of topic A');
  add('BAD', 2022, ['F1', 'F2', 'F3', 'F4', 'HUB'], 'Copied bibliography');
  add('LATE', 2015, []); // wrongly listed as a reference of O although published later
  papers.get('O').references.push('LATE');
  const citers = new Map([...papers.keys()].map(id => [id, []]));
  for (const p of papers.values()) for (const r of p.references) citers.get(r)?.push(p.id);
  for (const p of papers.values()) p.citedByCount = citers.get(p.id).length;
  papers.get('HUB').citedByCount = 100000;
  return { papers, citers };
}

function fakeApi(world, calls = []) {
  const { papers, citers } = world;
  const rec = id => { const p = papers.get(id); return p ? { ...p, references: [...p.references], authors: [{ name: `Author ${id}` }], venue: 'Journal', abstract: null, doi: null, url: `https://openalex.org/${id}`, referenceCount: p.references.length } : null; };
  const stats = { requests: 0, credits: 0, budget: null };
  const hit = name => { stats.requests++; calls.push(name); };
  return {
    name: 'openalex',
    stats,
    async getWork(id) { hit('getWork'); return rec(id); },
    async findAliases() { return []; },
    async citersOf(ids, { sort = 'cited', pages = 1 } = {}) {
      hit('citersOf');
      const set = new Set(ids.flatMap(id => citers.get(id) || []));
      const list = [...set].map(rec).sort((a, b) => (sort === 'recent' ? b.year - a.year : b.citedByCount - a.citedByCount));
      return { papers: list.slice(0, pages * 200), total: list.length };
    },
    async referencesOf(id) { hit('referencesOf'); return { papers: papers.get(id).references.map(rec).filter(Boolean), total: papers.get(id).references.length }; },
    async relatedTo() { hit('relatedTo'); return { papers: [], total: 0 }; },
    async getMany(ids) { hit('getMany'); return new Map(ids.map(id => [id, rec(id)]).filter(e => e[1])); },
    async getFull(ids) { hit('getFull'); return new Map(ids.map(id => [id, rec(id)]).filter(e => e[1])); },
  };
}

test('buildGraph finds the papers of the origin\'s own topic', async () => {
  const calls = [];
  const phases = [];
  const graph = await buildGraph(fakeApi(makeWorld(), calls), { origins: [{ id: 'O' }], size: 20, onProgress: p => { if (phases.at(-1) !== p.phase) phases.push(p.phase); } });

  assert.deepEqual(phases, ['origin', 'citations', 'references', 'candidates', 'scoring', 'details', 'related', 'done']);
  assert.equal(graph.origins[0], 'O');
  assert.equal(graph.nodes.length, 20);
  assert.equal(graph.nodes[0].id, 'O');
  assert.equal(graph.nodes[0].isOrigin, true);
  const ids = graph.nodes.map(n => n.id);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate nodes');
  assert.ok(!ids.some(id => /^B\d|^G\d/.test(id)), 'nothing from the unrelated topic');
  const siblings = ids.filter(id => /^A\d/.test(id)).length;
  assert.ok(siblings >= 10, `most close siblings are present (${siblings}/12)`);
  const top = graph.nodes.filter(n => !n.isOrigin).slice(0, 8).map(n => n.id);
  assert.ok(!top.includes('HUB'), 'the hub paper everyone cites is not a top neighbour');
  for (const n of graph.nodes) { assert.ok(n.similarity >= 0 && n.similarity <= 1); assert.equal(n.references, undefined, 'reference lists are not stored in the result'); }
  const sims = graph.nodes.filter(n => !n.isOrigin).map(n => n.similarity);
  assert.deepEqual(sims, [...sims].sort((a, b) => b - a), 'ordered by similarity');

  // connected, weights normalised
  const adj = new Map(ids.map(id => [id, new Set()]));
  for (const e of graph.edges) { assert.ok(adj.has(e.source) && adj.has(e.target)); assert.ok(e.weight > 0 && e.weight <= 1); adj.get(e.source).add(e.target); adj.get(e.target).add(e.source); }
  const seen = new Set(['O']);
  const queue = ['O'];
  while (queue.length) for (const n of adj.get(queue.pop())) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  assert.equal(seen.size, ids.length, 'the map is one connected piece');
  assert.equal(Math.max(...graph.edges.map(e => e.weight)), 1);

  // prior works are the shared foundations, derivative works are the papers citing many map papers
  const prior = graph.prior.map(r => r.paper.id);
  assert.ok(prior.includes('F1') && prior.includes('F2'), `foundations among prior works: ${prior}`);
  assert.ok(graph.prior[0].count >= graph.prior.at(-1).count);
  for (const r of graph.prior) assert.ok(r.links.every(id => ids.includes(id)));
  const derivative = graph.derivative.map(r => r.paper.id);
  assert.ok(ids.includes('REVIEW') || derivative.includes('REVIEW'), 'the review is either in the map or a derivative work');
  assert.ok(graph.stats.requests > 0 && graph.stats.requests <= 40, `a bounded number of requests (${graph.stats.requests})`);
  assert.ok(graph.stats.corpusSize > 40);

  // the saved form survives validation unchanged in size
  const clean = sanitizeGraph(JSON.parse(JSON.stringify({ format: 'paper-starmap', version: 1, graph })));
  assert.equal(clean.nodes.length, graph.nodes.length);
  assert.equal(clean.edges.length, graph.edges.length);
  assert.equal(clean.prior.length, graph.prior.length);
});

test('buildGraph drops references "published" after the paper that cites them', async () => {
  const world = makeWorld();
  const graph = await buildGraph(fakeApi(world), { origins: ['O'], size: 60 });
  assert.ok(!graph.nodes.some(n => n.id === 'LATE'), 'the impossible reference is not treated as related');
});

test('buildGraph: a copied bibliography without any co-citation does not outrank real neighbours', async () => {
  const world = makeWorld();
  // give the origin plenty of citers so that missing co-citation becomes meaningful
  for (let i = 1; i <= 80; i++) {
    const id = `D${i}`;
    world.papers.set(id, { id, year: 2016, references: ['O', `A${1 + (i % 12)}`, 'F2'], title: `Follower ${i}`, type: 'article', citedByCount: 0 });
    world.citers.set(id, []);
    for (const r of ['O', `A${1 + (i % 12)}`, 'F2']) world.citers.get(r).push(id);
  }
  for (const p of world.papers.values()) if (p.id !== 'HUB') p.citedByCount = world.citers.get(p.id).length;
  const graph = await buildGraph(fakeApi(world), { origins: ['O'], size: 12 });
  assert.ok(!graph.nodes.some(n => n.id === 'BAD'), `uncorroborated coupling is capped: ${graph.nodes.map(n => n.id)}`);
});

test('buildGraph reports a paper without references and citations as NO_DATA', async () => {
  const world = makeWorld();
  world.papers.set('EMPTY', { id: 'EMPTY', year: 2024, references: [], title: 'Nothing known', type: 'article', citedByCount: 0 });
  world.citers.set('EMPTY', []);
  await assert.rejects(buildGraph(fakeApi(world), { origins: ['EMPTY'] }), err => err instanceof StarmapError && err.code === 'NO_DATA');
  await assert.rejects(buildGraph(fakeApi(world), { origins: ['MISSING'] }), err => err.code === 'NOT_FOUND');
  await assert.rejects(buildGraph(fakeApi(world), { origins: [] }), err => err.code === 'BAD_INPUT');
});

test('buildGraph supports several origins and can be cancelled', async () => {
  const world = makeWorld();
  const graph = await buildGraph(fakeApi(world), { origins: ['O', 'A1'], size: 16 });
  assert.deepEqual(graph.origins, ['O', 'A1']);
  assert.equal(graph.nodes.filter(n => n.isOrigin).length, 2);
  const ctl = new AbortController();
  const api = fakeApi(world);
  const original = api.citersOf;
  api.citersOf = async (...args) => { ctl.abort(); return original(...args); };
  await assert.rejects(buildGraph(api, { origins: ['O'], signal: ctl.signal }), err => describeError(err).code === 'ABORTED');
});

// ---------------------------------------------------------------------------- HTTP client
function fakeFetch(script) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(String(url));
    const step = script.shift();
    if (!step) throw new Error('unexpected request');
    if (step.throw) throw new TypeError(step.throw);
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return new Response(typeof step.body === 'string' ? step.body : JSON.stringify(step.body ?? {}), { status: step.status ?? 200, headers: step.headers || {} });
  };
  fn.calls = calls;
  return fn;
}

test('http client: retries, rate limits, errors and budget headers', async () => {
  const waits = [];
  let f = fakeFetch([
    { throw: 'fetch failed' },
    { status: 429, headers: { 'retry-after': '0' }, body: { reason: 'requests_per_second' } },
    { status: 200, headers: { 'x-ratelimit-remaining': '990', 'x-ratelimit-limit': '1000', 'x-ratelimit-credits-used': '1' }, body: { ok: true } },
  ]);
  let http = createHttp({ fetchImpl: f, minGapMs: 0, onActivity: e => { if (e.type === 'wait') waits.push(e.seconds); } });
  assert.deepEqual(await http.getJson('https://x.test/a'), { ok: true });
  assert.equal(f.calls.length, 3);
  assert.equal(waits.length, 1);
  assert.deepEqual({ remaining: http.stats.budget.remaining, limit: http.stats.budget.limit }, { remaining: 990, limit: 1000 });
  assert.equal(http.stats.credits, 1);

  f = fakeFetch([{ status: 429, headers: { 'retry-after': '43000' }, body: { reason: 'daily_budget', message: 'Insufficient budget' } }]);
  http = createHttp({ fetchImpl: f, minGapMs: 0 });
  await assert.rejects(http.getJson('https://x.test/a'), err => err.code === 'RATE_LIMITED' && err.daily === true && err.retryAfter === 43000);
  assert.equal(http.stats.budget, null, 'a response without budget headers leaves the budget unknown');

  f = fakeFetch([{ status: 404, body: { error: 'Not Found' } }, { status: 404, body: {} }, { status: 401, body: { message: 'bad key' } }, { status: 400, body: { message: 'per-page parameter must be between 1 and 100.' } }, { status: 200, body: '<html>' }]);
  http = createHttp({ fetchImpl: f, minGapMs: 0 });
  assert.equal(await http.getJson('https://x.test/a', { allow404: true }), null);
  await assert.rejects(http.getJson('https://x.test/a'), err => err.code === 'NOT_FOUND');
  await assert.rejects(http.getJson('https://x.test/a'), err => err.code === 'AUTH' && err.status === 401);
  await assert.rejects(http.getJson('https://x.test/a'), err => err.code === 'PROVIDER' && err.status === 400 && /per-page/.test(err.message));
  await assert.rejects(http.getJson('https://x.test/a'), err => err.code === 'PROVIDER');

  f = fakeFetch([{ throw: 'fetch failed' }, { throw: 'fetch failed' }]);
  http = createHttp({ fetchImpl: f, minGapMs: 0 });
  await assert.rejects(http.getJson('https://x.test/a', { retries: 1 }), err => err.code === 'OFFLINE');

  const ctl = new AbortController();
  ctl.abort();
  http = createHttp({ fetchImpl: fakeFetch([]), minGapMs: 0 });
  await assert.rejects(http.getJson('https://x.test/a', { signal: ctl.signal }), err => err.code === 'ABORTED');
});

test('OpenAlex provider: free title lookup first, full search as a fallback, page-size fallback', async () => {
  const work = (n, title, cited) => ({ id: `https://openalex.org/W${n}`, display_name: title, publication_year: 2020, cited_by_count: cited, referenced_works: [] });
  let f = fakeFetch([
    { body: { results: [{ id: 'https://openalex.org/W1', display_name: 'Same Title', cited_by_count: 5 }, { id: 'https://openalex.org/W2', display_name: 'Same title', cited_by_count: 50 }] } },
    { body: work(1, 'Same Title', 5) },
    { body: work(2, 'Same title', 50) },
  ]);
  let api = createOpenAlex({ fetchImpl: f });
  let found = await api.search('same title');
  assert.equal(found.mode, 'quick');
  assert.deepEqual(found.papers.map(p => p.id), ['W2'], 'duplicate titles collapse to the most cited record');
  assert.match(f.calls[0], /\/autocomplete\/works\?q=same\+title$/);
  assert.ok(f.calls.every(u => !u.includes('api_key')), 'no key is sent when none is configured');

  f = fakeFetch([{ body: { results: [] } }, { body: { results: [work(3, 'Found by full search', 1)] } }]);
  api = createOpenAlex({ fetchImpl: f, apiKey: 'k123' });
  found = await api.search('typo query');
  assert.equal(found.mode, 'deep');
  assert.match(f.calls[1], /\/works\?search=typo\+query&per-page=12&select=.*&api_key=k123$/);

  f = fakeFetch([
    { status: 400, body: { error: 'Pagination error.', message: 'per-page parameter must be between 1 and 100.' } },
    { body: { meta: { count: 1 }, results: [work(4, 'Citer', 2)] } },
  ]);
  api = createOpenAlex({ fetchImpl: f });
  const res = await api.citersOf(['W9']);
  assert.equal(res.papers.length, 1);
  assert.match(f.calls[0], /per-page=200/);
  assert.match(f.calls[1], /per-page=100/);
  assert.match(f.calls[1], /filter=cites%3AW9&sort=cited_by_count%3Adesc&page=1/);

  f = fakeFetch([{ status: 404, body: {} }, { body: work(5, 'From arXiv', 3) }]);
  api = createOpenAlex({ fetchImpl: f });
  const paper = await api.resolve({ kind: 'arxiv', value: '2001.00001' });
  assert.equal(paper.id, 'W5');
  assert.match(f.calls[0], /\/works\/doi:10\.48550\/arxiv\.2001\.00001\?/);
  assert.match(f.calls[1], /\/works\/arxiv:2001\.00001\?/);
});

// ---------------------------------------------------------------------------- starmap files
test('sanitizeGraph rejects junk and strips unexpected content', () => {
  assert.throws(() => sanitizeGraph(null));
  assert.throws(() => sanitizeGraph({ nodes: [] }));
  assert.throws(() => sanitizeGraph({ nodes: 'x' }));
  const clean = sanitizeGraph({
    id: 'g1',
    nodes: [
      { id: 'a', title: 'A', isOrigin: true, similarity: 5, citedByCount: -3, url: 'javascript:alert(1)', evil: '<script>', authors: [{ name: 'X', extra: 1 }, { nope: 1 }], year: '2020', x: 1, y: 2 },
      { id: 'b', title: 'B', similarity: 0.5, parts: { coupling: 2, cocitation: 'x', direct: 1 } },
      { id: 'a', title: 'duplicate' },
      { title: 'no id' },
    ],
    edges: [{ source: 'a', target: 'b', weight: 0.5 }, { source: 'b', target: 'a', weight: 0.9 }, { source: 'a', target: 'zzz', weight: 1 }, { source: 'a', target: 'a', weight: 1 }, { source: 'a', target: 'b', weight: 'x' }],
    prior: [{ paper: { id: 'p', title: 'P' }, count: 9, links: ['a', 'nope'] }, { paper: null }],
    stats: { requests: 'many' },
  });
  assert.equal(clean.nodes.length, 2);
  assert.equal(clean.nodes[0].similarity, 1);
  assert.equal(clean.nodes[0].citedByCount, 0);
  assert.equal(clean.nodes[0].evil, undefined);
  assert.equal(clean.nodes[0].year, null, 'a year must be a number');
  assert.deepEqual(clean.nodes[0].authors, [{ name: 'X' }]);
  assert.deepEqual([clean.nodes[0].x, clean.nodes[0].y], [1, 2]);
  assert.deepEqual(clean.nodes[1].parts, { coupling: 1, cocitation: 0, direct: 1 });
  assert.equal(clean.edges.length, 1);
  assert.deepEqual(clean.prior[0].links, ['a']);
  assert.equal(clean.stats.requests, 0);
  assert.deepEqual(clean.origins, ['a']);
});
