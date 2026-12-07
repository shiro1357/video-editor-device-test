// Range arithmetic. Internal representation is always [start, end) (end exclusive).
// HTTP Range / Content-Range use inclusive end, so every conversion happens here only.

export function assertSafeNonNegInt(n, name) {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
}

/** [start, end) -> "bytes=start-(end-1)". Throws for empty or inverted ranges. */
export function toHttpRangeHeader(start, end) {
  assertSafeNonNegInt(start, 'start');
  assertSafeNonNegInt(end, 'end');
  if (end <= start) throw new RangeError('end must be greater than start (empty range is not allowed)');
  return `bytes=${start}-${end - 1}`;
}

export function expectedLength(start, end) {
  assertSafeNonNegInt(start, 'start');
  assertSafeNonNegInt(end, 'end');
  if (end <= start) throw new RangeError('end must be greater than start');
  return end - start;
}

/**
 * Parse a Content-Range header value.
 * Returns null when malformed.
 *  - satisfied:   { unsatisfied:false, start, endInclusive, endExclusive, total|null }
 *  - unsatisfied: { unsatisfied:true, total }   ("bytes *\/1234", normally with 416)
 */
export function parseContentRange(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  let m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(v);
  if (m) {
    const start = Number(m[1]);
    const endInclusive = Number(m[2]);
    const total = m[3] === '*' ? null : Number(m[3]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(endInclusive)) return null;
    if (endInclusive < start) return null;
    if (total !== null && (!Number.isSafeInteger(total) || endInclusive >= total)) return null;
    return { unsatisfied: false, start, endInclusive, endExclusive: endInclusive + 1, total };
  }
  m = /^bytes \*\/(\d+)$/.exec(v);
  if (m) {
    const total = Number(m[1]);
    if (!Number.isSafeInteger(total)) return null;
    return { unsatisfied: true, total };
  }
  return null;
}
