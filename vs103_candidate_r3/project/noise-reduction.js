// ノイズリダクション（VS-99、番号 12）の値の決まり。純粋な関数。仕様: docs/design/project-model-v1.12.md
// { strength: 強度 1〜100 の整数, fromUs, toUs: 雑音を見積もる素材の区間（強度を決めたときに使っていた範囲） }。強度 0 は、項目ごと書かない。
// 区間を書いておくので、あとで分割・長さ調整・速さの変更をしても、同じ所の音は変わらない。
// 動画の音は映像のクリップが持ち（速さを変えると組の音のクリップが無くなるため）、BGM・声・分けた音は音のクリップが持つ。

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
const isInt = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isSafeInteger(v);

/** 誤り（無ければ空）。 @param {any} v @returns {string[]} */
export function noiseProblems(v) {
  if (!isObj(v) || Object.keys(v).length !== 3 || !['strength', 'fromUs', 'toUs'].every(k => k in v)) return ['ノイズリダクションは strength・fromUs・toUs'];
  const out = [];
  if (!isInt(v.strength) || v.strength < 1 || v.strength > 100) out.push('strength は 1〜100 の整数');
  if (!isInt(v.fromUs) || !isInt(v.toUs) || v.fromUs < 0 || v.fromUs >= v.toUs) out.push('fromUs < toUs の整数マイクロ秒');
  return out;
}
/** @param {any} a @param {any} b */
export const sameNoise = (a, b) => a === b || (!!a && !!b && a.strength === b.strength && a.fromUs === b.fromUs && a.toUs === b.toUs);
/** 今使っている範囲で見積もる設定。 @param {any} clip @param {number} strength */
export const noiseFor = (clip, strength) => ({ strength, fromUs: clip.sourceInUs, toUs: clip.sourceOutUs });
/** 映像・音のクリップが持てる形か（動画の音は映像の側だけ）。 @param {any} clip @param {boolean} audio 音の段か */
export const canHoldNoise = (clip, audio) => (audio ? clip.linkedGroupId === undefined : clip.kind === 'video' && clip.linkedGroupId !== undefined);

/** @param {any} project @returns {{clip: any, audio: boolean}[]} */
const clipsOf = project => list(project && project.sequences).flatMap(s => [...list(s && s.videoTracks).map(t => ({ t, audio: false })), ...list(s && s.audioTracks).map(t => ({ t, audio: true }))])
  .flatMap(({ t, audio }) => list(t && t.clips).filter(isObj).map(clip => ({ clip, audio })));
/** 番号 12 でしか書けない項目があるか。 @param {any} project */
export const usesNoiseReduction = project => clipsOf(project).some(x => 'noiseReduction' in x.clip);
/** 命令のあとの始末: 音の無くなった映像などに残った設定を消す（draft を書き換える）。 @param {any} draft */
export const pruneNoiseReduction = draft => { for (const { clip, audio } of clipsOf(draft)) if ('noiseReduction' in clip && !canHoldNoise(clip, audio)) delete clip.noiseReduction; };

/** そのクリップの音に効いている設定（組の音なら、映像の側を見る）。無ければ undefined。 @param {any} project @param {string} clipId */
export function noiseReductionOf(project, clipId) {
  const all = clipsOf(project).map(x => x.clip), clip = all.find(c => c.id === clipId);
  if (!clip) return undefined;
  const holder = clip.kind === 'audio' && clip.linkedGroupId !== undefined ? all.find(c => c.kind === 'video' && c.linkedGroupId === clip.linkedGroupId) : clip;
  return holder && holder.noiseReduction;
}
