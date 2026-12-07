// Single-range fetch with validation-before-body, bounded retry and a kill switch.
// No whole-file fallback exists in this module by construction: the only requests it issues
// carry a closed Range header, and any non-206 / inconsistent answer stops everything.
import { toHttpRangeHeader } from './range-math.js';
import { validateRangeResponse, isRetryableStatus } from './range-validate.js';
import { readBodyBounded, stopTransfer } from './body-guard.js';

export class KillSwitch {
  constructor() { this.tripped = false; this.reason = null; this._controllers = new Set(); }
  register(c) { this._controllers.add(c); }
  unregister(c) { this._controllers.delete(c); }
  /** Safety stop: abort everything in flight and refuse new requests. (Not the M2 "orphan abort".) */
  trip(reason) {
    if (this.tripped) return;
    this.tripped = true;
    this.reason = reason;
    for (const c of this._controllers) { try { c.abort(); } catch { /* ignore */ } }
    this._controllers.clear();
  }
}

export class ConcurrencyTracker {
  constructor() { this.inflight = 0; this.max = 0; this.total = 0; }
  enter() { this.inflight += 1; this.total += 1; if (this.inflight > this.max) this.max = this.inflight; }
  exit() { this.inflight -= 1; }
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const backoffMs = (attempt) => 500 * 2 ** attempt;

/**
 * @returns {Promise<{ok:true, bytes:Uint8Array, observed:object, etag:string|null, entry:object}
 *                  | {ok:false, code:string, message:string, entry:object}>}
 * `entry` is report-safe: no URL, no headers values except status/length/range numbers.
 */
export async function fetchRange({
  fetchFn = globalThis.fetch?.bind(globalThis), url, headers = {}, start, end,
  knownTotal = null, expectedEtag = null, killSwitch, tracker = new ConcurrencyTracker(),
  maxRetries = 2, sleep = defaultSleep, now = () => performance.now(), label = 'range',
}) {
  const httpRange = toHttpRangeHeader(start, end); // throws on empty/inverted ranges
  const entry = {
    label, requestedStart: start, requestedEnd: end, requestedBytes: end - start, httpRange,
    attempts: 0, retries: 0, status: null, result: null,
    contentRange: null, contentRangeReadable: null, contentLengthPresent: null, etagPresent: null, acceptRangesPresent: null,
    // Cumulative over ALL attempts (a failed attempt's bytes still crossed the wire); per-attempt detail below.
    bodyBytesReceived: 0, attemptBytes: [], timings: { headersMs: null, completeMs: null }, transfer: null,
  };
  // Lowest-layer guard: a request that would cover the whole known file is never issued.
  if (knownTotal !== null && start === 0 && end >= knownTotal) {
    entry.result = 'RANGE_COVERS_WHOLE_FILE';
    killSwitch?.trip('RANGE_COVERS_WHOLE_FILE');
    return { ok: false, code: 'RANGE_COVERS_WHOLE_FILE', message: 'Refusing a Range request that covers the whole file.', entry };
  }
  const finish = (ok, code, message, extra = {}) => {
    entry.result = ok ? 'ok' : code;
    if (!ok) killSwitch?.trip(code);
    return ok ? { ok: true, entry, ...extra } : { ok: false, code, message, entry };
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (killSwitch?.tripped) return finish(false, 'KILLED', `Remote tests are stopped (${killSwitch.reason}).`);
    entry.attempts = attempt + 1;
    entry.retries = attempt;
    const controller = new AbortController();
    killSwitch?.register(controller);
    tracker.enter();
    const t0 = now();
    try {
      let response;
      try {
        response = await fetchFn(url, {
          method: 'GET', headers: { ...headers, Range: httpRange }, cache: 'no-store',
          credentials: 'omit', mode: 'cors', redirect: 'follow', signal: controller.signal,
        });
      } catch (e) {
        // Message is deliberately not recorded: it may contain the URL.
        if (killSwitch?.tripped) return finish(false, 'KILLED', 'Request aborted by the kill switch.');
        entry.errorKind = e && typeof e.name === 'string' ? e.name : 'Error';
        entry.attemptBytes.push(0);
        if (attempt < maxRetries) { await sleep(backoffMs(attempt)); continue; }
        return finish(false, 'NETWORK_ERROR', 'Network or CORS error (no response). Details are not recorded.');
      }
      entry.timings.headersMs = now() - t0;
      entry.status = response.status;
      const getHeader = (n) => response.headers.get(n);
      entry.contentRangeReadable = getHeader('content-range') !== null;
      entry.contentLengthPresent = getHeader('content-length') !== null;
      entry.etagPresent = getHeader('etag') !== null;
      entry.acceptRangesPresent = getHeader('accept-ranges') !== null;

      const v = validateRangeResponse({ status: response.status, getHeader, start, end, knownTotal, expectedEtag });
      if (!v.ok) {
        // Body is NOT read. Stop the transfer immediately (cancel + abort).
        entry.transfer = await stopTransfer({ response, controller, now, reason: v.code });
        entry.attemptBytes.push(0);
        if (v.retryable && attempt < maxRetries) { await sleep(backoffMs(attempt)); continue; }
        return finish(false, v.code, v.message);
      }
      entry.contentRange = v.observed.contentRange;

      const body = await readBodyBounded(response, { expectedLength: v.observed.bodyLength, exact: true, controller, now });
      entry.bodyBytesReceived += body.jsReceivedBytes;
      entry.attemptBytes.push(body.jsReceivedBytes);
      entry.timings.completeMs = now() - t0;
      if (!body.ok) {
        entry.transfer = body.transfer;
        if (body.retryable && attempt < maxRetries) { await sleep(backoffMs(attempt)); continue; }
        return finish(false, body.code, `Body validation failed (${body.code}).`);
      }
      return finish(true, null, null, { bytes: body.bytes, observed: v.observed, etag: v.observed.etag });
    } finally {
      tracker.exit();
      killSwitch?.unregister(controller);
    }
  }
  return finish(false, 'NETWORK_ERROR', 'Retries exhausted.');
}

export { isRetryableStatus };
