// One error type for everything the data layer can fail with, so the UI can explain it properly.

/**
 * code:
 *  ABORTED      the user cancelled
 *  OFFLINE      no network / DNS / TLS failure
 *  RATE_LIMITED the provider said "too many requests" (retryAfter seconds may be set)
 *  AUTH         the API key was rejected, or the provider demands one
 *  NOT_FOUND    the paper does not exist at the provider
 *  NO_DATA      the paper exists but has neither references nor citations to build a graph from
 *  PROVIDER     the provider returned an unexpected error (status is set)
 *  BAD_INPUT    nothing usable was typed
 */
export class StarmapError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'StarmapError';
    this.code = code;
    Object.assign(this, extra);
  }
}

export function isAbort(err) {
  return err?.code === 'ABORTED' || err?.name === 'AbortError';
}

/** Normalises anything thrown into a StarmapError. */
export function describeError(err) {
  if (err instanceof StarmapError) return err;
  if (isAbort(err)) return new StarmapError('ABORTED', 'Cancelled');
  if (err?.name === 'TypeError' || /fetch|network|ENOTFOUND|ECONN|ETIMEDOUT/i.test(String(err?.message))) {
    return new StarmapError('OFFLINE', String(err?.message || 'Network error'), { cause: err });
  }
  return new StarmapError(err?.code || 'PROVIDER', String(err?.message || err), { cause: err });
}
