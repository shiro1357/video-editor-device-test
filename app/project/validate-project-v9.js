// 番号 9（v1.9: 見た目の効果 look.effects）の検査。仕様: docs/design/project-model-v1.9.md
// effects を確かめて外し、残りは番号 8 の検査にかける（速度カーブ・段の番号は、あってもなくてもよい）。
import { effectsProblems } from './effects-v9.js';
import { validateProjectV8, validateAnyProject as validateUpToV8 } from './validate-project-v8.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV9(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 9) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 9' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message, code = 'VALUE_INVALID') => { if (own.length < 1000) own.push({ code, path, message }); };
  if (project.renderSemanticsVersion !== 9) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 9');
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  const sequences = each(project.sequences, (s, i) => ({ ...s, videoTracks: each(s.videoTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => {
    if (!isObj(c.look) || !('effects' in c.look)) return c;
    const { effects, ...look } = c.look;
    for (const e of effectsProblems(effects)) err('$.sequences[' + i + '].videoTracks[' + j + '].clips[' + k + '].look.effects' + e.path, e.message, e.code);
    return { ...c, look };
  }) })) }));
  const base = validateProjectV8({ ...project, schemaVersion: 8, renderSemanticsVersion: 8, sequences }, options).errors;
  const errors = [...base, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜9 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 9 ? validateProjectV9(project, options) : validateUpToV8(project, options);
}
