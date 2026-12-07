// P1: remote Range handshake. Small Range requests only (head, tail, head again) plus metadata.
// Any stop condition ends the phase; nothing here ever reads a whole file.
import { fetchRange, KillSwitch, ConcurrencyTracker } from './range-client.js';
import { DRIVE_BASE, authHeaders, fetchMetadata, fieldsPresent, mediaUrl } from './drive-api.js';
import { evaluateIdentity, evaluateEtagStability, l2ReuseDecision, metadataUnchanged } from './fingerprint.js';
import { summarize } from './stats.js';
import { planP1Ranges, DEFAULT_RANGE_BYTES } from './range-plan.js';

const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const looksLikeMp4 = (bytes) => bytes.length >= 8 && String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]) === 'ftyp';
const eqCi = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : null);

/**
 * @param {object} o
 * @param {string} o.token   access token (memory only)
 * @param {string} o.fileId  Drive file id (memory only; never reported)
 * @param {{sizeBytes:number, sha256:string, md5:string}|null} [o.localFixture]
 */
export async function runP1({
  fetchFn = globalThis.fetch?.bind(globalThis), base = DRIVE_BASE, token, fileId, localFixture = null,
  killSwitch = new KillSwitch(), tracker = new ConcurrencyTracker(), sleep, now = () => performance.now(), headBytes = DEFAULT_RANGE_BYTES,
}) {
  const phase = {
    id: 'P1', name: 'remote-range-handshake', status: 'not-configured', stopCode: null, stopMessage: null,
    gates: [], metadata: null, etagStatus: null, headers: null, preflight: null, requests: [], metadataRequests: [],
    content: null, timing: null, totals: null, plan: null, localComparison: null, killSwitch: null,
  };
  if (!token || !fileId) {
    phase.stopMessage = 'Not configured: sign in and select a file with the Picker first.';
    return phase;
  }
  const gate = (id, pass, required, note) => phase.gates.push({ id, pass, required, note });
  const stopWith = (code, message) => { phase.status = 'stopped'; phase.stopCode = code; phase.stopMessage = message; };
  const finalize = () => {
    phase.killSwitch = { tripped: killSwitch.tripped, reason: killSwitch.reason };
    return phase;
  };

  // 1) metadata
  const m1 = await fetchMetadata({ fetchFn, base, fileId, token, killSwitch, sleep, now, label: 'metadata-1' });
  phase.metadataRequests.push(m1.entry);
  if (!m1.ok) { gate('metadata-accessible', false, true, m1.message); stopWith(m1.code, m1.message); return finalize(); }
  const meta = m1.meta;
  gate('metadata-accessible', true, true, 'files.get returned metadata.');
  const ident = evaluateIdentity(meta);
  phase.metadata = {
    fieldsPresent: fieldsPresent(meta),
    identity: { level: ident.level, strongestChecksum: ident.strongestChecksum },
    mimeTypeIsVideoMp4: meta.mimeType === null ? null : meta.mimeType === 'video/mp4',
    stableDuringRun: null,
    l2ReuseInM2: l2ReuseDecision({ level: ident.level, comparison: 'unverifiable' }).reason, // no stored fingerprint in M1
  };

  // 2) plan FIRST. No media request is issued unless the whole plan is far smaller than the file.
  const plan = planP1Ranges({ fileSize: meta.size, rangeBytes: headBytes });
  if (!plan.ok) {
    phase.plan = { accepted: false, refusedCode: plan.code, fileSizeBytes: meta.size };
    gate('safe-range-plan', false, true, plan.message);
    stopWith(plan.code, plan.message);
    return finalizeGates();
  }
  phase.plan = { accepted: true, rangeBytes: plan.rangeBytes, plannedTotalBytes: plan.plannedTotalBytes, fileSizeBytes: plan.fileSizeBytes, plannedFraction: plan.plannedFraction };
  gate('safe-range-plan', true, true, `Three ranges of ${plan.rangeBytes} bytes (${plan.plannedTotalBytes} bytes in total, ${(plan.plannedFraction * 100).toFixed(3)}% of the file) are planned before any request.`);

  // 3) ranges (head, tail, head again). Sequential by design: HTTP concurrency stays at 1.
  const url = mediaUrl(base, fileId);
  const headers = authHeaders(token);
  const total = meta.size;
  let firstEtag = null;
  const results = [];
  const doRange = async ({ label, start, end }) => {
    const r = await fetchRange({ fetchFn, url, headers, start, end, knownTotal: total, expectedEtag: firstEtag, killSwitch, tracker, sleep, now, label });
    phase.requests.push(r.entry);
    if (!r.ok) { stopWith(r.code, r.message); return null; }
    if (firstEtag === null && r.etag) firstEtag = r.etag;
    results.push(r);
    return r;
  };
  for (const step of plan.ranges) {
    if (!(await doRange(step))) return finalizeGates();
  }

  // 4) metadata re-check
  const m2 = await fetchMetadata({ fetchFn, base, fileId, token, killSwitch, sleep, now, label: 'metadata-2' });
  phase.metadataRequests.push(m2.entry);
  if (!m2.ok) { stopWith(m2.code, m2.message); return finalizeGates(); }
  phase.metadata.stableDuringRun = metadataUnchanged(meta, m2.meta);
  if (!phase.metadata.stableDuringRun) { killSwitch.trip('METADATA_CHANGED'); stopWith('METADATA_CHANGED', 'File metadata changed during the run; the file may have been replaced.'); }

  return finalizeGates();

  function finalizeGates() {
    const reqs = phase.requests;
    const done = reqs.length > 0;
    const allOk = done && reqs.every((r) => r.result === 'ok');
    if (done) {
      gate('status-206-all', reqs.every((r) => r.status === 206), true, 'Every Range request answered 206.');
      gate('content-range-readable', reqs.every((r) => r.contentRangeReadable === true), true, 'Content-Range is readable from JavaScript.');
      gate('content-range-consistent', allOk, true, 'Start/end/total/length validated before reading bodies.');
      const totals = reqs.map((r) => r.contentRange?.total ?? null);
      const sizeOk = meta.size !== null ? totals.every((t) => t === meta.size) : totals.every((t) => t !== null && t === totals[0]);
      gate('total-matches-metadata', allOk && sizeOk, true, 'Content-Range total equals the metadata size.');
      const received = reqs.reduce((s, r) => s + r.bodyBytesReceived, 0);
      const fileSize = meta.size;
      gate('no-full-body', fileSize !== null && received < fileSize, true, 'Bytes received are far below the file size.');
      phase.totals = { totalReceivedBodyBytes: received, metadataBytesReceived: phase.metadataRequests.reduce((n, m) => n + m.bodyBytesReceived, 0), fileSizeBytes: fileSize, fullFileFraction: fileSize ? Math.round((received / fileSize) * 1e6) / 1e6 : null, requestCount: reqs.length + phase.metadataRequests.length };
      phase.headers = {
        contentRangeReadable: reqs.every((r) => r.contentRangeReadable === true),
        contentLengthPresent: reqs.every((r) => r.contentLengthPresent === true),
        etagPresent: reqs.every((r) => r.etagPresent === true),
        acceptRangesPresent: reqs.every((r) => r.acceptRangesPresent === true),
      };
      const stability = evaluateEtagStability(results.map((r) => r.etag));
      phase.etagStatus = { readableFromJs: phase.headers.etagPresent, stability, usedForIntegrityCheck: stability === 'stable' };
      gate('etag-readable', phase.headers.etagPresent, false, 'ETag visible to JavaScript (informational).');
      gate('etag-stable', stability === 'stable' ? true : stability === 'unavailable' ? null : false, false, `ETag stability: ${stability}. ETag alone is never used as identity.`);
      phase.timing = { headersMs: summarize(reqs.map((r) => r.timings.headersMs)), completeMs: summarize(reqs.map((r) => r.timings.completeMs)) };
      phase.preflight = {
        observable: false,
        inferredPassed: reqs[0].status !== null,
        note: 'The CORS preflight (OPTIONS) is not visible to JavaScript. A received response to the Authorization+Range GET implies it passed. Check DevTools > Network on Windows.',
      };
      const heads = results.filter((r) => r.entry.label.startsWith('head'));
      const repeat = heads.length === 2 ? sameBytes(heads[0].bytes, heads[1].bytes) : null;
      gate('head-repeat-identical', repeat === null ? false : repeat, true, 'The same Range returns identical bytes twice.');
      phase.content = { looksLikeMp4: heads.length ? looksLikeMp4(heads[0].bytes) : null, headRepeatIdentical: repeat };
      gate('looks-like-mp4', phase.content.looksLikeMp4, false, 'First bytes contain an ftyp box (informational).');
    }
    gate('identity-verifiable', ident.level !== 'unverifiable', false, `Identity level: ${ident.level}. Unverifiable identity means no L2 reuse in M2.`);
    if (phase.metadata && phase.metadata.stableDuringRun !== null) gate('metadata-stable', phase.metadata.stableDuringRun, true, 'Metadata unchanged between the start and end of the run.');
    if (localFixture) {
      phase.localComparison = {
        size: meta.size === null ? 'unavailable' : meta.size === localFixture.sizeBytes ? 'match' : 'mismatch',
        sha256: meta.sha256Checksum === null ? 'unavailable' : eqCi(meta.sha256Checksum, localFixture.sha256) ? 'match' : 'mismatch',
        md5: meta.md5Checksum === null ? 'unavailable' : eqCi(meta.md5Checksum, localFixture.md5) ? 'match' : 'mismatch',
      };
    }
    if (phase.status !== 'stopped') {
      const req = phase.gates.filter((g) => g.required);
      phase.status = req.every((g) => g.pass === true) ? 'passed' : 'failed';
    }
    return finalize();
  }
}
