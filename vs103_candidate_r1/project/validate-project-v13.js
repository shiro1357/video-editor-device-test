// 番号 13（v1.13: 背景の色）の検査。仕様: docs/design/project-model-v1.13.md
// sequence.background の '#rrggbb' を確かめて 'transparent' に置き換え、残りは 1 つ前の番号の検査にかける。
import { isBackgroundColor } from './background.js';
import { validateProjectV12 as validateInner, validateAnyProject as validateUpToInner } from './validate-project-v12.js';
const INNER = 12;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV13(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 13) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 13' }] };
  const own = project.renderSemanticsVersion === 13 ? [] : [{ code: 'VALUE_INVALID', path: '$.renderSemanticsVersion', message: 'renderSemanticsVersion は 13' }];
  const sequences = Array.isArray(project.sequences) ? project.sequences.map(s => (isObj(s) && isBackgroundColor(s.background) ? { ...s, background: 'transparent' } : s)) : project.sequences;
  const errors = [...validateInner({ ...project, schemaVersion: INNER, renderSemanticsVersion: INNER, sequences }, options).errors, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜13 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 13 ? validateProjectV13(project, options) : validateUpToInner(project, options);
}
