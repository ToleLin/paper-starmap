// A small, polite HTTP client for JSON APIs: bounded concurrency, pacing, retries with backoff,
// "Retry-After" handling, cancellation, and tracking of the provider's usage budget headers.
import { StarmapError } from './errors.js';

const abortError = () => new StarmapError('ABORTED', 'Cancelled');

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// A missing header must stay "unknown" (Number(null) would be 0).
const num = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.concurrency]  requests in flight at once
 * @param {number} [options.minGapMs]     minimum time between request starts
 * @param {number} [options.timeoutMs]    per-request timeout
 * @param {(event: {type: 'wait', seconds: number} | {type: 'request'}) => void} [options.onActivity]
 */
export function createHttp({ fetchImpl, concurrency = 4, minGapMs = 125, timeoutMs = 30000, onActivity } = {}) {
  const doFetch = fetchImpl || ((...args) => globalThis.fetch(...args));
  const waiting = [];
  let active = 0;
  let nextStart = 0;
  const stats = { requests: 0, credits: 0, budget: null };

  function pump() {
    while (active < concurrency && waiting.length) {
      const job = waiting.shift();
      if (job.cancelled) continue;
      active++;
      job.start();
    }
  }

  /** Waits for a free slot, then for the pacing gap. Resolves with a release function. */
  function acquire(signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(abortError()); return; }
      const job = { cancelled: false, start: null };
      const onAbort = () => { job.cancelled = true; reject(abortError()); };
      signal?.addEventListener('abort', onAbort, { once: true });
      job.start = () => {
        signal?.removeEventListener('abort', onAbort);
        let released = false;
        const release = () => { if (!released) { released = true; active--; pump(); } };
        const now = Date.now();
        const at = Math.max(now, nextStart);
        nextStart = at + minGapMs;
        if (at <= now) { resolve(release); return; }
        sleep(at - now, signal).then(() => resolve(release), err => { release(); reject(err); });
      };
      waiting.push(job);
      pump();
    });
  }

  function readBudget(headers) {
    if (!headers || typeof headers.get !== 'function') return;
    const used = num(headers.get('x-ratelimit-credits-used'));
    if (used !== null) stats.credits += used;
    const remaining = num(headers.get('x-ratelimit-remaining'));
    const limit = num(headers.get('x-ratelimit-limit'));
    const reset = num(headers.get('x-ratelimit-reset'));
    if (remaining !== null) {
      stats.budget = { remaining, limit, resetSeconds: reset, at: Date.now() };
    }
  }

  async function once(url, signal) {
    const release = await acquire(signal);
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      stats.requests++;
      onActivity?.({ type: 'request' });
      const res = await doFetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } });
      readBudget(res.headers);
      const text = await res.text();
      let body = null;
      if (text) { try { body = JSON.parse(text); } catch { body = null; } }
      return { status: res.status, ok: res.ok, headers: res.headers, body, text };
    } catch (err) {
      if (signal?.aborted) throw abortError();
      const e = new StarmapError('OFFLINE', timedOut ? 'The request timed out' : String(err?.message || err), { cause: err });
      e.transient = true;
      throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      release();
    }
  }

  /**
   * GET a URL and parse JSON.
   * @returns the parsed body, or null for a 404 when `allow404` is set
   */
  async function getJson(url, { signal, retries = 3, rateRetries = 5, allow404 = false } = {}) {
    let netAttempt = 0;
    let rateAttempt = 0;
    for (;;) {
      let res;
      try {
        res = await once(url, signal);
      } catch (err) {
        if (err.code === 'ABORTED' || !err.transient || netAttempt >= retries) throw err;
        await sleep(500 * 2 ** netAttempt + Math.random() * 250, signal);
        netAttempt++;
        continue;
      }
      if (res.ok) {
        if (res.body === null) throw new StarmapError('PROVIDER', 'The data source sent an unreadable response', { status: res.status });
        return res.body;
      }
      const message = String(res.body?.message || res.body?.error || res.text || '').slice(0, 300);
      if (res.status === 404) {
        if (allow404) return null;
        throw new StarmapError('NOT_FOUND', message || 'Not found', { status: 404 });
      }
      if (res.status === 401 || res.status === 403) throw new StarmapError('AUTH', message || 'Unauthorized', { status: res.status });
      if (res.status === 429) {
        const header = num(res.headers?.get?.('retry-after'));
        const retryAfter = header ?? num(res.body?.retryAfter) ?? null;
        const reason = String(res.body?.reason || '');
        const daily = reason === 'daily_budget' || (retryAfter !== null && retryAfter > 90);
        if (daily || rateAttempt >= rateRetries) {
          throw new StarmapError('RATE_LIMITED', message || 'Too many requests', { status: 429, retryAfter, daily, reason });
        }
        const seconds = Math.min(60, Math.max(retryAfter ?? 0, 1.2 * 2 ** rateAttempt));
        onActivity?.({ type: 'wait', seconds });
        await sleep(seconds * 1000 + Math.random() * 300, signal);
        rateAttempt++;
        continue;
      }
      if (res.status >= 500 && netAttempt < retries) {
        await sleep(700 * 2 ** netAttempt + Math.random() * 300, signal);
        netAttempt++;
        continue;
      }
      throw new StarmapError('PROVIDER', message || `HTTP ${res.status}`, { status: res.status });
    }
  }

  return { getJson, stats };
}
