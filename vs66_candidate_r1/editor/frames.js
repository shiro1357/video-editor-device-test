// 時刻（整数マイクロ秒）とコマ番号の対応。純粋な関数。コマの格子は edit-core の frameToUs・usToFrame だけを使う。
import { frameToUs, usToFrame } from '../edit-core/index.js';
import { speedOf } from '../project/speed.js';

/** @typedef {{num: number, den: number}} Rational */
/** @typedef {{id: string, assetId: string, timelineStartUs: number, timelineEndUs: number, sourceInUs: number, sourceOutUs: number}} ClipSpan */

/** シークの時刻を、コマの始まりから少しだけ後ろにする量。マイクロ秒の丸め・元動画の時刻の刻みで、1 つ前のコマが選ばれるのを避ける（実験的な値）。 */
export const SEEK_INSET_US = 2000;

/** タイムラインが受け取れる速さか（1〜1000 コマ/秒）。始めるとき・開き直すときの両方で使う。 @param {Rational} r */
export const isPlayableRate = r => r.num >= r.den && r.num <= 1000 * r.den;

/** その時刻以後に始まる最初のコマ（frameToUs(k) >= tUs となる最小の k）。 @param {number} tUs @param {Rational} rate */
export function frameAtOrAfter(tUs, rate) {
  const k = usToFrame(tUs, rate);
  return frameToUs(k, rate) < tUs ? k + 1 : k;
}

/** 全体の長さを含む最小のコマ数（空なら 1。タイムラインは 1 コマ以上が要る）。 @param {number} durationUs @param {Rational} rate */
export const frameCountFor = (durationUs, rate) => Math.max(1, frameAtOrAfter(durationUs, rate));

/**
 * タイムラインへ渡すクリップの境目のコマ番号（重複なしの昇順。両端 0・最後は元からの吸着があるので入れない）。隙間があれば、その両側。
 * @param {readonly ClipSpan[]} clips @param {Rational} rate @param {number} frameCount
 */
export function cutFrames(clips, rate, frameCount) {
  const set = new Set();
  for (const c of clips) for (const t of [c.timelineStartUs, c.timelineEndUs]) {
    const k = frameAtOrAfter(t, rate);
    if (k > 0 && k < frameCount) set.add(k);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * 時刻 tUs の下にあるクリップ（半開区間）。無ければ null。前後の場面が混ざる時間は、後ろの場面（clips は並びの順）。
 * @template {ClipSpan} T @param {readonly T[]} clips @param {number} tUs @returns {T|null}
 */
export const clipAt = (clips, tUs) => {
  const first = clips.find(c => c.timelineStartUs <= tUs && tUs < c.timelineEndUs) || null;
  const next = /** @type {any} */ (first && clips[clips.indexOf(first) + 1]);
  return next && next.crossfadeInUs && next.timelineStartUs <= tUs ? next : first;
};

/**
 * コマ k を見せるためのシークの時刻。どのクリップかは「コマの始まりの時刻」で決め、そのクリップの中で少しだけ後ろにずらす。
 * 隙間のコマなら、次のクリップの始まりより手前で止める（次のクリップの絵を先に出さない。D-069）。
 * @param {readonly ClipSpan[]} clips @param {number} k @param {Rational} rate @param {number} durationUs
 */
export function seekUsForFrame(clips, k, rate, durationUs) {
  const t = frameToUs(k, rate);
  const len = frameToUs(k + 1, rate) - t;
  const c = clipAt(clips, t);
  const end = c ? c.timelineEndUs : clips.reduce((m, x) => (x.timelineStartUs > t && x.timelineStartUs < m ? x.timelineStartUs : m), durationUs);
  // 速さを変えた場面では、「元の動画の時刻で」同じ量だけ後ろになるようにずらす
  const speed = c && speedOf(c), inset = speed ? Math.ceil(SEEK_INSET_US * speed.den / speed.num) : SEEK_INSET_US;
  return Math.max(0, Math.min(t + Math.min(inset, Math.floor(len / 4)), end - 1));
}

/** 再生の時計の時刻 → 表示するコマ（最後のコマまで）。 @param {number} tUs @param {Rational} rate @param {number} frameCount */
export const frameForPlayback = (tUs, rate, frameCount) => Math.min(frameCount - 1, usToFrame(Math.max(0, Math.floor(tUs)), rate));
