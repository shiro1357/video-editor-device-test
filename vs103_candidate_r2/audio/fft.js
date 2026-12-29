// 高さの成分に分ける計算（複素数の FFT。長さは 2 のべき乗）。純粋な計算。外部の部品は使わない（VS-99）。
import { need } from './stream.js';

/** 長さ n の変換を作る。forward・inverse は re・im をその場で書き換える（inverse は 1/n を掛ける）。 @param {number} n */
export function createFft(n) {
  need(Number.isSafeInteger(n) && n >= 4 && (n & (n - 1)) === 0, 'FFT の長さは 2 のべき乗（' + n + '）');
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), order = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); order[i] = r; }
  /** @param {Float64Array} re @param {Float64Array} im @param {number} sign */
  function run(re, im, sign) {
    for (let i = 0; i < n; i++) {
      const j = order[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let half = 1; half < n; half *= 2) {
      const step = n / (2 * half);
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = sign * sin[k * step];
        for (let a = k; a < n; a += 2 * half) {
          const b = a + half, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }
  return {
    size: n,
    forward(/** @type {Float64Array} */ re, /** @type {Float64Array} */ im) { run(re, im, -1); },
    inverse(/** @type {Float64Array} */ re, /** @type {Float64Array} */ im) { run(re, im, 1); for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; } }
  };
}
