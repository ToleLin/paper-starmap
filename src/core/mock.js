// A deterministic, offline stand-in for the real data providers.
// Used by the automated UI tests (?mock=1) so they never depend on the network.

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TOPICS = [
  { name: 'metasurface', words: ['Metasurface', 'Flat Optics', 'Phase Gradient', 'Dielectric Nanoantenna', 'Metalens', 'Wavefront Shaping'] },
  { name: 'inverse', words: ['Inverse Design', 'Topology Optimization', 'Adjoint Method', 'Deep Learning', 'Neural Network Surrogate', 'Photonic Device'] },
  { name: 'thermal', words: ['Thermal Emission', 'Radiative Cooling', 'Selective Emitter', 'Infrared Imaging', 'Emissivity Control', 'Thermophotovoltaics'] },
  { name: 'quantum', words: ['Quantum Emitter', 'Single Photon Source', 'Cavity Coupling', 'Purcell Enhancement', 'Integrated Photonics', 'Entangled Pair'] },
];
const FRAMES = [
  'A Review of {a} and {b}', '{a} for {b}', 'Broadband {a} Enabled by {b}', 'Towards Efficient {a} with {b}',
  'High-Performance {a} Using {b}', '{a}: Principles and Applications', 'On the Limits of {a} in {b}', 'Scalable {a} via {b}',
  'Experimental Demonstration of {a} Based on {b}', 'Theory of {a} Beyond {b}',
];
const GIVEN = ['Mei-Ling', 'Arjun', 'Sofia', 'Kenji', 'Lena', 'Omar', 'Hui-Wen', 'Tomas', 'Priya', 'Jonas', 'Yu-Ting', 'Carla', 'Noah', 'Ingrid', 'Wei-Chen', 'Amara'];
const FAMILY = ['Lin', 'Raman', 'Ortega', 'Takeda', 'Voss', 'Haddad', 'Chen', 'Novak', 'Iyer', 'Berg', 'Huang', 'Moretti', 'Keller', 'Lund', 'Tsai', 'Okafor'];
const VENUES = ['Journal of Applied Photonics', 'Optics Letters Review', 'Nano Light', 'Physical Optics Reports', 'Advanced Optical Systems', 'Proceedings of the Photonics Symposium'];

