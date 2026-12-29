// 場面の速さ（0.5・1・2・4 倍。VS-45、D-089）。純粋な関数。時刻は整数マイクロ秒で、計算は整数（BigInt）だけ。
// 編集データに速さの項目は無い。速さは (sourceOutUs − sourceInUs) / (timelineEndUs − timelineStartUs)（Project Model v1 §6）。
// - 1 倍は、2 つの長さがちょうど同じときだけ。
// - ほかの 3 つは、丸めの分（下の式で 2 マイクロ秒 × 分子・分母の大きい方まで）のずれを許す。分割（v1 §6.1 の丸め）と長さ調整では、ずれは増えない。
// - 元の区間が無いもの（写真の場面など）は 1 倍として扱う。
// - 速さの点の並び（speedCurve。番号 8）がある場面は、4 つの値のどれでもない。時刻の変換は speed-curve.js が計算し、ここが入口になる。
import { curveEdge, curveFits, curveOffsetAt, curveSourceAt, mirrorCurve } from './speed-curve.js';

/** 使える速さ。num/den が速さ（元の長さ ÷ 帯の長さ）。 */
export const SPEEDS = Object.freeze([
  Object.freeze({ value: 0.5, num: 1, den: 2 }), Object.freeze({ value: 1, num: 1, den: 1 }),
  Object.freeze({ value: 2, num: 2, den: 1 }), Object.freeze({ value: 4, num: 4, den: 1 })
]);
const ONE = SPEEDS[1];

/** @typedef {{timelineStartUs: number, timelineEndUs: number, sourceInUs: number, sourceOutUs: number}} Ranges */

/** 正の分数を、最も近い整数（同点は偶数側）に。 @param {bigint} n n ≥ 0 @param {bigint} d d > 0 */
function roundHalfEven(n, d) {
  const q = n / d, r2 = (n - q * d) * 2n;
  return r2 < d ? q : r2 > d ? q + 1n : q % 2n === 0n ? q : q + 1n;
}

/** クリップの速さ。4 つのどれでもなければ null。 @param {any} clip @returns {typeof SPEEDS[number]|null} */
export function speedOf(clip) {
  if (clip.sourceInUs === undefined || clip.sourceOutUs === undefined) return ONE;
  if (clip.speedCurve) return null;
  const s = clip.sourceOutUs - clip.sourceInUs, t = clip.timelineEndUs - clip.timelineStartUs;
  if (s === t) return ONE;
  return SPEEDS.find(x => x !== ONE && Math.abs(s * x.den - t * x.num) <= 2 * Math.max(x.num, x.den)) || null;
}

/** 速さの値（元の長さ ÷ 帯の長さ）。4 つの値なら、ちょうどその数。速度カーブがあれば平均。 @param {any} clip @returns {number} */
export function speedValue(clip) {
  return speedOf(clip)?.value ?? (clip.sourceOutUs - clip.sourceInUs) / (clip.timelineEndUs - clip.timelineStartUs);
}

/** 再生と書き出しで扱える速さか（4 つの値か、10 %〜10000 %。丸めの分は許す）。 @param {any} clip */
export function isPlayableSpeed(clip) {
  if (clip.speedCurve) return curveFits(clip);
  if (speedOf(clip)) return true;
  const s = clip.sourceOutUs - clip.sourceInUs, t = clip.timelineEndUs - clip.timelineStartUs;
  // 1 倍との差が丸めの分しかないものは、速さの指定ではなく壊れた値として断る（1 倍は、2 つの長さがちょうど同じ）
  return t > 0 && s > 0 && Math.abs(s - t) > 2 && s * 10 >= t - 20 && s <= t * 100 + 200;
}

/** 速さが 1 倍でないか（この場面は、組の音のクリップを持たない）。速度カーブは、長さが同じでも 1 倍でない。 @param {any} clip */
export const isSpeedChanged = clip => clip.sourceInUs !== undefined && (!!clip.speedCurve || clip.sourceOutUs - clip.sourceInUs !== clip.timelineEndUs - clip.timelineStartUs);

