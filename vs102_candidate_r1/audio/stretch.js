// ③の 1: 声の高さを保ったまま、速さを変える（WSOLA: 短い区切りを、つながりのよい位置から取り直して重ねる）。自前の実装。
// - rate = 元の長さ ÷ できる長さ（2 なら半分の長さ）。範囲は編集データの速さと同じ 0.1〜100。
// - 出力の長さは、ちょうど Math.round(入力の長さ / rate)。rate 1 は、そのまま写す。
// - 左右は同じ位置から取る（位置は、左右を足した音で決める）。
// - 持つ記憶は区切りの長さで決まる。音の長さでは増えない。
// 区切り・探す幅は「実験的な初期値」。大きい速さでは、間の音は飛ばされる（言葉は聞き取れなくなる）。
import { checkFormat, concat, finite, frames, inRange, silence } from './stream.js';

export const STRETCH_RATE_MIN = 0.1, STRETCH_RATE_MAX = 100;
/** 1 回に取り込むサンプル数の上限（大きいかたまりを渡されても、中の記憶を大きくしないため）。 */
const SLICE = 8192;

/** @param {{sampleRate: number, channels: number, rate: number, windowMs?: number, searchMs?: number, position?: (sample: number) => number}} o
 * position: 速さが途中で変わるとき、出力のサンプル番号 → 入力のサンプル番号（増える一方の関数。小数でよい）。rate の代わりに使う */
