// 番号 11（v1.11: 動きが終わったあとの動き・フロート・ポップ）の検査。仕様: docs/design/project-model-v1.11.md
// 足した値を確かめて外し、残りは番号 10 の検査にかける（字間・影・見た目の効果などは、あってもなくてもよい）。
import { KEYFRAME_LOOPS, V11_ANIMATIONS, canLoop } from './keyframe-loop.js';
import { validateProjectV10, validateAnyProject as validateUpToV10 } from './validate-project-v10.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV11(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 11) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 11' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message) => { if (own.length < 1000) own.push({ code: 'VALUE_INVALID', path, message }); };
  if (project.renderSemanticsVersion !== 11) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 11');
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  /** 足した名前の動きは、使える所だけ。形の検査のために、前からある名前（fade）に替えて渡す。 @param {any} clip @param {string} path */
  const moves = (clip, path) => {
    if (!isObj(clip.animation)) return clip;
    const animation = Object.fromEntries(Object.entries(clip.animation).map(([part, a]) => {
      if (!isObj(a) || typeof a.type !== 'string' || !Object.hasOwn(V11_ANIMATIONS, a.type)) return [part, a];
      if (V11_ANIMATIONS[a.type] !== part) err(path + '.animation.' + part + '.type', a.type + ' は ' + V11_ANIMATIONS[a.type] + ' だけ');
      return [part, { ...a, type: 'fade' }];
    }));
    return { ...clip, animation };
  };
  /** @param {any} clip @param {string} path */
  const picture = (clip, path) => {
    const c = moves(clip, path);
    if (!('keyframeLoop' in c)) return c;
    const { keyframeLoop, ...rest } = c;
    if (!KEYFRAME_LOOPS.includes(keyframeLoop)) err(path + '.keyframeLoop', KEYFRAME_LOOPS.join(' か '));
    else if (!canLoop(c)) err(path + '.keyframeLoop', '点が 2 つ以上ある項目が要る');
    return rest;
  };
  const inner = { ...project, schemaVersion: 10, renderSemanticsVersion: 10 };
  inner.sequences = each(project.sequences, (s, i) => ({
    ...s,
    videoTracks: each(s.videoTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => picture(c, '$.sequences[' + i + '].videoTracks[' + j + '].clips[' + k + ']')) })),
    textTracks: each(s.textTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => moves(c, '$.sequences[' + i + '].textTracks[' + j + '].clips[' + k + ']')) }))
  }));
  const errors = [...validateProjectV10(inner, options).errors, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜11 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 11 ? validateProjectV11(project, options) : validateUpToV10(project, options);
}
