// ノイズリダクション（VS-99）: ずっと鳴っている小さい音（エアコン・「サー」）を減らす。純粋な計算。数値は、どれも実験的な初期値。
// 1. 約 43 ミリ秒の窓を 1/4 ずつずらして、高さの成分に分ける。左右は 1 回の FFT にまとめ、同じ倍率にする（音の位置が動かない）。
// 2. 高さごとに、小さい方の大きさ（QUANTILE）を「ずっと鳴っている雑音」とみなす（createNoiseMeter。1 回だけ求めて、使い回す）。
// 3. 雑音に近い成分ほど弱める。時間と高さの両方でならして「シュワシュワ」を減らし、下限（強度 100 で −24 dB）を残す（createDenoiser）。
// 窓の位置は、素材の先頭から数えたサンプル番号で決まり、倍率は前後の決まった数の窓だけで決まる。だから、どこから始めても、同じ所の音は 1 サンプルも変わらない。
// 完全な無音が混ざる音（作った声など）は、ずっと鳴っている雑音が無いので、変わらない。
// 限り: ずっと同じ大きさで鳴る音（持続音の BGM など）は、雑音と区別できない。
import { createFft } from './fft.js';
import { checkFormat, concat, finite, frames, inRange, need, silence } from './stream.js';

/** 窓の長さの目安（秒）と、1 つの窓に重なるずらしの数。 */
const FRAME_SEC = 0.043, OVERLAP = 4;
/** 倍率を決めるのに見る、前後の窓の数（大きさのならし 2 ＋ 倍率のならし 1）。 */
const LOOK = 3;
/** 雑音の見積もり: 窓をこの数ずつまとめ、小さい方からこの割合の所を採る。BIAS は、一様な雑音での平均に合わせる倍率（計算で求めた値）。 */
const GROUP = 8, QUANTILE = 0.15, BIAS = 1.55;
/** 見積もれる最も短い長さ（まとまりの数。約 0.7 秒）。これより短い音は変えない。 */
const MIN_GROUPS = 8;
/** 強度 100 の下限（dB）と、雑音とみなす幅（見積もりの何倍までを弱めるか: 1 + これ × 強度）。 */
export const MAX_REDUCTION_DB = 24;
const OVER = 2;

/** 窓の長さ（2 のべき乗）と、ずらす長さ。 @param {number} sampleRate */
export function denoiseFrame(sampleRate) {
  const size = 2 ** Math.round(Math.log2(sampleRate * FRAME_SEC));
  return { size, hop: size / OVERLAP };
}
/** 分けるとき・戻すときの両方に掛ける窓（2 回掛けて 4 つ重ねると 1 になる）。 @param {number} n */
const windowOf = n => Float64Array.from({ length: n }, (_, i) => Math.sqrt((1 - Math.cos(2 * Math.PI * i / n)) / OVERLAP));

/** 窓 1 つを分ける。左は実部、右は虚部。 @param {readonly Float32Array[]} data @param {number} at @param {Float64Array} win @param {ReturnType<typeof createFft>} fft @param {Float64Array} re @param {Float64Array} im */
function analyse(data, at, win, fft, re, im) {
  const n = win.length, a = data[0], b = data[1];
  for (let i = 0; i < n; i++) { re[i] = finite(a[at + i]) * win[i]; im[i] = b ? finite(b[at + i]) * win[i] : 0; }
  fft.forward(re, im);
}
/** 高さごとの大きさ（左右の合計）。 @param {Float64Array} re @param {Float64Array} im @param {Float64Array} out */
function powers(re, im, out) {
  const n = re.length;
  for (let k = 0; k < out.length; k++) { const j = (n - k) & (n - 1); out[k] = (re[k] * re[k] + im[k] * im[k] + re[j] * re[j] + im[j] * im[j]) / 2; }
}
/** 隣の高さとならした値（1:2:1）。 @param {Float64Array} p @param {number} k */
const across = (p, k) => (p[k ? k - 1 : 1] + 2 * p[k] + p[k + 1 < p.length ? k + 1 : k - 1]) / 4;

/**
 * 雑音の大きさを見積もる係。続いた音を add で何回でも渡し（別々の所の音でよい）、最後に result。
 * @param {{sampleRate: number, channels: number}} o
 */
export function createNoiseMeter(o) {
  checkFormat(o.sampleRate, o.channels);
  const { size, hop } = denoiseFrame(o.sampleRate), bins = size / 2 + 1, win = windowOf(size), fft = createFft(size);
  const re = new Float64Array(size), im = new Float64Array(size), one = new Float64Array(bins);
  /** @type {Float32Array[]} */ const groups = [];
  return {
    /** @param {readonly Float32Array[]} data */
    add(data) {
      const n = frames(data, o.channels);
      for (let at = 0; at + (GROUP - 1) * hop + size <= n; at += GROUP * hop) {
        const sum = new Float64Array(bins);
        for (let g = 0; g < GROUP; g++) { analyse(data, at + g * hop, win, fft, re, im); powers(re, im, one); for (let k = 0; k < bins; k++) sum[k] += one[k] / GROUP; }
        const smooth = new Float32Array(bins);
        for (let k = 0; k < bins; k++) smooth[k] = across(sum, k);
        groups.push(smooth);
      }
    },
    /** 高さごとの雑音の大きさ。短すぎて見積もれなければ null（変えない）。 @returns {{sampleRate: number, noise: Float32Array}|null} */
    result() {
      if (groups.length < MIN_GROUPS) return null;
      const noise = new Float32Array(bins), row = new Float32Array(groups.length), pick = Math.floor((groups.length - 1) * QUANTILE);
      for (let k = 0; k < bins; k++) { for (let i = 0; i < row.length; i++) row[i] = groups[i][k]; row.sort(); noise[k] = row[pick] * BIAS; }
      return { sampleRate: o.sampleRate, noise };
    }
  };
}

