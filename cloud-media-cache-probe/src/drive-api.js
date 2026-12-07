// Minimal Google Drive v3 access for the probe (metadata + media URL building).
// The file ID only ever appears inside request URLs; it is never logged or reported.
import { readBodyBounded, stopTransfer } from './body-guard.js';
import { isRetryableStatus } from './range-validate.js';
import { backoffMs } from './range-client.js';

export const DRIVE_BASE = 'https://www.googleapis.com';
export const METADATA_FIELDS = 'size,version,modifiedTime,headRevisionId,md5Checksum,sha256Checksum,mimeType';
const MAX_METADATA_BYTES = 64 * 1024;

export function metadataUrl(base, fileId) {
  return `${base}/drive/v3/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(METADATA_FIELDS)}&supportsAllDrives=true`;
}
export function mediaUrl(base, fileId) {
  return `${base}/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
}
export const authHeaders = (token) => ({ Authorization: `Bearer ${token}` });

function pickString(v) { return typeof v === 'string' && v.length > 0 ? v : null; }

export function normalizeMetadata(json) {
  const sizeNum = typeof json?.size === 'string' ? Number(json.size) : typeof json?.size === 'number' ? json.size : NaN;
  return {
    size: Number.isSafeInteger(sizeNum) && sizeNum >= 0 ? sizeNum : null,
    version: pickString(json?.version),
    modifiedTime: pickString(json?.modifiedTime),
    headRevisionId: pickString(json?.headRevisionId),
    md5Checksum: pickString(json?.md5Checksum),
    sha256Checksum: pickString(json?.sha256Checksum),
    mimeType: pickString(json?.mimeType),
  };
}

/** Which metadata fields were returned (booleans only, safe to report). */
export function fieldsPresent(meta) {
  return {
    size: meta.size !== null, version: meta.version !== null, modifiedTime: meta.modifiedTime !== null,
    headRevisionId: meta.headRevisionId !== null, md5Checksum: meta.md5Checksum !== null,
    sha256Checksum: meta.sha256Checksum !== null, mimeType: meta.mimeType !== null,
  };
}

export async function fetchMetadata({ fetchFn = globalThis.fetch?.bind(globalThis), base = DRIVE_BASE, fileId, token, killSwitch, maxRetries = 2, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => performance.now(), label = 'metadata' }) {
  const entry = { label, attempts: 0, status: null, result: null, bodyBytesReceived: 0 /* cumulative over attempts */, timings: { headersMs: null, completeMs: null } };
  const finish = (ok, code, message, extra = {}) => {
    entry.result = ok ? 'ok' : code;
    if (!ok) killSwitch?.trip(code);
    return ok ? { ok: true, entry, ...extra } : { ok: false, code, message, entry };
  };
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (killSwitch?.tripped) return finish(false, 'KILLED', `Remote tests are stopped (${killSwitch.reason}).`);
    entry.attempts = attempt + 1;
    const controller = new AbortController();
    killSwitch?.register(controller);
    const t0 = now();
    try {
      let response;
      try {
        response = await fetchFn(metadataUrl(base, fileId), {
          method: 'GET', headers: { ...authHeaders(token), Accept: 'application/json' },
          cache: 'no-store', credentials: 'omit', mode: 'cors', signal: controller.signal,
        });
      } catch (e) {
        if (killSwitch?.tripped) return finish(false, 'KILLED', 'Request aborted by the kill switch.');
        entry.errorKind = e && typeof e.name === 'string' ? e.name : 'Error';
        if (attempt < maxRetries) { await sleep(backoffMs(attempt)); continue; }
        return finish(false, 'NETWORK_ERROR', 'Network or CORS error while reading metadata.');
      }
      entry.timings.headersMs = now() - t0;
      entry.status = response.status;
      if (response.status === 401 || response.status === 403) {
        entry.transfer = await stopTransfer({ response, controller, now, reason: 'auth' });
        return finish(false, 'AUTH_FAILED', `Metadata request was refused (${response.status}). With drive.file the file must be selected through the Picker.`);
      }
      if (response.status === 404) {
        entry.transfer = await stopTransfer({ response, controller, now, reason: 'not-found' });
        return finish(false, 'FILE_NOT_ACCESSIBLE', 'File not found or not accessible with the granted scope (404).');
      }
      if (response.status !== 200) {
        entry.transfer = await stopTransfer({ response, controller, now, reason: 'status' });
        if (isRetryableStatus(response.status) && attempt < maxRetries) { await sleep(backoffMs(attempt)); continue; }
        return finish(false, 'HTTP_ERROR', `Metadata request failed (${response.status}).`);
      }
      const cl = response.headers.get('content-length');
      if (cl !== null && Number(cl) > MAX_METADATA_BYTES) {
        entry.transfer = await stopTransfer({ response, controller, now, reason: 'metadata-too-large' });
        return finish(false, 'METADATA_TOO_LARGE', 'Metadata response is unexpectedly large.');
      }
      const body = await readBodyBounded(response, { expectedLength: MAX_METADATA_BYTES, exact: false, controller, now });
      entry.bodyBytesReceived += body.jsReceivedBytes;
      entry.timings.completeMs = now() - t0;
      if (!body.ok) {
        if (body.retryable && attempt < maxRetries) { await sleep(backoffMs(attempt)); continue; }
        return finish(false, body.code, `Metadata body failed (${body.code}).`);
      }
      let json;
      try { json = JSON.parse(new TextDecoder().decode(body.bytes)); } catch { return finish(false, 'METADATA_PARSE_ERROR', 'Metadata is not valid JSON.'); }
      return finish(true, null, null, { meta: normalizeMetadata(json) });
    } finally {
      killSwitch?.unregister(controller);
    }
  }
  return finish(false, 'NETWORK_ERROR', 'Retries exhausted.');
}
