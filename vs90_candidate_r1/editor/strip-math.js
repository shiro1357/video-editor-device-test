// クリップの帯の計算。純粋な関数（DOM に触らない）。単位は CSS px。
// 再生ヘッドは帯の中央に固定。x = 幅/2 + (コマ番号 − 今の位置) × 1 コマの px（timeline_only.html の目盛りと同じ式）。

/** タップとみなす移動の上限（px）。これを超えたら横ドラッグ（実験的な値）。 */
export const TAP_SLOP_PX = 6;
/** つまみの触る幅（px）。 */
export const HANDLE_PX = 44;

/** @typedef {{pos: number, pxPerFrame: number, width: number}} StripView */

/** 時刻 → 小数のコマ番号。 @param {number} tUs @param {{num: number, den: number}} rate */
export const usToFramePos = (tUs, rate) => tUs * rate.num / (rate.den * 1e6);
/** コマ番号（小数も可） → x 座標。 @param {number} frame @param {StripView} v */
export const frameToX = (frame, v) => v.width / 2 + (frame - v.pos) * v.pxPerFrame;
/** x 座標 → 小数のコマ番号。 @param {number} x @param {StripView} v */
export const xToFrame = (x, v) => v.pos + (x - v.width / 2) / v.pxPerFrame;
/** つまみの移動（px） → コマ数（最も近い整数）。 @param {number} dx @param {number} pxPerFrame */
export const dragFrames = (dx, pxPerFrame) => { const n = Math.round(dx / pxPerFrame); return n === 0 ? 0 : n; };

/**
 * 見えている範囲のクリップ。x0・x1 は本当の端、drawX0・drawX1 は描く範囲（画面の外に大きくはみ出す分は切る）。
 * @template {{id: string, timelineStartUs: number, timelineEndUs: number}} T
 * @param {readonly T[]} clips 時刻の順 @param {{num: number, den: number}} rate @param {StripView} v @param {number} [margin] 画面の外に余分に描く幅
 */
export function visibleClips(clips, rate, v, margin = 60) {
  const out = [];
  for (let i = 0; i < clips.length; i++) {
    const x0 = frameToX(usToFramePos(clips[i].timelineStartUs, rate), v), x1 = frameToX(usToFramePos(clips[i].timelineEndUs, rate), v);
    if (x1 <= -margin || x0 >= v.width + margin) continue;
    out.push({ clip: clips[i], index: i, x0, x1, drawX0: Math.max(x0, -margin), drawX1: Math.min(x1, v.width + margin) });
  }
  return out;
}

/** 押した所のクリップ（無ければ null）。前後の場面が混ざる所は、後ろの場面。 @template {{id: string, timelineStartUs: number, timelineEndUs: number}} T @param {readonly T[]} clips @param {{num: number, den: number}} rate @param {StripView} v @param {number} x @returns {T|null} */
export function hitClip(clips, rate, v, x) {
  const f = xToFrame(x, v);
  return clips.reduce((/** @type {T|null} */ found, c) => (usToFramePos(c.timelineStartUs, rate) <= f && f < usToFramePos(c.timelineEndUs, rate) && (!found || c.timelineStartUs > found.timelineStartUs) ? c : found), null);
}

/** 両端のつまみの触る範囲の左端。端を中心に置き、クリップが狭いときは外側へ逃がして重ならないようにする。 @param {number} x0 @param {number} x1 */
export function handleLefts(x0, x1) {
  const mid = (x0 + x1) / 2, h = HANDLE_PX / 2;
  return { start: Math.min(x0 + h, mid) - HANDLE_PX, end: Math.max(x1 - h, mid) };
}

/** 指の動きがタップの範囲を超えたか。 @param {number} dx @param {number} dy */
export const exceedsTap = (dx, dy) => Math.hypot(dx, dy) > TAP_SLOP_PX;
