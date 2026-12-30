// 番号 15（v1.15: 美肌）の検査。仕様: docs/design/project-model-v1.15.md
// look.effects.skin を確かめて外し、残りは 1 つ前の番号の検査にかける（ほかの効果が無ければ effects ごと外す）。
import { validateProjectV14 as validateInner, validateAnyProject as validateUpToInner } from './validate-project-v14.js';
const INNER = 14;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV15(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 15) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 15' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  if (project.renderSemanticsVersion !== 15) own.push({ code: 'VALUE_INVALID', path: '$.renderSemanticsVersion', message: 'renderSemanticsVersion は 15' });
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  const sequences = each(project.sequences, (s, i) => ({ ...s, videoTracks: each(s.videoTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => {
    if (!isObj(c.look?.effects) || !('skin' in c.look.effects)) return c;
    const { skin, ...effects } = c.look.effects, { effects: _, ...look } = c.look;
    if (!isObj(skin) || Object.keys(skin).length !== 1 || !(typeof skin.strength === 'number' && skin.strength > 0 && skin.strength <= 100)) {
      if (own.length < 1000) own.push({ code: 'VALUE_INVALID', path: '$.sequences[' + i + '].videoTracks[' + j + '].clips[' + k + '].look.effects.skin', message: 'strength は 0 より大きく 100 以下' });
    }
    return { ...c, look: Object.keys(effects).length ? { ...look, effects } : look };
  }) })) }));
  const errors = [...validateInner({ ...project, schemaVersion: INNER, renderSemanticsVersion: INNER, sequences }, options).errors, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜15 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 15 ? validateProjectV15(project, options) : validateUpToInner(project, options);
}
