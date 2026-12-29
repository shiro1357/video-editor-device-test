// 逆再生と音の加工の「重すぎる」上限（VS-84）。純粋な値と関数。数値は、どれも実験的な初期値で、ユーザーの承認済みの値ではない。

/** 逆再生にできる場面が使う、元の動画の長さの上限。これを超える場面は、理由を出して断る。 */
export const REVERSE_MAX_US = 30000000;
/** 1 つの音に並べた加工の「重さ」の合計の上限。 */
export const EFFECT_WEIGHT_LIMIT = 24;
/** 種類ごとの重さ（計算の多さの目安）。 */
export const EFFECT_WEIGHTS = Object.freeze({ equalizer: 1, lowpass: 1, highpass: 1, telephone: 1, compressor: 1, limiter: 1, echo: 2, reverb: 5, pitch: 5 });

/** ノイズリダクション（VS-99）の重さ。測った時間（48 kHz ステレオ 1 秒あたり約 13 ミリ秒）が、リバーブ（約 6）とピッチ（約 40）の間なので、同じ 5。 */
export const NOISE_REDUCTION_WEIGHT = 5;

/** @param {readonly any[]|undefined} effects @param {unknown} [noise] ノイズリダクションの設定（あれば数える） */
export const effectWeight = (effects, noise) => (effects || []).reduce((n, e) => n + (/** @type {any} */ (EFFECT_WEIGHTS)[e && e.type] ?? 1), noise ? NOISE_REDUCTION_WEIGHT : 0);
/** @param {readonly any[]|undefined} effects @param {unknown} [noise] */
export const effectsTooHeavy = (effects, noise) => effectWeight(effects, noise) > EFFECT_WEIGHT_LIMIT;
/** @param {any} clip 使う元の範囲を持つ映像のクリップ */
export const reverseTooLong = clip => clip.sourceOutUs - clip.sourceInUs > REVERSE_MAX_US;

/** 編集の中の、上限を超えた物。無ければ null。 @param {any} project @returns {{code: 'REVERSE_TOO_LONG'|'AUDIO_EFFECTS_HEAVY', clipId: string}|null} */
export function mediaExcess(project) {
  for (const s of project.sequences || []) {
    for (const t of s.videoTracks || []) for (const c of t.clips || []) if (c.reversed && reverseTooLong(c)) return { code: 'REVERSE_TOO_LONG', clipId: c.id };
    // 動画の音のノイズリダクションは、映像のクリップが持つ
    const linked = new Map((s.videoTracks || []).flatMap((/** @type {any} */ t) => t.clips || []).filter((/** @type {any} */ c) => c.noiseReduction && c.linkedGroupId !== undefined).map((/** @type {any} */ c) => [c.linkedGroupId, c.noiseReduction]));
    for (const t of s.audioTracks || []) for (const c of t.clips || []) if (effectsTooHeavy(c.effects, c.noiseReduction || linked.get(c.linkedGroupId))) return { code: 'AUDIO_EFFECTS_HEAVY', clipId: c.id };
  }
  return null;
}
