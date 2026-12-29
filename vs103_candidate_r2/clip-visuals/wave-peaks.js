// 音の波形（決まった間隔ごとの最小・最大）。純粋な計算。
// - サンプル番号 0 は、元の動画の時刻 0（最初のコマ）。段 0 の i 番目は、サンプル [i × WAVE_BIN, (i+1) × WAVE_BIN) の最小・最大（Int16、±32767 = ±1.0）。
// - 段 1 は段 0 を 4 つずつ、段 2 は段 1 を 4 つずつ…まとめたもの。1 時間（48 kHz）で合わせて約 3.6 MB。
// - ステレオは、左右の小さい方・大きい方をとって 1 本にする。
// - まだ音を入れていない間は「最小 > 最大」にしておき、読むときに 0（無音）とみなす。
import { sampleAtOrAfter } from '../playback/schedule.js';
import { WAVE_BIN } from './constants.js';

const FAN = 4;
const EMPTY_MIN = 32767, EMPTY_MAX = -32768;

/** @param {number} v */
const toInt16 = v => Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 32767);

/**
 * 解読した音の速さが目次と違うとき（HE-AAC は、目次が半分の値のことがある）、目次の速さの並びに直す。まとめるときは、大きさの大きい方を残す（短い音を消さない）。
 * @param {Float32Array} d @param {number} from 解読した速さ @param {number} to 目次の速さ
 */
export function fitRate(d, from, to) {
  if (from === to) return d;
  const out = new Float32Array(Math.max(1, Math.round(d.length * to / from)));
  if (from < to) { for (let i = 0; i < out.length; i++) out[i] = d[Math.min(d.length - 1, Math.floor(i * from / to))]; return out; }
  for (let i = 0; i < d.length; i++) { const k = Math.min(out.length - 1, Math.floor(i * to / from)); if (Math.abs(d[i]) > Math.abs(out[k])) out[k] = d[i]; }
  return out;
}

/** @param {{sampleRate: number, totalSamples: number}} o */
export function createPeaks(o) {
  const { sampleRate, totalSamples } = o;
  /** @type {{min: Int16Array, max: Int16Array}[]} */ const levels = [];
  for (let n = Math.ceil(totalSamples / WAVE_BIN); ; n = Math.ceil(n / FAN)) {
    levels.push({ min: new Int16Array(n).fill(EMPTY_MIN), max: new Int16Array(n).fill(EMPTY_MAX) });
    if (n <= FAN) break;
  }
  let cursor = 0;

  /** 段 0 の [lo, hi) が変わったあと、上の段を作り直す。 @param {number} lo @param {number} hi */
  function raise(lo, hi) {
    for (let k = 1; k < levels.length; k++) {
      const c = levels[k - 1], p = levels[k];
      lo = Math.floor(lo / FAN); hi = Math.ceil(hi / FAN);
      for (let i = lo; i < hi; i++) {
        let mn = EMPTY_MIN, mx = EMPTY_MAX;
        for (let j = i * FAN, e = Math.min(j + FAN, c.min.length); j < e; j++) { if (c.min[j] < mn) mn = c.min[j]; if (c.max[j] > mx) mx = c.max[j]; }
        p.min[i] = mn; p.max[i] = mx;
      }
    }
  }

  return {
    sampleRate, totalSamples, levels,
    /** ここより前のサンプルは、もう入れた。 */
    get cursor() { return cursor; },
    get done() { return cursor >= totalSamples; },
    /** 続きの音を入れる。cursor より前・終わりより後の分は捨てる（再開したときの重なり）。 @param {number} start 最初のサンプル番号 @param {readonly Float32Array[]} channels */
    add(start, channels) {
      const from = Math.max(start, cursor), to = Math.min(start + channels[0].length, totalSamples);
      if (from >= to) return;
      const { min, max } = levels[0], first = Math.floor(from / WAVE_BIN), last = Math.ceil(to / WAVE_BIN);
      for (let i = first; i < last; i++) {
        const a = Math.max(from, i * WAVE_BIN) - start, b = Math.min(to, (i + 1) * WAVE_BIN) - start;
        let mn = Infinity, mx = -Infinity;
        for (const d of channels) for (let n = a; n < b; n++) { const v = d[n]; if (v < mn) mn = v; if (v > mx) mx = v; }
        if (mn > mx) mn = mx = 0; // 数でない値だけだった
        min[i] = Math.min(min[i], toInt16(mn)); max[i] = Math.max(max[i], toInt16(mx));
      }
      raise(first, last);
      cursor = to;
    },
    /** 音が終わった（残りは無音）。 */
    finish() { cursor = totalSamples; },
    /** 覚えておく形（段 0 だけ。上の段は読んだときに作り直す）。 */
    save() {
      const n = Math.ceil(cursor / WAVE_BIN), out = new Int16Array(n * 2);
      out.set(levels[0].min.subarray(0, n)); out.set(levels[0].max.subarray(0, n), n);
      return { meta: { sampleRate, totalSamples, cursor, bin: WAVE_BIN }, bytes: out.buffer };
    },
    /** 覚えた形から戻す。形が合わなければ何もせず false。 @param {any} meta @param {ArrayBuffer} bytes */
    restore(meta, bytes) {
      if (!meta || meta.sampleRate !== sampleRate || meta.totalSamples !== totalSamples || meta.bin !== WAVE_BIN
        || !Number.isSafeInteger(meta.cursor) || meta.cursor < 0 || meta.cursor > totalSamples) return false;
      const n = Math.ceil(meta.cursor / WAVE_BIN);
      if (bytes.byteLength !== n * 4) return false;
      const d = new Int16Array(bytes);
      levels[0].min.set(d.subarray(0, n)); levels[0].max.set(d.subarray(n));
      raise(0, n);
      cursor = meta.cursor;
      return true;
    }
  };
}

