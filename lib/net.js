// Network helpers: timeouts, stall detection, status-aware errors and retries.

export class FetchError extends Error {
  constructor(message, { status = 0, code = 'http', retryAfter = 0 } = {}) {
    super(message);
    this.name = 'FetchError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function statusMessage(status) {
  if (status === 204) return 'The store has no package for this item. It may have been removed, be paid, or not be offered for this browser version.';
  if (status === 401 || status === 403) return 'The store refused access (HTTP ' + status + '). The item may be private, region-locked or restricted.';
  if (status === 404 || status === 410) return 'Not found (HTTP ' + status + '). Check the link or ID. The item may have been taken down.';
  if (status === 429) return 'The store is rate-limiting requests. Wait a minute and try again.';
  if (status >= 500) return 'The store is having trouble (HTTP ' + status + '). Try again shortly.';
  return 'Unexpected response from the store (HTTP ' + status + ').';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isRetryable(err) {
  if (!(err instanceof FetchError)) return false;
  return err.code === 'timeout' || err.code === 'network' || err.code === 'stall' ||
    err.status === 429 || err.status === 502 || err.status === 503 || err.status === 504;
}

function retryAfterMs(res) {
  const v = res.headers.get('retry-after');
  if (!v) return 0;
  const n = Number(v);
  if (Number.isFinite(n)) return n * 1000;
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : 0;
}

async function request(url, { timeout, accept }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'follow',
      headers: accept ? { Accept: accept } : undefined,
    });
    if (res.status === 204 || !res.ok) {
      throw new FetchError(statusMessage(res.status), { status: res.status, retryAfter: retryAfterMs(res) });
    }
    return { res, ctrl, timer };
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof FetchError) throw err;
    if (ctrl.signal.aborted) throw new FetchError('The store took too long to respond.', { code: 'timeout' });
    throw new FetchError('Network error. Check your connection and try again.', { code: 'network' });
  }
}

async function withRetries(fn, retries) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !isRetryable(err)) throw err;
      const base = err.retryAfter || 800 * 2 ** attempt;
      await sleep(Math.min(base, 10_000) + Math.random() * 250);
      attempt++;
    }
  }
}

export function fetchJson(url, { timeout = 15_000, retries = 2 } = {}) {
  return withRetries(async () => {
    const { res, timer } = await request(url, { timeout, accept: 'application/json' });
    try {
      return await res.json();
    } catch {
      throw new FetchError('The store returned an unreadable response.', { code: 'parse' });
    } finally {
      clearTimeout(timer);
    }
  }, retries);
}

/**
 * Download a binary body with an overall timeout and a stall timeout
 * (no bytes received for `stallTimeout` ms aborts the transfer).
 */
export function fetchBytes(url, { onProgress, timeout = 120_000, stallTimeout = 25_000, retries = 2, maxBytes = 512 * 1024 * 1024 } = {}) {
  return withRetries(async () => {
    const { res, ctrl, timer } = await request(url, { timeout });
    const total = Number(res.headers.get('content-length')) || 0;
    if (total > maxBytes) {
      clearTimeout(timer);
      ctrl.abort();
      throw new FetchError('The package is too large to process.', { code: 'size' });
    }
    let stalled = false;
    let stallTimer = setTimeout(() => { stalled = true; ctrl.abort(); }, stallTimeout);
    const chunks = [];
    let loaded = 0;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.byteLength;
        if (loaded > maxBytes) throw new FetchError('The package is too large to process.', { code: 'size' });
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => { stalled = true; ctrl.abort(); }, stallTimeout);
        onProgress?.(loaded, total);
      }
    } catch (err) {
      if (err instanceof FetchError) throw err;
      if (stalled) throw new FetchError('The download stalled. Try again.', { code: 'stall' });
      if (ctrl.signal.aborted) throw new FetchError('The download took too long.', { code: 'timeout' });
      throw new FetchError('The connection dropped during download.', { code: 'network' });
    } finally {
      clearTimeout(stallTimer);
      clearTimeout(timer);
    }
    const out = new Uint8Array(loaded);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.byteLength; }
    return { bytes: out, finalUrl: res.url };
  }, retries);
}

/** Reject if `promise` does not settle within `ms`. */
export function withTimeout(promise, ms, message) {
  let t;
  return Promise.race([
    promise.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new FetchError(message, { code: 'timeout' })), ms); }),
  ]);
}

export function errorInfo(err) {
  return {
    message: err?.message || String(err) || 'Something went wrong.',
    code: err?.code || 'error',
    status: err?.status || 0,
  };
}