function makePapers(seed = 7, count = 96) {
  const rnd = mulberry32(seed);
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const papers = [];
  for (let i = 0; i < count; i++) {
    const topic = TOPICS[i % TOPICS.length];
    const other = rnd() < 0.25 ? pick(TOPICS) : topic;
    const a = pick(topic.words);
    let b = pick(other.words);
    if (b === a) b = pick(other.words.filter(w => w !== a));
    const nAuthors = 1 + Math.floor(rnd() * 5);
    const authors = Array.from({ length: nAuthors }, () => ({ name: `${pick(GIVEN)} ${pick(FAMILY)}` }));
    const year = 1998 + Math.floor(Math.pow(rnd(), 0.55) * 28);
    const cited = Math.round(Math.exp(rnd() * 7.2) * (2026 - year) / 14);
    const id = `M${String(1000 + i)}`;
    papers.push({
      id,
      source: 'mock',
      doi: `10.5555/mock.${1000 + i}`,
      title: pick(FRAMES).replace('{a}', a).replace('{b}', b),
      authors,
      year,
      date: `${year}-0${1 + Math.floor(rnd() * 9)}-15`,
      venue: pick(VENUES),
      type: 'article',
      citedByCount: cited,
      referenceCount: 12 + Math.floor(rnd() * 60),
      references: null,
      abstract: `This synthetic record stands in for a real paper about ${a.toLowerCase()} and ${b.toLowerCase()}. It exists only so that the interface can be exercised without a network connection; none of its numbers describe real research.`,
      tldr: null,
      oaUrl: rnd() < 0.5 ? `https://example.org/pdf/${id}.pdf` : null,
      url: `https://example.org/paper/${id}`,
      externalIds: { doi: `10.5555/mock.${1000 + i}` },
      _topic: i % TOPICS.length,
    });
  }
  return papers;
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

export function createMockClient({ delay = 120, seed = 7 } = {}) {
  const papers = makePapers(seed);
  const byId = new Map(papers.map(p => [p.id, p]));
  const strip = p => { const { _topic, ...rest } = p; return rest; };

  async function search(query, { limit = 10, deep = false, signal } = {}) {
    await sleep(delay, signal);
    const q = String(query || '').toLowerCase();
    if (q.includes('zzz-no-results')) return { papers: [], mode: 'deep' };
    if (q.includes('zzz-error')) throw Object.assign(new Error('Mock failure'), { code: 'PROVIDER', status: 500 });
    const words = q.split(/\s+/).filter(Boolean);
    const scored = papers.map(p => ({ p, s: words.reduce((n, w) => n + (p.title.toLowerCase().includes(w) ? 1 : 0), 0) }));
    scored.sort((x, y) => y.s - x.s || y.p.citedByCount - x.p.citedByCount);
    return { papers: scored.slice(0, limit).map(x => strip(x.p)), mode: deep ? 'deep' : 'quick' };
  }

  async function resolve(input, { signal } = {}) {
    await sleep(delay, signal);
    const text = String(typeof input === 'string' ? input : input?.value || '').toLowerCase();
    const hit = papers.find(p => p.id.toLowerCase() === text || p.doi === text);
    return hit ? strip(hit) : null;
  }

  async function buildGraph({ origins, size = 40, onProgress, signal } = {}) {
    const started = Date.now();
    const originPapers = origins.map(o => byId.get(typeof o === 'string' ? o : o.id)).filter(Boolean);
    if (!originPapers.length) throw Object.assign(new Error('Origin not found'), { code: 'NOT_FOUND' });
    if (String(originPapers[0].title).includes('zzz-fail')) throw Object.assign(new Error('Mock failure'), { code: 'NETWORK' });
    const phases = ['origin', 'citations', 'references', 'candidates', 'scoring', 'details', 'related'];
    let requests = 0;
    for (let i = 0; i < phases.length; i++) {
      requests += 3 + i;
      onProgress?.({ phase: phases[i], step: i + 1, steps: phases.length, requests, papers: 300 * (i + 1) });
      await sleep(delay, signal);
    }
    const rnd = mulberry32(originPapers.reduce((n, p) => n + Number(p.id.slice(1)), 0));
    const originIds = new Set(originPapers.map(p => p.id));
    const topics = new Set(originPapers.map(p => p._topic));
    const scored = papers.filter(p => !originIds.has(p.id)).map(p => {
      const base = topics.has(p._topic) ? 0.32 + rnd() * 0.5 : 0.04 + rnd() * 0.3;
      return { p, sim: Math.min(0.97, base) };
    }).sort((a, b) => b.sim - a.sim).slice(0, Math.max(3, size - originPapers.length));

    const nodes = [
      ...originPapers.map(p => ({ ...strip(p), isOrigin: true, similarity: 1, parts: { coupling: 1, cocitation: 1, direct: 0 } })),
      ...scored.map(({ p, sim }) => ({ ...strip(p), isOrigin: false, similarity: sim, parts: { coupling: sim * 0.6, cocitation: sim * 0.4, direct: rnd() < 0.3 ? 1 : 0 } })),
    ];
    const topicOf = id => byId.get(id)._topic;
    const pairs = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        let w = topicOf(a.id) === topicOf(b.id) ? 0.25 + rnd() * 0.6 : rnd() * 0.22;
        if (a.isOrigin) w = Math.max(w, b.similarity);
        pairs.push({ source: a.id, target: b.id, weight: Math.round(w * 1000) / 1000 });
      }
    }
    const keep = new Set();
    for (const n of nodes) {
      pairs.filter(e => e.source === n.id || e.target === n.id).sort((x, y) => y.weight - x.weight).slice(0, 3).forEach(e => keep.add(e));
    }
    const edges = [...keep].filter(e => e.weight > 0.12);

    const rest = papers.filter(p => !nodes.some(n => n.id === p.id));
    const related = (list, older) => list.map(p => {
      const links = nodes.filter(() => rnd() < 0.28).map(n => n.id).slice(0, 14);
      return { paper: strip(p), count: links.length, links, inGraph: false };
    }).filter(r => r.count >= 2 && (older ? true : true)).sort((a, b) => b.count - a.count).slice(0, 14);
    const prior = related(rest.filter(p => p.year <= 2012), true);
    const derivative = related(rest.filter(p => p.year >= 2019), false);

    onProgress?.({ phase: 'done', step: phases.length, steps: phases.length, requests, papers: 2400 });
    return {
      schema: 1,
      id: `mock-${[...originIds].join('+')}`,
      provider: 'mock',
      createdAt: new Date(started).toISOString(),
      params: { size },
      origins: [...originIds],
      nodes,
      edges,
      prior,
      derivative,
      stats: { requests, corpusSize: 2400, candidates: 512, elapsedMs: Date.now() - started },
    };
  }

  return { provider: 'mock', search, resolve, buildGraph, budget: () => null };
}
