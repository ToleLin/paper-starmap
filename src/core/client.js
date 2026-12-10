// Creates the object the UI talks to: search for papers, resolve an identifier, build a graph.
import { parseIdentifier } from './ids.js';
import { createMockClient } from './mock.js';
import { createOpenAlex } from './providers/openalex.js';
import { buildGraph } from './graph/build.js';
import { StarmapError } from './errors.js';

export const PROVIDERS = {
  openalex: { label: 'OpenAlex', home: 'https://openalex.org', keyUrl: 'https://openalex.org/settings/api-key' },
  mock: { label: 'Demo data', home: null, keyUrl: null },
};

function createOpenAlexClient(options) {
  let listener = null;
  const api = createOpenAlex({ apiKey: options.apiKey, fetchImpl: options.fetchImpl, onActivity: event => listener?.(event) });
  return {
    provider: 'openalex',
    /** @returns {Promise<{papers: object[], mode: 'quick'|'deep'}>} */
    search: (query, opts) => api.search(String(query ?? '').trim(), opts),
    resolve: (input, opts) => api.resolve(typeof input === 'string' ? parseIdentifier(input) : input, opts),
    async buildGraph(opts) {
      let last = { phase: 'origin', fraction: 0, requests: 0, papers: 0 };
      // Surface "the data source asked us to wait" in the progress display.
      listener = event => { if (event.type === 'wait') opts.onProgress?.({ ...last, waitSeconds: event.seconds }); };
      try {
        return await buildGraph(api, { ...opts, onProgress: p => { last = p; opts.onProgress?.(p); } });
      } finally {
        listener = null;
      }
    },
    /** The provider's usage budget as last reported: {remaining, limit, resetSeconds, at} or null. */
    budget: () => api.stats.budget,
  };
}

/**
 * @param {object} options
 * @param {'openalex'|'mock'} [options.provider]
 * @param {string} [options.apiKey]
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createClient(options = {}) {
  const name = options.provider || 'openalex';
  if (name === 'mock') return createMockClient(options);
  if (name === 'openalex') return createOpenAlexClient(options);
  throw new StarmapError('BAD_INPUT', `Unknown data source: ${name}`);
}
