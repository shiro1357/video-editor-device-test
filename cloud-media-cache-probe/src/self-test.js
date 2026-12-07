// Offline self-test of the stop logic, runnable inside the browser being tested.
// It uses synthetic Responses (no network). Numbers are labelled synthetic: the "producer"
// bytes include a deliberate prebuffer, modelling data that already sits in a buffer and
// cannot be un-received. They say nothing about a real network or Drive.
import { fetchRange, KillSwitch } from './range-client.js';

function syntheticStream({ chunkBytes = 65536, prebufferChunks = 16, totalBytes = Infinity }) {
  const st = { produced: 0, cancelled: false };
  const stream = new ReadableStream({
    pull(c) {
      if (st.produced >= totalBytes) { c.close(); return; }
      const n = Math.min(chunkBytes, totalBytes - st.produced);
      c.enqueue(new Uint8Array(n));
      st.produced += n;
    },
    cancel() { st.cancelled = true; },
  }, new CountQueuingStrategy({ highWaterMark: prebufferChunks }));
  return { stream, st };
}

export async function runBodyGuardSelfTest({ now = () => performance.now() } = {}) {
  if (typeof Response === 'undefined' || typeof ReadableStream === 'undefined' || typeof AbortController === 'undefined') {
    return { mode: 'synthetic-no-network', skipped: true, reason: 'Response/ReadableStream/AbortController unavailable', passed: false, cases: [] };
  }
  const cases = [];
  const run = async (id, expectedCode, makeResponse) => {
    let calls = 0; let src = null;
    const fetchFn = async () => { calls += 1; const r = makeResponse(); src = r.src; return r.response; };
    const ks = new KillSwitch();
    const res = await fetchRange({ fetchFn, url: 'about:synthetic', start: 0, end: 4096, killSwitch: ks, maxRetries: 0, now, label: id });
    const t = res.entry.transfer;
    cases.push({
      id, expectedCode, observedCode: res.ok ? 'ok' : res.code, fetchCalls: calls,
      jsReceivedBytes: res.entry.bodyBytesReceived,
      cancelResult: t ? t.cancelResult : 'not-needed',
      syntheticProducedBytes: src ? src.st.produced : 0,
      producerSawCancel: src ? src.st.cancelled : null,
      killSwitchTripped: ks.tripped,
      pass: !res.ok && res.code === expectedCode && calls === 1 && ks.tripped,
    });
  };

  await run('full-200-ignores-range', 'FULL_RESPONSE_200', () => {
    const src = syntheticStream({});
    return { src, response: new Response(src.stream, { status: 200 }) };
  });
  await run('overrun-206', 'BODY_OVERRUN', () => {
    const src = syntheticStream({});
    return { src, response: new Response(src.stream, { status: 206, headers: { 'Content-Range': 'bytes 0-4095/1000000' } }) };
  });
  await run('short-206', 'BODY_SHORT', () => {
    const src = syntheticStream({ totalBytes: 1000, chunkBytes: 1000 });
    return { src, response: new Response(src.stream, { status: 206, headers: { 'Content-Range': 'bytes 0-4095/1000000' } }) };
  });
  await run('content-range-missing', 'CONTENT_RANGE_MISSING_OR_UNREADABLE', () => {
    const src = syntheticStream({});
    return { src, response: new Response(src.stream, { status: 206 }) };
  });

  return { mode: 'synthetic-no-network', skipped: false, passed: cases.every((c) => c.pass), cases };
}
