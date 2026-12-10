// Developer tool: build a starmap for one paper from the command line and print what came out.
//   node scripts/try-graph.mjs <doi | arXiv id | OpenAlex id | "title words"> [size] [--save file.json] [--no-cache]
// API responses are cached on disk (.cache/http) so repeated runs cost no API credits.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, parseIdentifier } from '../src/core/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cacheDir = path.join(root, '.cache', 'http');
mkdirSync(cacheDir, { recursive: true });

const args = process.argv.slice(2);
const useCache = !args.includes('--no-cache');
const saveAt = args.includes('--save') ? args[args.indexOf('--save') + 1] : null;
const positional = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--save');
const input = positional[0];
const size = Number(positional[1]) || 40;
if (!input) { console.error('usage: node scripts/try-graph.mjs <identifier> [size] [--save file.json] [--no-cache]'); process.exit(2); }

let live = 0, cached = 0;
async function cachedFetch(url, init = {}) {
  const file = path.join(cacheDir, `${createHash('sha1').update(String(url)).digest('hex')}.json`);
  if (useCache && existsSync(file)) {
    cached++;
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    return new Response(saved.body, { status: saved.status, headers: { 'content-type': 'application/json' } });
  }
  live++;
  const res = await fetch(url, { ...init, headers: { ...init.headers, 'user-agent': 'PaperStarmap-dev/1.0' } });
  const body = await res.text();
  if (res.ok) writeFileSync(file, JSON.stringify({ url: String(url), status: res.status, body }));
  const headers = {};
  for (const k of ['x-ratelimit-remaining', 'x-ratelimit-limit', 'x-ratelimit-credits-used', 'x-ratelimit-reset', 'retry-after', 'content-type']) {
    const v = res.headers.get(k);
    if (v !== null) headers[k] = v;
  }
  return new Response(body, { status: res.status, headers });
}

const client = createClient({ provider: 'openalex', apiKey: process.env.OPENALEX_API_KEY, fetchImpl: cachedFetch });
const short = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

const ident = parseIdentifier(input);
let origin;
if (ident.kind === 'text') {
  const found = await client.search(ident.value, { limit: 5 });
  console.log(`search (${found.mode}):`);
  for (const p of found.papers) console.log(`   ${String(p.citedByCount).padStart(7)}  ${p.year}  ${short(p.title, 90)}  [${p.id}]`);
  origin = found.papers[0];
} else {
  origin = await client.resolve(ident);
}
if (!origin) { console.error('origin not found'); process.exit(1); }
console.log(`\nORIGIN  ${origin.title} (${origin.year}) [${origin.id}] cited ${origin.citedByCount}, refs ${origin.referenceCount}`);

let lastPhase = '';
const graph = await client.buildGraph({
  origins: [origin],
  size,
  onProgress: p => {
    if (p.waitSeconds) process.stdout.write(`\n   (waiting ${p.waitSeconds}s) `);
    if (p.phase !== lastPhase) { lastPhase = p.phase; process.stdout.write(`\n   ${p.phase.padEnd(11)} requests ${String(p.requests).padStart(3)}  papers ${p.papers} `); }
  },
});
console.log('\n');
const o = graph.nodes.find(n => n.isOrigin);
console.log(`shown as: ${o.title} (${o.year}) — ${o.venue || '?'} — cited ${o.citedByCount}`);
console.log(`\nNODES (${graph.nodes.length})   sim   bc     cc    d  year  cited  title`);
for (const n of graph.nodes.filter(n => !n.isOrigin)) {
  console.log(`  ${(n.similarity * 100).toFixed(0).padStart(3)}%  ${n.parts.coupling.toFixed(3)}  ${n.parts.cocitation.toFixed(3)}  ${n.parts.direct}  ${n.year ?? '----'}  ${String(n.citedByCount).padStart(6)}  ${short(n.title, 84)}`);
}
const degree = new Map(graph.nodes.map(n => [n.id, 0]));
for (const e of graph.edges) { degree.set(e.source, degree.get(e.source) + 1); degree.set(e.target, degree.get(e.target) + 1); }
console.log(`\nEDGES ${graph.edges.length}; degree min ${Math.min(...degree.values())} max ${Math.max(...degree.values())}; origin degree ${degree.get(o.id)}`);
console.log(`\nPRIOR WORKS (${graph.prior.length})`);
for (const r of graph.prior.slice(0, 10)) console.log(`  x${String(r.count).padStart(2)}  ${r.paper.year ?? '----'}  ${String(r.paper.citedByCount).padStart(6)}  ${short(r.paper.title, 84)}${r.inGraph ? '  [in map]' : ''}`);
console.log(`\nDERIVATIVE WORKS (${graph.derivative.length})`);
for (const r of graph.derivative.slice(0, 10)) console.log(`  x${String(r.count).padStart(2)}  ${r.paper.year ?? '----'}  ${String(r.paper.citedByCount).padStart(6)}  ${short(r.paper.title, 84)}`);
console.log(`\nSTATS ${JSON.stringify(graph.stats)}  http live ${live} cached ${cached}  budget ${JSON.stringify(client.budget())}`);
if (saveAt) {
  writeFileSync(path.resolve(saveAt), JSON.stringify({ format: 'paper-starmap', version: 1, graph }));
  console.log(`saved ${saveAt}`);
}
