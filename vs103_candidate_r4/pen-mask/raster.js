// 形を白黒の型（1 画素 1 バイト。255 が中）にする計算。
// 縁の式は、app/gpu の図形マスクと同じ: soft = max(1 画素, feather × 短い辺 / 2)、値 = 0.5 − 距離 / soft。
import { PenMaskError } from './errors.js';
import { MAX_RASTER_SIDE } from './limits.js';
import { assertShape, flatten } from './shape.js';

/** 大きいぼかしは、ぼけの幅がこの画素数になるまで小さく計算してから広げる。 */
const COARSE_SOFT = 16;

/**
 * 閉じた形の型を作る。自分と交わる形は、偶奇の決まりで中を決める（app/gpu の星などと同じ）。
 * @param {import('./shape.js').Shape} shape
 * @param {number} width @param {number} height 型の大きさ（素材と同じ縦横比にする。素材より小さくてよい）
 * @param {{feather?: number, invert?: boolean}} [opt] feather 0〜1（1 は短い辺の半分の幅のぼけ）
 * @returns {Uint8Array} width × height
 */
export function rasterizeMask(shape, width, height, opt = {}) {
  assertShape(shape);
  if (!shape.closed) throw new PenMaskError('NOT_CLOSED', '閉じていない形は型にできない');
  if (![width, height].every(v => Number.isInteger(v) && v >= 1 && v <= MAX_RASTER_SIDE)) throw new PenMaskError('INVALID_INPUT', '型の大きさは 1〜' + MAX_RASTER_SIDE);
  const feather = opt.feather ?? 0;
  if (!(feather >= 0 && feather <= 1)) throw new PenMaskError('INVALID_INPUT', 'feather は 0〜1');
  const soft = Math.max(1, feather * Math.min(width, height) / 2);
  const k = Math.max(1, Math.floor(soft / COARSE_SOFT));
  const w = Math.ceil(width / k), h = Math.ceil(height / k);
  const small = coverage(flatten(shape, width / k, height / k), w, h, soft / k);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / k - 0.5)), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < width; x++) {
      let v;
      if (k === 1) v = small[y * w + x];
      else {
        const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / k - 0.5)), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
        v = (small[y0 * w + x0] * (1 - tx) + small[y0 * w + x1] * tx) * (1 - ty) + (small[y1 * w + x0] * (1 - tx) + small[y1 * w + x1] * tx) * ty;
      }
      v = Math.min(1, Math.max(0, v)); // 広げてから切る（先に切ると、ぼけの端が丸まる）
      out[y * width + x] = Math.round((opt.invert ? 1 - v : v) * 255);
    }
  }
  return out;
}

/** 折れ線の多角形の、画素ごとの塗られ方（中が大きい。ぼけの端の近くは 0〜1 を少し超える）。 @param {[number, number][]} poly */
function coverage(poly, w, h, soft) {
  const out = new Float32Array(w * h);
  // 中と外: 横 1 列ごとに、辺との交わりの間を塗る
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5, xs = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[j];
      if ((ay > cy) !== (by > cy)) xs.push(ax + (cy - ay) / (by - ay) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let n = 0; n + 1 < xs.length; n += 2) {
      for (let x = Math.max(0, Math.ceil(xs[n] - 0.5)), end = Math.min(w, Math.ceil(xs[n + 1] - 0.5)); x < end; x++) out[y * w + x] = 1;
    }
  }
  // 縁の近くの画素だけ、辺までの距離を測る
  const reach = soft / 2 + 2, dist = new Float32Array(w * h).fill(Infinity);
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j], ex = poly[i][0] - ax, ey = poly[i][1] - ay, len = ex * ex + ey * ey;
    const x0 = Math.max(0, Math.floor(Math.min(ax, ax + ex) - reach - 0.5)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, ax + ex) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(ay, ay + ey) - reach - 0.5)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, ay + ey) + reach));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5 - ax, py = y + 0.5 - ay, t = len ? Math.min(1, Math.max(0, (px * ex + py * ey) / len)) : 0;
        const d = Math.hypot(px - ex * t, py - ey * t), at = y * w + x;
        if (d < dist[at]) dist[at] = d;
      }
    }
  }
  for (let i = 0; i < out.length; i++) if (dist[i] < reach) out[i] = 0.5 - (out[i] ? -dist[i] : dist[i]) / soft;
  return out;
}