/** 波形を伸ばす倍率の上限（ほとんど無音の動画で、雑音を大きく見せない）。実験的な初期値。 */
export const WAVE_GAIN_MAX = 8;
/**
 * 波形を描くときに伸ばす倍率: 動画の中の一番大きい音が、欄いっぱいになるように（上限つき）。描くときだけで、実際の音量とは関係ない。
 * 計算が終わるまでは 1 倍のまま（途中の一番大きい音は変わっていくので、そのたびに伸び縮みさせない。変わるのは、終わったときの 1 回だけ）。
 * @param {ReturnType<typeof createPeaks>} peaks
 */
export function waveGain(peaks) {
  if (!peaks.done) return 1;
  const { min, max } = peaks.levels[peaks.levels.length - 1];
  let top = 0;
  for (let i = 0; i < min.length; i++) if (min[i] <= max[i]) top = Math.max(top, -min[i], max[i]);
  return top > 0 ? Math.min(WAVE_GAIN_MAX, 32767 / top) : 1;
}
/** 音の大きさ → 欄の中の振れ幅（−1〜1）。平方根でふくらませて、小さな音も見えるようにする。 @param {number} v ±32767 @param {number} gain */
export const waveSwing = (v, gain) => Math.sign(v) * Math.sqrt(Math.min(1, Math.abs(v) / 32767 * gain));

/** 段 0 の [lo, hi) の最小・最大。粗い段を使うが、答えは段 0 を全部見たときと同じ。 @param {{min: Int16Array, max: Int16Array}[]} levels @param {number} lo @param {number} hi @returns {[number, number]} */
export function rangeOf(levels, lo, hi) {
  let mn = EMPTY_MIN, mx = EMPTY_MAX;
  for (let k = 0; lo < hi; k++) {
    const { min, max } = levels[k], top = k === levels.length - 1;
    const use = (/** @type {number} */ i) => { if (min[i] < mn) mn = min[i]; if (max[i] > mx) mx = max[i]; };
    while (lo < hi && (top || lo % FAN)) use(lo++);
    while (lo < hi && hi % FAN) use(--hi);
    lo /= FAN; hi /= FAN;
  }
  return mn > mx ? [0, 0] : [mn, mx];
}

/**
 * クリップの波形を、描く幅に合わせて切り出す。クリップの始まり・終わりは再生と同じ決まりでサンプル番号にし（sampleAtOrAfter）、
 * c 列目のサンプルは [s0 + floor(c × N ÷ columns), s0 + floor((c+1) × N ÷ columns))。足し算を重ねないので、長くてもずれない。
 * 答えの細かさは WAVE_BIN サンプル（列の端が間隔の途中にあるときは、その間隔の全部を含む）。
 * @param {ReturnType<typeof createPeaks>} peaks
 * @param {{startUs: number, endUs: number, columns: number, from?: number, to?: number}} o columns: クリップ全体の列の数。from・to: そのうち要る列
 * @returns {{min: Int16Array, max: Int16Array, ready: number}} ready: 先頭から何列分、もう音が入っているか
 */
export function slicePeaks(peaks, o) {
  const s0 = Math.min(sampleAtOrAfter(o.startUs, peaks.sampleRate), peaks.totalSamples), s1 = Math.min(sampleAtOrAfter(o.endUs, peaks.sampleRate), peaks.totalSamples);
  const n = Math.max(0, s1 - s0), from = Math.max(0, o.from ?? 0), to = Math.max(from, Math.min(o.columns, o.to ?? o.columns));
  const min = new Int16Array(to - from), max = new Int16Array(to - from);
  let ready = 0;
  if (n === 0) return { min, max, ready: to - from };
  for (let c = from; c < to; c++) {
    const a = s0 + Math.floor(c * n / o.columns), b = Math.max(a + 1, s0 + Math.floor((c + 1) * n / o.columns));
    if (b > peaks.cursor) break;
    [min[c - from], max[c - from]] = rangeOf(peaks.levels, Math.floor(a / WAVE_BIN), Math.ceil(b / WAVE_BIN));
    ready++;
  }
  return { min, max, ready };
}
