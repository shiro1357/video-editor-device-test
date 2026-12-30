// 画素の下ごしらえ。コマは {data, width, height}。data は 1 画素 1 バイト（明るさ）か 4 バイト（RGBA）。
// 座標は「画素の左上の角が (0,0)」。画素 (i,j) の中心は (i+0.5, j+0.5)。
import { TrackerError } from './errors.js';

/** @typedef {{data: ArrayLike<number>, width: number, height: number}} Frame */

/** @param {any} frame @returns {1|4} 1 画素のバイト数 */
export function checkFrame(frame) {
  const { data, width, height } = frame ?? {};
  if (!data || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new TrackerError('FRAME_INVALID');
  if (data.length === width * height) return 1;
  if (data.length === width * height * 4) return 4;
  throw new TrackerError('FRAME_INVALID', 'data の長さが width × height × 1 か 4 ではありません');
}

/**
 * 調べる範囲だけを切り出して、明るさの絵を大きい順に作る（全体を毎回変換しないので速い）。
 * 範囲がコマの外にはみ出した所は、一番近い画素の値になる。
 * @param {Frame} frame @param {{x: number, y: number, width: number, height: number}} region @param {number} levels
 */
export function buildPyramid(frame, region, levels) {
  const step = 2 ** (levels - 1), bytes = checkFrame(frame), src = frame.data;
  const clamp = (/** @type {number} */ v, /** @type {number} */ max) => Math.max(0, Math.min(max, v));
  const x0 = Math.floor(clamp(region.x, frame.width - 1) / step) * step;
  const y0 = Math.floor(clamp(region.y, frame.height - 1) / step) * step;
  const x1 = clamp(Math.ceil(region.x + region.width), frame.width), y1 = clamp(Math.ceil(region.y + region.height), frame.height);
  const w = Math.max(step, Math.ceil((x1 - x0) / step) * step), h = Math.max(step, Math.ceil((y1 - y0) / step) * step);
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = Math.min(frame.height - 1, y0 + y) * frame.width;
    for (let x = 0; x < w; x++) {
      const i = (row + Math.min(frame.width - 1, x0 + x)) * bytes;
      data[y * w + x] = bytes === 1 ? src[i] : 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    }
  }
  const out = [{ data, width: w, height: h }];
  for (let l = 1; l < levels; l++) {
    const p = out[l - 1], pw = p.width >> 1, ph = p.height >> 1, d = new Float32Array(pw * ph);
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const i = 2 * y * p.width + 2 * x;
        d[y * pw + x] = (p.data[i] + p.data[i + 1] + p.data[i + p.width] + p.data[i + p.width + 1]) / 4;
      }
    }
    out.push({ data: d, width: pw, height: ph });
  }
  return { x: x0, y: y0, levels: out };
}

/** 元の絵の座標 (X,Y) の明るさを、level の絵から小数の位置まで読む。 @param {ReturnType<typeof buildPyramid>} pyramid @param {number} level */
export function sampler(pyramid, level) {
  const { data, width, height } = pyramid.levels[level], k = 1 / 2 ** level, ox = pyramid.x, oy = pyramid.y;
  const maxX = width - 1, maxY = height - 1;
  return (/** @type {number} */ X, /** @type {number} */ Y) => {
    let x = (X - ox) * k - 0.5, y = (Y - oy) * k - 0.5;
    x = x < 0 ? 0 : x > maxX ? maxX : x;
    y = y < 0 ? 0 : y > maxY ? maxY : y;
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
    const i = yi * width + xi, right = xi < maxX ? 1 : 0, down = yi < maxY ? width : 0;
    const top = data[i] + (data[i + right] - data[i]) * fx;
    const bottom = data[i + down] + (data[i + down + right] - data[i + down]) * fx;
    return top + (bottom - top) * fy;
  };
}
