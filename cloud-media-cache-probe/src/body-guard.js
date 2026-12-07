// Bounded body reading and transfer stopping.
//
// What this can and cannot do (kept honest on purpose):
//  - After stopTransfer() JavaScript receives no further bytes.
//  - It does NOT prove that the network stack / browser stopped pulling data that was already
//    in flight or buffered. The report therefore keeps these quantities separate:
//      jsReceivedBytes   bytes JavaScript actually read
//      abort/cancel times  when we asked for the stop and when the cancel promise settled
//      serverSentBytes   only observable in the mock-server tests, "unknown" against Drive
//  - The response body is only read after the status/headers passed validation.

function timeout(ms) {
  let id;
  const promise = new Promise((resolve) => { id = setTimeout(() => resolve('timeout'), ms); });
  return { promise, clear: () => clearTimeout(id) };
}

/**
 * Stop a transfer: cancel the body (reader if we hold one) and abort the request.
 * Never throws. Cancel is attempted first because aborting first would error the stream and
 * make cancel() reject, hiding whether cancel itself works.
 */
export async function stopTransfer({ reader = null, response = null, controller = null, reason = 'probe-stop', now = () => performance.now(), getBytes = () => 0, timeoutMs = 2000 }) {
  const t = {
    stopRequestedAt: now(),
    jsBytesAtStop: getBytes(),
    cancelResult: 'unsupported',
    cancelSettledAt: null,
    abortCalledAt: null,
    abortCalled: false,
  };
  try {
    const target = reader ?? response?.body ?? null;
    if (target === null) {
      t.cancelResult = 'no-body';
    } else if (typeof target.cancel === 'function') {
      const to = timeout(timeoutMs);
      const p = Promise.resolve().then(() => target.cancel(reason)).then(() => 'resolved', () => 'rejected');
      t.cancelResult = await Promise.race([p, to.promise]);
      to.clear();
    }
  } catch {
    t.cancelResult = 'rejected';
  }
  t.cancelSettledAt = now();
  try {
    if (controller) {
      t.abortCalledAt = now();
      controller.abort();
      t.abortCalled = true;
    }
  } catch { /* ignore */ }
  return t;
}

/**
 * Read the body with a hard byte bound.
 * @param {Response} response  validated response
 * @param {object} o
 * @param {number} o.expectedLength  exact (default) or maximum (exact:false) body length
 * @param {boolean} [o.exact=true]
 */
export async function readBodyBounded(response, { expectedLength, exact = true, controller = null, now = () => performance.now() }) {
  const startedAt = now();
  if (!response.body || typeof response.body.getReader !== 'function') {
    const stop = await stopTransfer({ response, controller, now, reason: 'no-readable-stream' });
    return { ok: false, code: 'BODY_STREAM_MISSING', retryable: false, jsReceivedBytes: 0, transfer: stop };
  }
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  const getBytes = () => received;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > expectedLength) {
        const stop = await stopTransfer({ reader, response, controller, now, getBytes, reason: 'body-overrun' });
        return { ok: false, code: 'BODY_OVERRUN', retryable: false, jsReceivedBytes: received, transfer: stop, elapsedMs: now() - startedAt };
      }
      chunks.push(value);
    }
  } catch {
    const stop = await stopTransfer({ reader, response, controller, now, getBytes, reason: 'body-read-error' });
    return { ok: false, code: 'BODY_READ_ERROR', retryable: true, jsReceivedBytes: received, transfer: stop, elapsedMs: now() - startedAt };
  }
  if (exact && received < expectedLength) {
    return { ok: false, code: 'BODY_SHORT', retryable: true, jsReceivedBytes: received, transfer: null, elapsedMs: now() - startedAt };
  }
  const bytes = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) { bytes.set(c, off); off += c.byteLength; }
  return { ok: true, bytes, jsReceivedBytes: received, transfer: null, elapsedMs: now() - startedAt };
}
