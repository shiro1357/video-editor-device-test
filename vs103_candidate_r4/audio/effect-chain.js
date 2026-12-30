// 編集データの「音の加工の並び」→ 処理係（VS-84）。再生と書き出しは、どちらもこれを使う（playback/speed-audio.js）。
import { createCompressor, createLimiter } from './dynamics.js';
import { createEqualizer, createHighpass, createLowpass, createTelephone } from './filters.js';
import { createPitchShift } from './pitch.js';
import { createEcho, createReverb } from './space.js';

/** 編集データの種類の名前 → 部品。'noise-reduction' は入れない（並びの中では鳴らせない値として断る。ノイズリダクションは番号 12 の noiseReduction。playback/denoise-audio.js）。 */
const MAKERS = Object.freeze({
  equalizer: createEqualizer, lowpass: createLowpass, highpass: createHighpass, telephone: createTelephone,
  compressor: createCompressor, limiter: createLimiter, echo: createEcho, reverb: createReverb, pitch: createPitchShift
});
export const EFFECT_TYPES = Object.freeze(Object.keys(MAKERS));
/** 前の音を通しておく長さの下限と上限（秒）。実験的な初期値。 */
const PREROLL_MIN_SEC = 0.2, PREROLL_MAX_SEC = 12;

/** 並んだ順の処理係。 @param {readonly any[]} effects @param {number} sampleRate @param {number} channels */
export function createEffects(effects, sampleRate, channels) {
  return effects.map(e => {
    const { type, ...values } = e, make = /** @type {any} */ (MAKERS)[type];
    if (!make) throw new RangeError('鳴らせない音の加工: ' + type);
    return make({ ...values, sampleRate, channels });
  });
}

/**
 * 途中から作るときに、手前から通して捨てる長さ（サンプル）。前の音に左右される度合いが、聞き分けにくくなる長さ。
 * @param {readonly any[]} effects @param {number} sampleRate @param {number} channels
 */
export function effectsPreroll(effects, sampleRate, channels) {
  if (!effects.length) return 0;
  const sum = createEffects(effects, sampleRate, channels).reduce((n, p) => n + (p.prerollSamples || 0), 0);
  return Math.round(Math.max(PREROLL_MIN_SEC * sampleRate, Math.min(PREROLL_MAX_SEC * sampleRate, sum * 3)));
}
