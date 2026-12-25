// 絵の時刻と置き場所の計算。純粋な関数。時刻は元の動画の整数マイクロ秒（最初のコマが 0）、区間は半開区間、長さの単位は CSS px。
import { BASE_STEP_US, STEP_LEVELS } from './constants.js';

/** 絵 1 枚分の時間 spanUs に合う格子の間隔: spanUs 以下で、いちばん粗いもの。 @param {number} spanUs */
export function stepFor(spanUs) {
  let step = BASE_STEP_US;
  for (let i = 1; i < STEP_LEVELS && step * 2 <= spanUs; i++) step *= 2;
  return step;
}

/**
 * 絵にする時刻。格子にそろえ、区間 [inUs, outUs) の外には出さない（クリップに無いコマを見せない）。
 * 区間が格子の間隔より短くて、中に格子の時刻が無いときだけ inUs にする。
 * @param {number} tUs @param {number} stepUs @param {number} inUs @param {number} outUs
 */
export function snapTime(tUs, stepUs, inUs, outUs) {
  let t = Math.floor(tUs / stepUs + 1e-6) * stepUs; // 格子ちょうどの時刻が、計算の誤差で 1 つ前になったり戻ったりしないように、わずかに足す
  if (t < inUs) t = Math.ceil(inUs / stepUs) * stepUs;
  if (t >= outUs) t = Math.floor((outUs - 1) / stepUs) * stepUs;
  return t < inUs ? inUs : t;
}

/**
 * クリップの帯に並べる絵。見えている範囲（と、その外側 margin）の分だけを返す。
 * 絵は切らずに、元の比率のまま tileWidth ごとに並べる。並びの起点は元の動画の時刻 0 なので、端を縮めても・分割しても、絵の場所は動かない。
 * @param {{sourceInUs: number, sourceOutUs: number, x: number, width: number, viewWidth: number, tileWidth: number, margin?: number}} o
 *   x・width: クリップの左端と幅（画面の左端が 0）
 * @returns {{x: number, timeUs: number}[]}
 */
export function planTiles(o) {
  const { sourceInUs: a, sourceOutUs: b, tileWidth: w } = o, margin = o.margin || 0;
  if (!(b > a) || !(o.width > 0) || !(w > 0)) return [];
  const pxPerUs = o.width / (b - a), step = stepFor(w / pxPerUs), origin = o.x - a * pxPerUs;
  const left = Math.max(o.x, -margin), right = Math.min(o.x + o.width, o.viewWidth + margin);
  const out = [];
  for (let j = Math.floor((left - origin) / w); origin + j * w < right; j++) out.push({ x: origin + j * w, timeUs: snapTime(j * w / pxPerUs, step, a, b) });
  return out;
}
