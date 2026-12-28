// サンプル数を変える（速さも高さも変わる）。声の高さを変える部品（pitch.js）の後ろ半分。
// 出力 n は、入力の位置 n·step。窓を掛けた sinc で補間し、縮めるとき（step > 1）は高い音を落としてから間引く。
import { checkFormat, finite, frames, inRange, silence } from './stream.js';

const TAPS = 16; // 片側の山の数
const STEPS = 512; // 山 1 つの間の表の細かさ

/** @param {{sampleRate: number, channels: number, step: number}} o */
export function createResampler(o) {
  checkFormat(o.sampleRate, o.channels);
  const step = inRange(o.step, 'step', 0.25, 4), C = o.channels;
  const cutoff = Math.min(1, 1 / step) * 0.95, half = Math.ceil(TAPS / cutoff);
  const table = new Float64Array(TAPS * STEPS + 2);
  for (let i = 0; i <= TAPS * STEPS; i++) {
    const x = i / STEPS, u = x / TAPS;
    table[i] = (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1) * (0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u));
  }
  let buffer = silence(C, 0), base = 0, length = 0, received = 0, n = 0;

  /** 位置 t の値。端の外は、端の値を繰り返す。 @param {number} t @param {number} c */
  function at(t, c) {
    const b = buffer[c], first = Math.ceil(t - half), lastIndex = Math.floor(t + half);
    let sum = 0, total = 0;
    for (let k = first; k <= lastIndex; k++) {
      const x = Math.abs(t - k) * cutoff * STEPS;
      if (x >= TAPS * STEPS) continue;
      const j = x | 0, w = table[j] + (table[j + 1] - table[j]) * (x - j);
      sum += w * b[Math.max(0, Math.min(length - 1, k - base))]; total += w;
    }
    return total ? sum / total : 0;
  }
  /** @param {number} limit n·step がこれより前のものを出す @param {number} count 出す数の上限 */
  function emit(limit, count) {
    let m = Math.max(0, Math.min(count - n, Math.ceil(limit / step) - n));
    while (m > 0 && (n + m - 1) * step >= limit) m--;
    const out = silence(C, m);
    for (let i = 0; i < m; i++) for (let c = 0; c < C; c++) out[c][i] = at((n + i) * step, c);
    n += m;
    return out;
  }
  return {
    channels: C, prerollSamples: 0, tailSamples: 0,
    process(/** @type {readonly Float32Array[]} */ input) {
      const count = frames(input, C);
      const drop = Math.max(0, Math.min(length, Math.floor(n * step) - half - base));
      const held = buffer.map(b => b.subarray(drop, length));
      length -= drop; base += drop;
      if (length + count > buffer[0].length) buffer = buffer.map((_, c) => { const d = new Float32Array(length + count + half * 2); d.set(held[c]); return d; });
      else for (const b of buffer) b.copyWithin(0, drop, drop + length);
      for (let c = 0; c < C; c++) for (let i = 0; i < count; i++) buffer[c][length + i] = finite(input[c][i]);
      length += count; received += count;
      return emit(received - half, Infinity);
    },
    /** 全部で length サンプル（省略は入力の長さ ÷ step）になるように、残りを出す。 @param {{length?: number}} [f] */
    flush(f = {}) {
      const target = f.length ?? Math.round(received / step);
      if (!length) return silence(C, Math.max(0, target - n));
      return emit(Infinity, target);
    },
    bufferSamples: () => buffer[0].length
  };
}
