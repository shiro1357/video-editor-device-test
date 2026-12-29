// 番号 14（v1.14: 縦書き）の検査。仕様: docs/design/project-model-v1.14.md
// 文字の style.vertical を確かめて外し、残りは 1 つ前の番号の検査にかける。
import { validateProjectV13 as validateInner, validateAnyProject as validateUpToInner } from './validate-project-v13.js';
const INNER = 13;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV14(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 14) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 14' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message) => { if (own.length < 1000) own.push({ code: 'VALUE_INVALID', path, message }); };
  if (project.renderSemanticsVersion !== 14) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 14');
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  const strip = (/** @type {any} */ style, /** @type {string} */ path) => {
    if (!isObj(style) || !('vertical' in style)) return style;
    if (style.vertical !== true) err(path + '.vertical', 'vertical は true だけ');
    const { vertical: _v, ...rest } = style;
    return rest;
  };
  const sequences = each(project.sequences, (s, i) => ({ ...s, textTracks: each(s.textTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => ({ ...c, style: strip(c.style, '$.sequences[' + i + '].textTracks[' + j + '].clips[' + k + '].style') })) })) }));
  const characters = each(project.characters, (c, i) => ({ ...c, subtitleStyle: strip(c.subtitleStyle, '$.characters[' + i + '].subtitleStyle') }));
  const inner = { ...project, schemaVersion: INNER, renderSemanticsVersion: INNER, sequences, ...(project.characters === undefined ? {} : { characters }) };
  const errors = [...validateInner(inner, options).errors, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜14 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 14 ? validateProjectV14(project, options) : validateUpToInner(project, options);
}
