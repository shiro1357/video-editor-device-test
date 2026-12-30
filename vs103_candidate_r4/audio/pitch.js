// ②の 4: ハイピッチ・ローピッチ。長さを保ったまま、声の高さを変える（高さの比だけ伸ばしてから、同じ比で詰める）。
import { checkFormat, concat, frames, inRange } from './stream.js';
import { createResampler } from './resample.js';
import { createTimeStretch } from './stretch.js';

/** 「ハイピッチ」「ローピッチ」の半音の数。実験的な初期値。 */
export const PITCH_PRESETS = Object.freeze({ high: 4, low: -4 });

/** @param {{sampleRate: number, channels: number, semitones?: number}} o 半音 −12〜12。出力の長さは入力と同じ */
export function createPitchShift(o) {
  checkFormat(o.sampleRate, o.channels);
  const ratio = Math.pow(2, inRange(o.semitones ?? PITCH_PRESETS.high, 'semitones', -12, 12) / 12);
  const stretch = createTimeStretch({ sampleRate: o.sampleRate, channels: o.channels, rate: 1 / ratio });
  const resample = createResampler({ sampleRate: o.sampleRate, channels: o.channels, step: ratio });
  let received = 0, given = 0;
  if (ratio === 1) return stretch;
  return {
    channels: o.channels, prerollSamples: 0, tailSamples: 0,
    process(/** @type {readonly Float32Array[]} */ input) {
      received += frames(input, o.channels);
      const out = resample.process(stretch.process(input));
      given += out[0].length;
      return out;
    },
    flush() {
      const a = resample.process(stretch.flush()), b = resample.flush({ length: received });
      const out = concat([a, b], o.channels), want = Math.max(0, received - given);
      return out.map(c => { const d = new Float32Array(want); d.set(c.subarray(0, want)); return d; });
    }
  };
}
