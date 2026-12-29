// ①ゲイン（dB）とチャンネル。仕様の項目: 音のクリップの gainDb（−60〜24）・channel（docs/design/project-model-v1.4.md §2）。
// ここでは限度（±1）で止めない（止めるのは、全部を足したあとに 1 回だけ。今の書き出しと同じ）。
import { checkFormat, inRange, need, sampleProcessor } from './stream.js';

export const GAIN_DB_MIN = -60, GAIN_DB_MAX = 24;
export const CHANNEL_MODES = Object.freeze(['stereo', 'left', 'right', 'swap']);

/** @param {number} db */
export const dbToGain = db => Math.pow(10, db / 20);
/** 0 以下は −Infinity。 @param {number} gain */
export const gainToDb = gain => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

/**
 * 今の gain（倍率）に gainDb を掛け、channel を当てる。出力は、いつもステレオなら 2 本・モノラルなら 1 本。
 * left・right は「その側の音だけを、左右の両方から出す」（実験的な解釈。仕様は「L のみ」「R のみ」とだけ書いてある）。
 * モノラルの入力では、channel は何も変えない。
 * @param {{sampleRate: number, channels: number, gain?: number, gainDb?: number, channel?: string}} o
 */
export function createGain(o) {
  checkFormat(o.sampleRate, o.channels);
  const gain = inRange(o.gain ?? 1, 'gain', 0, 1000) * dbToGain(inRange(o.gainDb ?? 0, 'gainDb', GAIN_DB_MIN, GAIN_DB_MAX));
  const mode = o.channel ?? 'stereo';
  need(CHANNEL_MODES.includes(mode), 'channel は ' + CHANNEL_MODES.join('・'));
  const last = o.channels - 1;
  const from = mode === 'left' ? [0, 0] : mode === 'right' ? [last, last] : mode === 'swap' ? [last, 0] : [0, last];
  return sampleProcessor(o.channels, (input, out, n) => {
    for (let c = 0; c < o.channels; c++) {
      const s = input[from[c]], d = out[c];
      for (let i = 0; i < n; i++) d[i] = s[i] * gain;
    }
  });
}
