// canvas の画素（sRGB・0〜255）を、BT.709 の式で限定レンジ（明るさ 16〜235、色差 16〜240）の NV12 に変える。
// 値そのものを変える。印だけを書き換えるのではない。伝達特性（sRGB のカーブ）は変えない。

/** 必要な大きさ（バイト）。縦横は偶数。 @param {number} w @param {number} h */
export function nv12Size(w, h) {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2 || w % 2 || h % 2) throw new RangeError('大きさは 2 以上の偶数');
  return w * h * 3 / 2;
}
// 16 ビットの固定小数点。灰色で色差がちょうど 128、白が 235・黒が 16 になるよう、係数の合計をそろえてある
const ONE = 65536, KR = 0.2126, KB = 0.0722, Y_SCALE = 219 / 255 * ONE, C_SCALE = 224 / 255 * ONE;
const YR = Math.round(KR * Y_SCALE), YB = Math.round(KB * Y_SCALE), YG = Math.round(Y_SCALE) - YR - YB;
const UR = Math.round(-KR / (2 * (1 - KB)) * C_SCALE), UB = Math.round(C_SCALE / 2), UG = -UR - UB;
const VB = Math.round(-KB / (2 * (1 - KR)) * C_SCALE), VR = Math.round(C_SCALE / 2), VG = -VR - VB;
const Y0 = 16 * ONE + ONE / 2, C0 = 128 * ONE * 4 + ONE * 2;

/**
 * @param {Uint8ClampedArray|Uint8Array} rgba 不透明な RGBA @param {number} w @param {number} h @param {Uint8Array} out nv12Size の大きさ（使い回せる）
 * 色差は 2×2 画素の平均。
 */
export function rgbaToLimitedNv12(rgba, w, h, out) {
  const size = nv12Size(w, h), row = w * 4;
  if (rgba.length !== row * h || out.length !== size) throw new RangeError('画素の数が合わない');
  let c = w * h;
  for (let y = 0; y < h; y += 2) {
    let p = y * row, q = y * w;
    for (let x = 0; x < w; x += 2, p += 8, q += 2) {
      const d = p + row;
      const r0 = rgba[p], g0 = rgba[p + 1], b0 = rgba[p + 2], r1 = rgba[p + 4], g1 = rgba[p + 5], b1 = rgba[p + 6];
      const r2 = rgba[d], g2 = rgba[d + 1], b2 = rgba[d + 2], r3 = rgba[d + 4], g3 = rgba[d + 5], b3 = rgba[d + 6];
      out[q] = (YR * r0 + YG * g0 + YB * b0 + Y0) >> 16;
      out[q + 1] = (YR * r1 + YG * g1 + YB * b1 + Y0) >> 16;
      out[q + w] = (YR * r2 + YG * g2 + YB * b2 + Y0) >> 16;
      out[q + w + 1] = (YR * r3 + YG * g3 + YB * b3 + Y0) >> 16;
      const r = r0 + r1 + r2 + r3, g = g0 + g1 + g2 + g3, b = b0 + b1 + b2 + b3;
      out[c++] = (UR * r + UG * g + UB * b + C0) >> 18;
      out[c++] = (VR * r + VG * g + VB * b + C0) >> 18;
    }
  }
  return out;
}
