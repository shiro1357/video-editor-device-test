// 番号 6（v1.5）で足した値の「入れ物」の共通の決まり。純粋な値と関数。仕様: docs/design/project-model-v1.5.md
// 画面・描画・音はここでは作らない。数値の範囲は、どれも「実験的な初期値」で、ユーザーの承認済みの値ではない。
// ペンの形の範囲は app/pen-mask、音の加工の範囲は app/next/audio と同じ（試験で確かめる）。

/** マスクを時間で動かすキーフレーム。どれも、置いてあるマスクからの「ずれ・倍率・足す角度」。映像・画像のクリップだけ。 */
export const MASK_KEYFRAME_PROPERTIES = Object.freeze(['maskPosition', 'maskScale', 'maskRotation']);
/** 自由な形のマスクの形の名前と、点の数。 */
export const PEN_SHAPE = 'pen';
export const PEN_POINT_LIMITS = Object.freeze({ min: 3, max: 64 });
export const PEN_POINT_KEYS = Object.freeze(['x', 'y', 'mode', 'inX', 'inY', 'outX', 'outY']);
/** ペンの形のマスクが持てる項目（図形だけの項目は持たない）。 */
export const PEN_MASK_KEYS = Object.freeze(['shape', 'points', 'feather', 'invert']);
/** 1 つの音のクリップに並べられる加工の数。 */
export const AUDIO_EFFECT_LIMIT = 16;
const freeze = (/** @type {Record<string, any>} */ o) => Object.freeze(o);
/** 音の加工の種類 → 値の名前と範囲。required に無い値は省略でき、省略は部品（app/next/audio）の既定。イコライザーの bands は別に調べる。 */
export const AUDIO_EFFECTS = freeze({
  equalizer: freeze({ ranges: freeze({}) }),
  lowpass: freeze({ ranges: freeze({ frequency: [10, 24000], q: [0.05, 30] }) }),
  highpass: freeze({ ranges: freeze({ frequency: [10, 24000], q: [0.05, 30] }) }),
  telephone: freeze({ ranges: freeze({ lowFrequency: [10, 24000], highFrequency: [10, 24000], drive: [0.1, 10] }) }),
  compressor: freeze({ ranges: freeze({ thresholdDb: [-80, 0], ratio: [1, 100], kneeDb: [0, 40], attackMs: [0, 1000], releaseMs: [1, 5000], makeupDb: [-24, 24] }) }),
  limiter: freeze({ ranges: freeze({ ceilingDb: [-40, 0], lookaheadMs: [0, 100], releaseMs: [1, 5000] }) }),
  echo: freeze({ ranges: freeze({ delayMs: [1, 2000], feedback: [0, 0.95], mix: [0, 1] }) }),
  reverb: freeze({ ranges: freeze({ roomSize: [0, 1], damping: [0, 1], wet: [0, 1], dry: [0, 1] }) }),
  pitch: freeze({ ranges: freeze({ semitones: [-12, 12] }), required: Object.freeze(['semitones']) }),
  'noise-reduction': freeze({ ranges: freeze({ strength: [0, 1] }), required: Object.freeze(['strength']) })
});
export const EQ_BAND_TYPES = Object.freeze(['peaking', 'lowshelf', 'highshelf']);
export const EQ_BAND_LIMIT = 32;
export const EQ_BAND_RANGES = freeze({ frequency: [10, 24000], gainDb: [-40, 40], q: [0.05, 30] });

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);

/** 番号 6 でしか書けないもの（の名前）の一覧。無ければ空。どれも、今の再生・書き出しでは描けない・鳴らせない。 @param {any} project @returns {string[]} */
export function v6Features(project) {
  /** @type {Set<string>} */
  const found = new Set();
  for (const s of list(project && project.sequences)) {
    if (!isObj(s)) continue;
    for (const t of list(s.videoTracks)) {
      for (const c of list(t && t.clips).filter(isObj)) {
        if ('reversed' in c) found.add('reverse');
        if ('cover' in c) found.add('region-cover');
        const m = isObj(c.look) ? c.look.mask : undefined;
        if (isObj(m) && m.shape === PEN_SHAPE && 'points' in m) found.add('mask-pen');
        if (isObj(c.keyframes) && MASK_KEYFRAME_PROPERTIES.some(k => k in c.keyframes)) found.add('mask-motion');
      }
    }
    for (const t of list(s.audioTracks)) for (const c of list(t && t.clips).filter(isObj)) if ('effects' in c) found.add('audio-effects');
  }
  return [...found];
}

/** @param {any} project */
export const usesV6 = project => v6Features(project).length > 0;