export function createTimeStretch(o) {
  checkFormat(o.sampleRate, o.channels);
  const rate = inRange(o.rate, 'rate', STRETCH_RATE_MIN, STRETCH_RATE_MAX), C = o.channels;
  const H = Math.max(16, Math.round(inRange(o.windowMs ?? 40, 'windowMs', 5, 200) * o.sampleRate / 2000)), N = 2 * H;
  const S = Math.round(inRange(o.searchMs ?? 10, 'searchMs', 0, 50) * o.sampleRate / 1000);
  const fade = Float64Array.from({ length: H }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / H));

  if (rate === 1 && !o.position) {
    return {
      channels: C, rate, prerollSamples: 0, tailSamples: 0,
      process: (/** @type {readonly Float32Array[]} */ input) => { frames(input, C); return input.map(c => c.slice()); },
      flush: () => silence(C, 0),
      bufferSamples: () => 0
    };
  }

  // 取り込んだ音。base は buffer[0] の、入力全体での位置
  let buffer = silence(C, N + 2 * S + SLICE), base = 0, length = 0;
  let frame = 0, produced = 0, received = 0;
  const overlap = silence(C, H); // 前の区切りの後ろ半分（窓を掛けたもの）
  const template = new Float64Array(H), mono = new Float64Array(H + 2 * S); // template: 前の区切りの「自然な続き」

  const position = o.position, nominal = (/** @type {number} */ k) => Math.round(position ? position(k * H) : k * H * rate);
  /** 入力 n サンプルでできる長さに、出力の m サンプル目までが入っているか */
  const enough = (/** @type {number} */ m, /** @type {number} */ n) => (position ? position(m) <= n : m <= Math.floor(n / rate));

  /** 捨ててよい所を捨てて、後ろに足す。 @param {readonly Float32Array[]} input @param {number} from @param {number} count */
  function append(input, from, count) {
    // 次の区切りが使う所より手前（終わりの詰め直しのために、後ろの N + 2S は残す）
    const keep = Math.max(base, Math.min(nominal(frame) - S, received - N - 2 * S));
    const drop = Math.min(length, keep - base);
    if (drop > 0) { for (const b of buffer) b.copyWithin(0, drop, length); length -= drop; base += drop; }
    // 速いとき: 入ってくる分も、まるごと要らないことがある
    const skip = length ? 0 : Math.max(0, Math.min(count, keep - base));
    base += skip; from += skip; count -= skip;
    received += skip;
    if (length + count > buffer[0].length) buffer = buffer.map(b => { const bigger = new Float32Array(length + count + SLICE); bigger.set(b.subarray(0, length)); return bigger; });
    for (let c = 0; c < C; c++) { const s = input[c], d = buffer[c]; for (let i = 0; i < count; i++) d[length + i] = finite(s[from + i]); }
    length += count; received += count;
  }

  /** 前の区切りの続きに一番似た位置を、lo〜hi（入力全体の位置）から選ぶ。 @param {number} lo @param {number} hi @param {number} want */
  function choose(lo, hi, want) {
    const span = hi - lo + H, at = lo - base;
    for (let i = 0; i < span; i++) { let v = 0; for (let c = 0; c < C; c++) v += buffer[c][at + i] || 0; mono[i] = v; }
    const score = (/** @type {number} */ d) => {
      let dot = 0, energy = 1e-12;
      for (let i = 0; i < H; i += 2) { const v = mono[d + i]; dot += v * template[i]; energy += v * v; }
      return dot / Math.sqrt(energy);
    };
    let best = want - lo, bestScore = score(best);
    const consider = (/** @type {number} */ d) => { if (d < 0 || d > hi - lo) return; const s = score(d); if (s > bestScore + 1e-9) { bestScore = s; best = d; } };
    for (let d = 0; d <= hi - lo; d += 4) consider(d);
    const coarse = best;
    for (let d = coarse - 3; d <= coarse + 3; d++) consider(d);
    return lo + best;
  }

  /** 区切りを 1 つ作る（H サンプル出る）。total: 全部の長さ（flush のときだけ分かる） @param {number} total */
  function step(total) {
    const last = total - N, clamp = (/** @type {number} */ p) => Math.max(base, Math.min(p, last));
    const want = clamp(nominal(frame));
    const at = frame === 0 ? 0 : choose(clamp(nominal(frame) - S), clamp(nominal(frame) + S), want);
    const out = silence(C, H), p = at - base;
    for (let c = 0; c < C; c++) {
      const b = buffer[c], tail = overlap[c], d = out[c];
      for (let i = 0; i < H; i++) {
        d[i] = frame === 0 ? b[p + i] || 0 : tail[i] + (b[p + i] || 0) * fade[i];
        tail[i] = (b[p + H + i] || 0) * (1 - fade[i]);
      }
    }
    for (let i = 0; i < H; i++) { let v = 0; for (let c = 0; c < C; c++) v += buffer[c][p + H + i] || 0; template[i] = v; }
    frame++; produced += H;
    return out;
  }

  /** @param {Float32Array[][]} parts */
  // 最後の長さ（入力の長さ / rate）より先には出さない（短い音を速くすると、区切り 1 つでも長すぎることがある）
  const drain = parts => { while (nominal(frame) + S + N <= received && enough(produced + H, received)) parts.push(step(Infinity)); };

  return {
    channels: C, rate, prerollSamples: 0, tailSamples: 0,
    process(/** @type {readonly Float32Array[]} */ input) {
      const n = frames(input, C);
      /** @type {Float32Array[][]} */
      const parts = [];
      for (let from = 0; from < n; from += SLICE) { append(input, from, Math.min(SLICE, n - from)); drain(parts); }
      return concat(parts, C);
    },
    flush() {
      const total = received;
      let target = Math.round(received / rate);
      if (position) { let lo = 0, hi = H; while (position(hi) <= total) { lo = hi; hi *= 2; } while (hi - lo > 1) { const m = Math.floor((lo + hi) / 2); if (position(m) <= total) lo = m; else hi = m; } target = Math.max(produced, lo); }
      /** @type {Float32Array[][]} */
      const parts = [];
      while (produced < target) parts.push(step(total));
      const out = concat(parts, C), extra = produced - target;
      return out.map(c => c.slice(0, Math.max(0, c.length - extra)));
    },
    /** 中で持っている入力の置き場の大きさ（サンプル）。試験用 */
    bufferSamples: () => buffer[0].length
  };
}