/** 元の長さ → その速さの帯の長さ。 @param {number} sourceUs @param {{num: number, den: number}} speed */
export const timelineLengthFor = (sourceUs, speed) => Number(roundHalfEven(BigInt(sourceUs) * BigInt(speed.den), BigInt(speed.num)));

/** 帯の長さ → その速さの元の長さ。 @param {number} timelineUs @param {{num: number, den: number}} speed */
export const sourceLengthFor = (timelineUs, speed) => Number(roundHalfEven(BigInt(timelineUs) * BigInt(speed.num), BigInt(speed.den)));

/** 元の長さが sourceUs を超えない、いちばん長い帯の長さ。 @param {number} sourceUs @param {{num: number, den: number}} speed */
export function maxTimelineLength(sourceUs, speed) {
  let t = Number(BigInt(sourceUs) * BigInt(speed.den) / BigInt(speed.num));
  while (sourceLengthFor(t + 1, speed) <= sourceUs) t++;
  while (t > 0 && sourceLengthFor(t, speed) > sourceUs) t--;
  return t;
}

/**
 * 編集の時刻 → 元の動画の時刻（v1 §6 の S(t)。切り捨て）。再生と書き出しは、どちらもこれ（playback/frame-pick.js の locate を通して）を使う。
 * @param {Ranges} clip @param {number} tUs クリップの中の時刻
 */
export function sourceUsAt(clip, tUs) {
  // わずかに足すのは、ちょうど整数になる時刻が、小数の計算の誤差で 1 つ前にならないようにするため
  if (/** @type {any} */ (clip).speedCurve) return Math.floor(curveSourceAt(clip, tUs - clip.timelineStartUs) + 1e-3);
  const u = tUs - clip.timelineStartUs, s = clip.sourceOutUs - clip.sourceInUs, t = clip.timelineEndUs - clip.timelineStartUs;
  return clip.sourceInUs + (s === t ? u : Number(BigInt(u) * BigInt(s) / BigInt(t)));
}

/** 逆再生のコマの境目で、丸め（±1 マイクロ秒）のために隣のコマを選ばないための、手前への寄せ。 */
const REVERSE_NUDGE_US = 1000;
/**
 * 再生・書き出しで見せる元の時刻。逆再生（番号 6）は、帯の始めに元の範囲の終わりが来る。編集の命令は sourceUsAt を使う。
 * @param {Ranges & {reversed?: boolean}} clip @param {number} tUs
 */
export function playSourceUsAt(clip, tUs) {
  const s = sourceUsAt(clip, tUs);
  return clip.reversed ? Math.max(clip.sourceInUs, clip.sourceOutUs - (s - clip.sourceInUs) - REVERSE_NUDGE_US) : s;
}

/** 元の動画の時刻 → 編集の時刻（sourceUsAt の逆向き）。速さは 4 つの値を使う（長さ調整のあとも、同じ位置がずれないように）。 @param {Ranges} clip @param {number} sourceUs */
export function timelineUsAtSource(clip, sourceUs) {
  if (/** @type {any} */ (clip).speedCurve) return clip.timelineStartUs + Math.round(curveOffsetAt(clip, sourceUs));
  const speed = speedOf(clip), u = sourceUs - clip.sourceInUs;
  if (speed === ONE) return clip.timelineStartUs + u;
  const s = BigInt(speed ? speed.num : clip.sourceOutUs - clip.sourceInUs), t = BigInt(speed ? speed.den : clip.timelineEndUs - clip.timelineStartUs);
  const n = BigInt(u) * t;
  return clip.timelineStartUs + Number(n < 0n ? -roundHalfEven(-n, s) : roundHalfEven(n, s));
}

/** 速さの 4 つの値のクリップで、編集の時刻 → 元の時刻（ついて動くものの位置を測る）。 @param {Ranges} clip @param {number} tUs */
export function nominalSourceUs(clip, tUs) {
  const speed = speedOf(clip), u = tUs - clip.timelineStartUs;
  return speed ? clip.sourceInUs + (speed === ONE ? u : sourceLengthFor(u, speed)) : sourceUsAt(clip, tUs);
}