/**
 * 雑音を減らす処理係。渡す音は、欲しい所より leadSamples だけ手前から始める（手前の出力は出ない）。始まりは、素材のサンプル番号で hop の倍数にそろえる。
 * 出力は、渡した音の leadSamples 目からの続きで、flush すると、渡した音の終わりまで出る。
 * @param {{sampleRate: number, channels: number, strength: number, profile: {sampleRate: number, noise: Float32Array}|null}} o strength: 0〜100
 */
export function createDenoiser(o) {
  checkFormat(o.sampleRate, o.channels);
  const strength = inRange(o.strength, 'strength', 0, 100) / 100, { size, hop } = denoiseFrame(o.sampleRate), C = o.channels;
  const leadSamples = (OVERLAP - 1 + LOOK) * hop;
  let received = 0, given = 0;
  if (strength === 0 || !o.profile) { // 何もしない（1 サンプルも変えない）
    const pass = (/** @type {readonly Float32Array[]} */ input) => { const n = frames(input, C), cut = Math.min(n, Math.max(0, leadSamples - received)); received += n; return input.map(c => c.slice(cut)); };
    return { channels: C, leadSamples, process: pass, flush: () => silence(C, 0) };
  }
  need(o.profile.sampleRate === o.sampleRate, '見積もりのサンプルレートが違う');
  const bins = size / 2 + 1, noise = o.profile.noise, win = windowOf(size), fft = createFft(size), RING = 2 * LOOK + 1;
  const floor = 10 ** (-MAX_REDUCTION_DB * strength / 20), over = 1 + OVER * strength;
  const ring = Array.from({ length: RING }, () => ({ re: new Float64Array(size), im: new Float64Array(size), power: new Float64Array(bins), gain: new Float64Array(bins) }));
  const slot = (/** @type {number} */ f) => ring[f % RING];
  const mean = new Float64Array(bins), near = new Float64Array(bins);
  /** 使い切っていない入力（窓 1 つ分）と、重ねている途中の出力 */
  let held = silence(C, 0);
  const overlap = silence(C, size).map(() => new Float64Array(size));
  let frame = 0;

  /** 窓 f の、ならす前の倍率（前後 2 つの窓の大きさで決める）。 @param {number} f */
  function rawGain(f) {
    const p = [-2, -1, 0, 1, 2].map(d => slot(f + d).power), g = slot(f).gain;
    for (let k = 0; k < bins; k++) mean[k] = (p[0][k] + 2 * p[1][k] + 3 * p[2][k] + 2 * p[3][k] + p[4][k]) / 9;
    for (let k = 0; k < bins; k++) { const s = across(mean, k), n = noise[k] * over; g[k] = s > n ? Math.max(floor, Math.sqrt(1 - n / s)) : n > 0 ? floor : 1; }
  }
  /** 窓 f を弱めて、出力に重ねる。 @param {number} f */
  function synth(f) {
    const a = slot(f - 1).gain, b = slot(f).gain, c = slot(f + 1).gain, { re, im } = slot(f);
    for (let k = 0; k < bins; k++) near[k] = (a[k] + 2 * b[k] + c[k]) / 4;
    for (let k = 0; k < bins; k++) {
      const g = across(near, k), j = (size - k) & (size - 1);
      re[k] *= g; im[k] *= g;
      if (j !== k) { re[j] *= g; im[j] *= g; }
    }
    fft.inverse(re, im);
    for (let c2 = 0; c2 < C; c2++) { const from = c2 ? im : re, to = overlap[c2]; for (let i = 0; i < size; i++) to[i] += from[i] * win[i]; }
  }
  /** 入力から、出来るだけ窓を進める。 @returns {Float32Array[]} */
  function run() {
    /** @type {Float32Array[][]} */ const parts = [];
    let at = 0;
    for (; at + size <= held[0].length; at += hop, frame++) {
      const s = slot(frame);
      analyse(held, at, win, fft, s.re, s.im);
      powers(s.re, s.im, s.power);
      if (frame >= 4) rawGain(frame - 2);
      const f = frame - LOOK; // 倍率が決まった窓
      if (f < LOOK) continue;
      synth(f);
      // 窓 f の頭の hop 分は、もう重なるものが無い
      if (f >= OVERLAP - 1 + LOOK) parts.push(overlap.map(d => Float32Array.from(d.subarray(0, hop))));
      for (const d of overlap) { d.copyWithin(0, hop); d.fill(0, size - hop); }
    }
    held = held.map(d => d.slice(at));
    return concat(parts, C);
  }
  /** @param {readonly Float32Array[]} input */
  const take = input => { held = held.map((d, c) => { const x = new Float32Array(d.length + input[c].length); x.set(d); x.set(input[c], d.length); return x; }); return run(); };
  return {
    channels: C, leadSamples,
    process(/** @type {readonly Float32Array[]} */ input) {
      received += frames(input, C);
      const out = take(input);
      given += out[0].length;
      return out;
    },
    flush() {
      const want = Math.max(0, received - leadSamples - given);
      return take(silence(C, size + (LOOK + 1) * hop)).map(d => d.slice(0, want));
    }
  };
}
