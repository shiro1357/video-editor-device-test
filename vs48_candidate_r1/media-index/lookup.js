// 時刻表から、時刻 t（整数マイクロ秒）に表示するコマと、デコードを始めるキーフレームを探す。
// 仕様: docs/design/media-index-v1.md §4 の 5・6。該当が無いときに前のコマで代用しない。

import { MediaIndexError } from './errors.js';
import { validateVideoIndex } from './validate-video-index.js';

/**
 * @typedef {import('./build-video-index.js').VideoMediaIndex} VideoMediaIndex
 * @typedef {import('./build-video-index.js').VideoSampleEntry} VideoSampleEntry
 * @typedef {{found: true, sample: VideoSampleEntry, segmentIndex: number, frameStartUs: number, frameEndUs: number}} FrameHit
 * @typedef {{found: false, reason: 'before-first-frame'|'outside-segment'|'in-gap'|'after-frame-end'}} FrameMiss
 * @typedef {{
 *   findFrameAt: (tUs: number) => FrameHit|FrameMiss,
 *   findDecodeStart: (sampleIndex: number) => VideoSampleEntry,
 *   usableEndUs: () => number,
 *   displayOrder: () => VideoSampleEntry[]
 * }} FrameLookup
 */

/**
 * 「使える終わりの時刻」: segment の終わりと、最後に表示されるコマの終わりの、早い方。
 * durationUs と normalizedEndUs は書き換えない（仕様どおり segment の終わりのまま）。
 * @param {VideoMediaIndex} index
 * @returns {number}
 */
export function usableEndUs(index) {
  const segs = index.presentationSegments;
  const segEnd = segs[segs.length - 1].normalizedEndUs;
  let lastEnd = -Infinity;
  for (const s of index.samples) {
    const e = s.normalizedPtsUs + s.normalizedDurationUs;
    if (e > lastEnd) lastEnd = e;
  }
  return Math.min(segEnd, lastEnd);
}

/**
 * 検査済みの時刻表から探索用の表を作る。検査に通らない時刻表は INDEX_INVALID。
 * @param {VideoMediaIndex} index
 * @returns {FrameLookup}
 */
export function createFrameLookup(index) {
  const check = validateVideoIndex(index);
  if (!check.valid) {
    throw new MediaIndexError('INDEX_INVALID', '時刻表が検査に通らない: ' + check.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: check.errors });
  }
  const n = index.samples.length;
  /** @type {VideoSampleEntry[]} */
  const disp = new Array(n);
  for (const s of index.samples) disp[s.displayOrderIndex] = s;
  const starts = disp.map(s => s.normalizedPtsUs);
  const segs = index.presentationSegments.map(s => ({ start: s.normalizedStartUs, end: s.normalizedEndUs, startTicks: BigInt(s.sourcePtsStartTicks), endTicks: BigInt(s.sourcePtsEndTicks) }));
  /** @param {VideoSampleEntry} s */
  const segOf = s => {
    const pts = BigInt(s.ptsTicks);
    if (s.displayOrderIndex === 0 && pts < segs[0].startTicks) return 0; // 区間の始まりにかかるコマ（D-074）
    for (let k = 0; k < segs.length; k++) if (pts >= segs[k].startTicks && pts < segs[k].endTicks) return k;
    return -1; // 検査済みなので起きない
  };
  // 復号順の配列（配列の位置 = decodeOrderIndex）と、各位置以前で最後のキーフレームの位置
  const decode = index.samples;
  const prevSync = new Array(n);
  let lastSync = -1;
  for (let i = 0; i < n; i++) { if (decode[i].isSyncSample) lastSync = i; prevSync[i] = lastSync; }
  /** @type {Map<number, VideoSampleEntry>} */
  const bySampleIndex = new Map(decode.map(s => [s.sampleIndex, s]));
  const end = usableEndUs(index);

  return {
    findFrameAt(tUs) {
      if (typeof tUs !== 'number' || !Number.isSafeInteger(tUs)) throw new MediaIndexError('INPUT_INVALID', '時刻は整数マイクロ秒（安全な整数）', { tUs: String(tUs) });
      // normalizedPtsUs <= t で最大のコマ（二分探索）
      let lo = 0, hi = n - 1, k = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (starts[mid] <= tUs) { k = mid; lo = mid + 1; } else hi = mid - 1;
      }
      if (k < 0) return { found: false, reason: 'before-first-frame' };
      const s = disp[k];
      const sg = segOf(s);
      if (sg < 0 || tUs < segs[sg].start || tUs >= segs[sg].end) return { found: false, reason: 'outside-segment' };
      const frameEnd = s.normalizedPtsUs + s.normalizedDurationUs;
      if (tUs >= frameEnd) return { found: false, reason: k < n - 1 ? 'in-gap' : 'after-frame-end' };
      return { found: true, sample: s, segmentIndex: sg, frameStartUs: s.normalizedPtsUs, frameEndUs: Math.min(frameEnd, segs[sg].end) };
    },
    findDecodeStart(sampleIndex) {
      const s = bySampleIndex.get(sampleIndex);
      if (!s) throw new MediaIndexError('INPUT_INVALID', 'sampleIndex ' + sampleIndex + ' のコマが無い');
      const j = prevSync[s.decodeOrderIndex];
      // 途中から切り出した動画の最初の方のコマ（D-074）は、キーフレームが見せない側にあり、この表からは分からない
      if (j < 0) throw new MediaIndexError('INDEX_INVALID', '復号順でこのコマより前にキーフレームが無い', { sampleIndex });
      return decode[j];
    },
    usableEndUs() { return end; },
    displayOrder() { return disp.slice(); }
  };
}