/** 丸めない元の時刻（逆再生は、範囲の中で裏返した時刻）。速さを変える前後で、同じ絵の位置を探すのに使う。 @param {any} clip @param {number} tUs */
const exactSource = (clip, tUs) => { const u = tUs - clip.timelineStartUs; return clip.speedCurve ? curveSourceAt(clip, u) : clip.sourceInUs + u * speedValue(clip); };
/** exactSource の逆向き（丸めない）。 @param {any} clip @param {number} sourceUs */
const exactTime = (clip, sourceUs) => clip.timelineStartUs + (clip.speedCurve ? curveOffsetAt(clip, sourceUs) : (sourceUs - clip.sourceInUs) / speedValue(clip));

/**
 * クリップが own から now に変わったとき、own の時刻 tUs の絵が now で出る時刻。向き（逆再生）は同じであること。
 * @param {any} own @param {any} now @param {number} tUs
 */
export const followSpeed = (own, now, tUs) => (own.speedCurve || now.speedCurve ? Math.round(exactTime(now, exactSource(own, tUs))) : timelineUsAtSource(now, nominalSourceUs(own, tUs)));

/**
 * 速度カーブのある場面で、中身の上の位置（使う元の範囲の始まりから。小数）。場面の一部だけのモザイク（cover）の動きは、この時刻で覚える（速さを変えても、同じ絵の上から動かない）。
 * @param {any} clip @param {number} tUs
 */
export const contentUsAt = (clip, tUs) => exactSource(clip, tUs) - clip.sourceInUs;

/**
 * 長さ調整のあとの区間。deltaUs は編集の時刻（帯の上）の量。edge と gapPolicy の意味は trimClipEdge と同じ。
 * 動かさない方の端の「元の時刻」はそのままで、動かす端の元の時刻を、速さに合わせて決め直す。
 * @template {Ranges} C @param {C} clip @param {'start'|'end'} edge @param {number} deltaUs @param {'ripple'|'keep'} gapPolicy @returns {C}
 */
export function trimRanges(clip, edge, deltaUs, gapPolicy) {
  // 逆再生（番号 6）は、元の時刻の向きを裏返して同じ計算をする（帯の始まりの端は、元の範囲の終わり側）
  const flipped = /** @type {any} */ (clip);
  if (flipped.reversed) {
    const curve = flipped.speedCurve, m = trimRanges({ ...flipped, reversed: false, sourceInUs: 0 - clip.sourceOutUs, sourceOutUs: 0 - clip.sourceInUs, ...(curve ? { speedCurve: mirrorCurve(curve, 0) } : {}) }, edge, deltaUs, gapPolicy);
    return /** @type {C} */ ({ ...m, reversed: true, sourceInUs: 0 - m.sourceOutUs, sourceOutUs: 0 - m.sourceInUs, ...(curve ? { speedCurve: curve } : {}) });
  }
  const next = { ...clip }, known = speedOf(clip), d = deltaUs;
  // 4 つの値でない速さ（番号 5）は、今の 2 つの長さの比を使う
  const speed = known || { num: clip.sourceOutUs - clip.sourceInUs, den: clip.timelineEndUs - clip.timelineStartUs };
  if (edge === 'start') { if (gapPolicy === 'ripple') next.timelineEndUs -= d; else next.timelineStartUs += d; } else next.timelineEndUs += d;
  if (speed === ONE) { if (edge === 'start') next.sourceInUs += d; else next.sourceOutUs += d; return next; }
  const length = next.timelineEndUs - next.timelineStartUs;
  if (flipped.speedCurve) {
    if (edge === 'start') next.sourceInUs = length > 0 ? curveEdge(flipped.speedCurve, next.sourceOutUs, 'start', length) : next.sourceOutUs;
    else next.sourceOutUs = length > 0 ? curveEdge(flipped.speedCurve, next.sourceInUs, 'end', length) : next.sourceInUs;
    return next;
  }
  const source = length > 0 ? sourceLengthFor(length, speed) : 0;
  if (edge === 'start') next.sourceInUs = next.sourceOutUs - source; else next.sourceOutUs = next.sourceInUs + source;
  return next;
}
