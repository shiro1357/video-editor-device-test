// Pre-flight planning of the P1 Range requests. The plan is made BEFORE any media request is
// issued, so a small file can never be fetched whole and then judged afterwards.
//
//  - The file size must be known (from metadata). Never guess it and request a fixed 4 KiB.
//  - Every range is at most 1/8 of the file; three requests therefore total at most 3/8.
//  - If that leaves fewer than MIN_RANGE_BYTES per range, the file is too small to verify safely
//    and P1 is refused without any media request.
export const DEFAULT_RANGE_BYTES = 4096;
export const MIN_RANGE_BYTES = 64;       // enough for an MP4 'ftyp' box check and a meaningful Range test
export const MAX_RANGE_FRACTION = 8;     // each range <= fileSize / 8

export function planP1Ranges({ fileSize, rangeBytes = DEFAULT_RANGE_BYTES }) {
  if (fileSize === 0) return { ok: false, code: 'FILE_TOO_SMALL', message: 'The file is empty (0 bytes).' };
  if (!Number.isSafeInteger(fileSize) || fileSize < 0) {
    return { ok: false, code: 'SIZE_UNKNOWN', message: 'The file size is unknown (not in the metadata). P1 will not request a fixed-size range without knowing the size.' };
  }
  const r = Math.min(rangeBytes, Math.floor(fileSize / MAX_RANGE_FRACTION));
  if (!Number.isSafeInteger(r) || r < MIN_RANGE_BYTES) {
    return { ok: false, code: 'FILE_TOO_SMALL', message: `The file is too small to verify Range requests safely without fetching a large part of it (size ${fileSize} bytes; at least ${MIN_RANGE_BYTES * MAX_RANGE_FRACTION} bytes are needed).` };
  }
  const ranges = [
    { label: 'head-1', start: 0, end: r },
    { label: 'tail', start: fileSize - r, end: fileSize },
    { label: 'head-2', start: 0, end: r },
  ];
  const plannedTotalBytes = ranges.reduce((s, x) => s + (x.end - x.start), 0);
  // Invariants (cannot fail for r <= size/8, kept as a last line of defence):
  if (ranges.some((x) => x.end - x.start >= fileSize) || plannedTotalBytes >= fileSize) {
    return { ok: false, code: 'FILE_TOO_SMALL', message: 'The planned requests would reach the whole file.' };
  }
  return { ok: true, rangeBytes: r, plannedTotalBytes, fileSizeBytes: fileSize, plannedFraction: Math.round((plannedTotalBytes / fileSize) * 1e6) / 1e6, ranges };
}
