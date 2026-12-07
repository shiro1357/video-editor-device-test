// Validation of a Range response BEFORE its body is read.
// Policy: anything other than a consistent 206 is a stop condition. There is no fallback
// to whole-file download, ever.
import { parseContentRange } from './range-math.js';

export const STOP_CODES = Object.freeze({
  FULL_RESPONSE_200: 'FULL_RESPONSE_200',
  STATUS_NOT_PARTIAL: 'STATUS_NOT_PARTIAL',
  RANGE_NOT_SATISFIABLE: 'RANGE_NOT_SATISFIABLE',
  AUTH_FAILED: 'AUTH_FAILED',
  HTTP_ERROR: 'HTTP_ERROR',
  CONTENT_RANGE_MISSING_OR_UNREADABLE: 'CONTENT_RANGE_MISSING_OR_UNREADABLE',
  CONTENT_RANGE_INVALID: 'CONTENT_RANGE_INVALID',
  CONTENT_RANGE_START_MISMATCH: 'CONTENT_RANGE_START_MISMATCH',
  CONTENT_RANGE_END_MISMATCH: 'CONTENT_RANGE_END_MISMATCH',
  TOTAL_SIZE_MISMATCH: 'TOTAL_SIZE_MISMATCH',
  CONTENT_LENGTH_MISMATCH: 'CONTENT_LENGTH_MISMATCH',
  CONTENT_ENCODING_NOT_IDENTITY: 'CONTENT_ENCODING_NOT_IDENTITY',
  ETAG_CHANGED: 'ETAG_CHANGED',
});

/** 429 and 5xx may be retried (bounded). Everything else is final. */
export function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status <= 599);
}

function fail(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

/**
 * @param {object} p
 * @param {number} p.status
 * @param {(name:string)=>string|null} p.getHeader  case-insensitive header getter
 * @param {number} p.start  requested start (inclusive)
 * @param {number} p.end    requested end (EXCLUSIVE)
 * @param {number|null} [p.knownTotal]  total size known from metadata / earlier responses
 * @param {string|null} [p.expectedEtag] ETag seen earlier in this session
 */
export function validateRangeResponse({ status, getHeader, start, end, knownTotal = null, expectedEtag = null }) {
  if (status === 200) {
    return fail(STOP_CODES.FULL_RESPONSE_200,
      'Server answered a Range request with 200 (full response). Body is NOT read; remote tests stop.', { httpStatus: status });
  }
  if (status === 416) return fail(STOP_CODES.RANGE_NOT_SATISFIABLE, 'Range not satisfiable (416).', { httpStatus: status });
  if (status === 401 || status === 403) return fail(STOP_CODES.AUTH_FAILED, `Authorization failed (${status}).`, { httpStatus: status });
  if (status !== 206) {
    if (status >= 200 && status < 300) return fail(STOP_CODES.STATUS_NOT_PARTIAL, `Unexpected success status ${status} (expected 206).`, { httpStatus: status });
    return fail(STOP_CODES.HTTP_ERROR, `HTTP error status ${status}.`, { httpStatus: status, retryable: isRetryableStatus(status) });
  }

  const enc = getHeader('content-encoding');
  if (enc !== null && enc.trim() !== '' && enc.trim().toLowerCase() !== 'identity') {
    return fail(STOP_CODES.CONTENT_ENCODING_NOT_IDENTITY, 'Response is content-encoded; byte ranges cannot be validated.', { httpStatus: status });
  }

  const crRaw = getHeader('content-range');
  if (crRaw === null) {
    return fail(STOP_CODES.CONTENT_RANGE_MISSING_OR_UNREADABLE,
      'Content-Range is missing or not readable from JavaScript (CORS expose-headers?).', { httpStatus: status });
  }
  const cr = parseContentRange(crRaw);
  if (!cr || cr.unsatisfied) return fail(STOP_CODES.CONTENT_RANGE_INVALID, 'Content-Range is malformed.', { httpStatus: status });

  if (cr.start !== start) {
    return fail(STOP_CODES.CONTENT_RANGE_START_MISMATCH, 'Content-Range start differs from the requested start.', { httpStatus: status });
  }
  if (cr.total !== null && knownTotal !== null && cr.total !== knownTotal) {
    return fail(STOP_CODES.TOTAL_SIZE_MISMATCH, 'Content-Range total differs from the known total size.', { httpStatus: status });
  }
  // The end must equal the requested end, except when the request ran past EOF and the
  // server clamped it to the total size (only possible when the total is known).
  const reqEnd = end;
  const gotEnd = cr.endExclusive;
  const clampedAtEof = cr.total !== null && reqEnd > cr.total && gotEnd === cr.total;
  if (!(gotEnd === reqEnd || clampedAtEof)) {
    return fail(STOP_CODES.CONTENT_RANGE_END_MISMATCH, 'Content-Range end differs from the requested end.', { httpStatus: status });
  }

  const bodyLength = cr.endExclusive - cr.start;
  const clRaw = getHeader('content-length');
  if (clRaw !== null) {
    const cl = Number(clRaw);
    if (!Number.isSafeInteger(cl) || cl !== bodyLength) {
      return fail(STOP_CODES.CONTENT_LENGTH_MISMATCH, 'Content-Length differs from the Content-Range length.', { httpStatus: status });
    }
  }

  const etag = getHeader('etag');
  if (etag !== null && expectedEtag !== null && etag !== expectedEtag) {
    return fail(STOP_CODES.ETAG_CHANGED, 'ETag changed between responses; the file may have been replaced.', { httpStatus: status });
  }

  return {
    ok: true,
    observed: {
      httpStatus: status,
      contentRange: { start: cr.start, endExclusive: cr.endExclusive, total: cr.total },
      bodyLength,
      contentLengthPresent: clRaw !== null,
      etag, // internal use only; never copied into reports
      acceptRangesPresent: getHeader('accept-ranges') !== null,
    },
  };
}
