// 速度カーブ（VS-89）のある場面の、帯の絵と波形。帯を絵 1 枚分の幅の小片に分け、小片ごとに元の動画の範囲を出す。純粋な関数。
// - 逆再生の場面の帯の絵は、カーブが無いときと同じく前向きのまま（画面にもそう書いてある）。
import { sourceUsAt } from '../project/speed.js';

/** 絵の大きさがまだ分からないときの、小片の幅（CSS px。実験的な初期値）。 */
const PIECE = 46;

/**
 * 見えている範囲（と、その外側に画面半分ずつ）の小片。
 * thumb は「絵がちょうど 1 枚、小片の左端から始まる」箱（部品 clip-visuals は、絵を元の時刻 0 からの格子に並べるので、格子が左端に乗る範囲を渡す）。
 * @param {{clip: any, x0: number, x1: number}} box @param {number} viewWidth @param {number} [tileWidth]
 * @returns {{wave: any, thumb: any}[]}
 */
export function curvePieces({ clip, x0, x1 }, viewWidth, tileWidth = PIECE) {
  const width = x1 - x0, length = clip.timelineEndUs - clip.timelineStartUs, w = tileWidth || PIECE, forward = { ...clip, reversed: false }, out = [];
  if (!(width > 0)) return out;
  const last = Math.ceil(Math.min(width, viewWidth * 1.5 - x0) / w), sourceAt = (/** @type {number} */ px) => sourceUsAt(forward, clip.timelineStartUs + Math.round(Math.max(0, Math.min(width, px)) / width * length));
  for (let i = Math.max(0, Math.floor((-viewWidth / 2 - x0) / w)); i < last; i++) {
    const left = i * w, right = Math.min(width, left + w), a = sourceAt(left), b = Math.max(sourceAt(right), a + 1);
    const span = Math.max(1, (b - a) * w / (right - left)), j = Math.round(a / span), one = j ? a / (j + 0.0005) : span; // one: 絵 1 枚分の時間
    out.push({
      wave: { mediaKey: clip.assetId, sourceInUs: a, sourceOutUs: b, x: x0 + left, width: right - left },
      thumb: { mediaKey: clip.assetId, sourceInUs: j ? a : 0, sourceOutUs: (j ? a : 0) + one * 0.999, x: x0 + left, width: w * 0.999 }
    });
  }
  return out;
}
