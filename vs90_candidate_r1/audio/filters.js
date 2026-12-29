// ②の 1: イコライザー・ローパス・ハイパス（2 次の IIR。式は Robert Bristow-Johnson の "Audio EQ Cookbook"）と、テレフォン。
// 数値の既定は、どれも「実験的な初期値」。
import { checkFormat, finite, inRange, need, sampleProcessor } from './stream.js';

const BUTTERWORTH_Q = Math.SQRT1_2;

/** 周波数は、サンプルレートの半分の手前まで。 @param {number} f @param {number} sampleRate */
const clampFrequency = (f, sampleRate) => Math.min(inRange(f, 'frequency', 10, 192000), sampleRate * 0.49);

/**
 * @param {'lowpass'|'highpass'|'peaking'|'lowshelf'|'highshelf'} type
 * @param {number} sampleRate @param {number} frequency @param {number} q @param {number} gainDb
 * @returns {number[]} [b0, b1, b2, a1, a2]（a0 = 1）
 */
export function biquadCoefficients(type, sampleRate, frequency, q = BUTTERWORTH_Q, gainDb = 0) {
  const w = 2 * Math.PI * clampFrequency(frequency, sampleRate) / sampleRate, cos = Math.cos(w), sin = Math.sin(w);
  const alpha = sin / (2 * inRange(q, 'q', 0.05, 30)), A = Math.pow(10, inRange(gainDb, 'gainDb', -40, 40) / 40), k = 2 * Math.sqrt(A) * alpha;
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') { b1 = 1 - cos; b0 = b2 = b1 / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
  else if (type === 'highpass') { b1 = -(1 + cos); b0 = b2 = (1 + cos) / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
  else if (type === 'peaking') { b0 = 1 + alpha * A; b1 = a1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a2 = 1 - alpha / A; }
  else if (type === 'lowshelf') {
    b0 = A * ((A + 1) - (A - 1) * cos + k); b1 = 2 * A * ((A - 1) - (A + 1) * cos); b2 = A * ((A + 1) - (A - 1) * cos - k);
    a0 = (A + 1) + (A - 1) * cos + k; a1 = -2 * ((A - 1) + (A + 1) * cos); a2 = (A + 1) + (A - 1) * cos - k;
  } else if (type === 'highshelf') {
    b0 = A * ((A + 1) + (A - 1) * cos + k); b1 = -2 * A * ((A - 1) + (A + 1) * cos); b2 = A * ((A + 1) + (A - 1) * cos - k);
    a0 = (A + 1) - (A - 1) * cos + k; a1 = 2 * ((A - 1) - (A + 1) * cos); a2 = (A + 1) - (A - 1) * cos - k;
  } else need(false, '知らないフィルターの種類: ' + type);
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** 2 次の段を順に通す。 @param {number} channels @param {number[][]} stages @param {number} sampleRate */
function cascade(channels, stages, sampleRate) {
  const state = Array.from({ length: channels }, () => new Float64Array(stages.length * 2));
  return sampleProcessor(channels, (input, out, n) => {
    for (let c = 0; c < channels; c++) {
      const s = state[c], x = input[c], d = out[c];
      for (let i = 0; i < n; i++) {
        let v = finite(x[i]);
        for (let k = 0; k < stages.length; k++) {
          const [b0, b1, b2, a1, a2] = stages[k], y = b0 * v + s[2 * k];
          s[2 * k] = b1 * v - a1 * y + s[2 * k + 1];
          s[2 * k + 1] = b2 * v - a2 * y;
          v = y;
        }
        d[i] = v;
      }
    }
  }, { prerollSamples: Math.round(sampleRate * 0.1) });
}

/** @param {{sampleRate: number, channels: number, frequency?: number, q?: number}} o */
export function createLowpass(o) {
  checkFormat(o.sampleRate, o.channels);
  return cascade(o.channels, [biquadCoefficients('lowpass', o.sampleRate, o.frequency ?? 1000, o.q ?? BUTTERWORTH_Q)], o.sampleRate);
}
/** @param {{sampleRate: number, channels: number, frequency?: number, q?: number}} o */
export function createHighpass(o) {
  checkFormat(o.sampleRate, o.channels);
  return cascade(o.channels, [biquadCoefficients('highpass', o.sampleRate, o.frequency ?? 300, o.q ?? BUTTERWORTH_Q)], o.sampleRate);
}

/** 3 帯のイコライザーの既定の帯。実験的な初期値。 */
export const DEFAULT_EQ_BANDS = Object.freeze([
  Object.freeze({ type: 'lowshelf', frequency: 200, gainDb: 0, q: BUTTERWORTH_Q }),
  Object.freeze({ type: 'peaking', frequency: 1000, gainDb: 0, q: 1 }),
  Object.freeze({ type: 'highshelf', frequency: 4000, gainDb: 0, q: BUTTERWORTH_Q })
]);

/** @param {{sampleRate: number, channels: number, bands?: readonly {type?: string, frequency: number, gainDb: number, q?: number}[]}} o bands: 何本でも。type は省略で peaking */
export function createEqualizer(o) {
  checkFormat(o.sampleRate, o.channels);
  const bands = o.bands ?? DEFAULT_EQ_BANDS;
  need(bands.length <= 32, 'イコライザーの帯は 32 本まで');
  const stages = bands.filter(b => b.gainDb !== 0).map(b => biquadCoefficients(/** @type {any} */ (b.type ?? 'peaking'), o.sampleRate, b.frequency, b.q ?? 1, b.gainDb));
  return cascade(o.channels, stages, o.sampleRate);
}

/**
 * テレフォン: 左右を混ぜて、300〜3400 Hz だけにし、少し歪ませる。実験的な初期値。
 * @param {{sampleRate: number, channels: number, lowFrequency?: number, highFrequency?: number, drive?: number}} o
 */
export function createTelephone(o) {
  checkFormat(o.sampleRate, o.channels);
  const hp = biquadCoefficients('highpass', o.sampleRate, o.lowFrequency ?? 300), lp = biquadCoefficients('lowpass', o.sampleRate, o.highFrequency ?? 3400);
  const drive = inRange(o.drive ?? 1.5, 'drive', 0.1, 10), band = cascade(1, [hp, hp, lp, lp], o.sampleRate);
  return sampleProcessor(o.channels, (input, out, n) => {
    const mono = new Float32Array(n);
    for (let c = 0; c < o.channels; c++) for (let i = 0; i < n; i++) mono[i] += input[c][i] / o.channels;
    const [y] = band.process([mono]);
    for (let i = 0; i < n; i++) y[i] = Math.tanh(y[i] * drive) / drive;
    for (const d of out) d.set(y);
  }, { prerollSamples: band.prerollSamples });
}
