// 逆再生と音の加工の「重すぎる」上限（VS-84）。純粋な値と関数。数値は、どれも実験的な初期値で、ユーザーの承認済みの値ではない。

/** 逆再生にできる場面が使う、元の動画の長さの上限。これを超える場面は、理由を出して断る。 */
export const REVERSE_MAX_US = 30000000;
/** 1 つの音に並べた加工の「重さ」の合計の上限。 */
export const EFFECT_WEIGHT_LIMIT = 24;
/** 種類ごとの重さ（計算の多さの目安）。 */
export const EFFECT_WEIGHTS = Object.freeze({ equalizer: 1, lowpass: 1, highpass: 1, telephone: 1, compressor: 1, limiter: 1, echo: 2, reverb: 5, pitch: 5 });

/** @param {readonly any[]|undefined} effects */
export const effectWeight = effects => (effects || []).reduce((n, e) => n + (/** @type {any} */ (EFFECT_WEIGHTS)[e && e.type] ?? 1), 0);
/** @param {readonly any[]|undefined} effects */
export const effectsTooHeavy = effects => effectWeight(effects) > EFFECT_WEIGHT_LIMIT;
/** @param {any} clip 使う元の範囲を持つ映像のクリップ */
export const reverseTooLong = clip => clip.sourceOutUs - clip.sourceInUs > REVERSE_MAX_US;

/** 編集の中の、上限を超えた物。無ければ null。 @param {any} project @returns {{code: 'REVERSE_TOO_LONG'|'AUDIO_EFFECTS_HEAVY', clipId: string}|null} */
export function mediaExcess(project) {
  for (const s of project.sequences || []) {
    for (const t of s.videoTracks || []) for (const c of t.clips || []) if (c.reversed && reverseTooLong(c)) return { code: 'REVERSE_TOO_LONG', clipId: c.id };
    for (const t of s.audioTracks || []) for (const c of t.clips || []) if (effectsTooHeavy(c.effects)) return { code: 'AUDIO_EFFECTS_HEAVY', clipId: c.id };
  }
  return null;
}
