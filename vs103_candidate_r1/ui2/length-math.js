// 長さの数字入力（VS-95）の計算。純粋な関数。画面の要素には触らない。時刻は整数マイクロ秒。
// 終わりの端だけを動かす。いちばん近いコマに合わせ、最短は 1 コマ、最長は素材の使える分まで（素材の終わりは、コマの途中でも端ちょうどまで出せる）。
import { frameToUs, snapToFrame, usToFrame } from '../edit-core/frame-grid.js';
import { maxTimelineLength, speedOf } from '../project/speed.js';
import { curveMaxLength, mirrorCurve } from '../project/speed-curve.js';

/** 速さで長さを合わせるときの、速さの範囲（10 %〜10000 %。speed-rate.js と同じ） */
const SLOWEST = 10, FASTEST = 100;
/** 入れられる秒のきざみ（0.01 秒）の半分。これより小さい差は、同じ値とみなす */
const HALF_STEP_US = 5000;

const lengthOf = (/** @type {any} */ c) => c.timelineEndUs - c.timelineStartUs;

/** 今の速さのまま、終わりの端を伸ばせる、いちばん長い長さ。素材の無い物（文字・写真）は Infinity。 @param {any} clip @param {number} sourceEndUs 素材の使える終わり */
export function longestLength(clip, sourceEndUs) {
  if (clip.sourceInUs === undefined) return Infinity;
  const { reversed, speedCurve: curve, sourceInUs: a, sourceOutUs: b } = clip;
  const max = curve ? (reversed ? curveMaxLength(mirrorCurve(curve, 0), -b, 'end', 0) : curveMaxLength(curve, a, 'end', sourceEndUs))
    : maxTimelineLength(reversed ? b : Math.max(0, sourceEndUs - a), speedOf(clip) || { num: b - a, den: lengthOf(clip) });
  return Math.max(max, lengthOf(clip)); // 使える終わりより先まで使っている物でも、今より短い値は「最長」にしない
}

/** 秒の表示（0.01 秒まで。切り捨て = 示した値を入れれば、必ず入る）。 @param {number} us */
export const secondsFloor = us => (Math.floor(us / 1e4) / 100).toFixed(2);
/** 今の長さの表示。 @param {number} us */
export const seconds = us => (Math.round(us / 1e4) / 100).toFixed(2);

/** 欲しい終わりに、いちばん近いコマの境目（最短 1 コマ）。 @param {any} clip @param {number} wantUs 長さ @param {{num: number, den: number}} rate */
function gridLength(clip, wantUs, rate) {
  const start = clip.timelineStartUs, oneFrame = Math.floor(1e6 * rate.den / rate.num);
  let k = snapToFrame(start + wantUs, rate, 'nearest').frame, least = usToFrame(start, rate) + 1;
  while (frameToUs(least, rate) - start < oneFrame) least++;
  k = Math.max(k, least);
  return frameToUs(k, rate) - start;
}

/**
 * 長さ sec 秒にするための、終わりの端の移動量。
 * @param {any} clip @param {number} sec @param {{rate: {num: number, den: number}, sourceEndUs: number}} o
 * @returns {{ok: true, deltaUs: number} | {ok: false, longestUs: number}} deltaUs が 0 なら、変わらない。ok: false は、素材が足りない
 */
export function planLength(clip, sec, { rate, sourceEndUs }) {
  const want = Math.round(sec * 1e6), now = lengthOf(clip), longest = longestLength(clip, sourceEndUs);
  if (seconds(want) === seconds(now)) return { ok: true, deltaUs: 0 };
  if (want >= longest + HALF_STEP_US) return { ok: false, longestUs: longest };
  return { ok: true, deltaUs: Math.min(gridLength(clip, want, rate), longest) - now };
}

/**
 * 使う元の範囲を変えずに、速さで長さ sec 秒に合わせる。
 * @param {any} clip @param {number} sec @param {{num: number, den: number}} frameRate
 * @returns {{ok: true, rate: {num: number, den: number}|null} | {ok: false, shortestUs: number, longestUs: number}} rate は setClipSpeed・setItemSpeed に渡す値。null なら、変わらない
 */
export function planSpeed(clip, sec, frameRate) {
  const source = clip.sourceOutUs - clip.sourceInUs, want = Math.round(sec * 1e6), now = lengthOf(clip);
  if (seconds(want) === seconds(now)) return { ok: true, rate: null };
  const oneFrame = Math.ceil(1e6 * frameRate.den / frameRate.num), shortestUs = Math.max(Math.ceil(source / FASTEST), oneFrame), longestUs = source * SLOWEST;
  if (want <= shortestUs - HALF_STEP_US || want >= longestUs + HALF_STEP_US) return { ok: false, shortestUs, longestUs };
  const length = Math.max(shortestUs, Math.min(longestUs, gridLength(clip, want, frameRate)));
  return { ok: true, rate: length === now ? null : { num: source, den: length } };
}
