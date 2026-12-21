// クリップが使う動画の区間 [inUs, outUs)（正規化した動画の時刻、整数マイクロ秒）に、表示できるコマが途切れずにあるかを調べる。
// 仕様: media-index-v1 §3.3・§4（すき間は詰めない・埋めない）、render-plan-v1 §9（PTS_GAP_UNRESOLVED・PTS_DISCONTINUITY）。
// 「コマがある」の判定は lookup.js の findFrameAt と同じ: そのコマの始まり以上、コマの終わりと segment の終わりの早い方より前。

/**
 * @typedef {import('../media-index/build-video-index.js').VideoMediaIndex} VideoMediaIndex
 * @typedef {{startUs: number, endUs: number}} UsRange
 * @typedef {{uncovered: UsRange[], segmentsUsed: number[], crossesSegmentBoundary: boolean}} SourceCoverage
 */

/**
 * @param {VideoMediaIndex} index 検査済みの時刻表
 * @param {number} inUs
 * @param {number} outUs inUs < outUs
 * @returns {SourceCoverage}
 */
export function sourceCoverage(index, inUs, outUs) {
  const segs = index.presentationSegments.map(s => ({ start: s.normalizedStartUs, end: s.normalizedEndUs, startTicks: BigInt(s.sourcePtsStartTicks), endTicks: BigInt(s.sourcePtsEndTicks) }));
  const disp = index.samples.slice().sort((a, b) => a.displayOrderIndex - b.displayOrderIndex);
  /** @type {UsRange[]} */
  const uncovered = [];
  /** @type {Set<number>} */
  const used = new Set();
  let cursor = inUs;
  for (const s of disp) {
    if (cursor >= outUs) break;
    const pts = BigInt(s.ptsTicks);
    const k = segs.findIndex(g => pts >= g.startTicks && pts < g.endTicks);
    if (k < 0) continue; // 検査済みの時刻表では起きない
    const fs = s.normalizedPtsUs;
    const fe = Math.min(s.normalizedPtsUs + s.normalizedDurationUs, segs[k].end);
    if (fe <= cursor) continue;
    if (fs > cursor) uncovered.push({ startUs: cursor, endUs: Math.min(fs, outUs) });
    if (fs < outUs) used.add(k);
    cursor = Math.max(cursor, fe);
  }
  if (cursor < outUs) uncovered.push({ startUs: cursor, endUs: outUs });
  const segmentsUsed = [...used].sort((a, b) => a - b);
  return { uncovered: uncovered.filter(r => r.startUs < r.endUs), segmentsUsed, crossesSegmentBoundary: segmentsUsed.length > 1 };
}
