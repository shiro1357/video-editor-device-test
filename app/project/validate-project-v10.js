// 番号 10（v1.10: 文字の字間・影）の検査。仕様: docs/design/project-model-v1.10.md
// 字間・影を確かめて外し、残りは番号 9 の検査にかける（見た目の効果・速度カーブ・段の番号は、あってもなくてもよい）。
import { textDetailProblems, withoutTextDetails } from './text-details.js';
import { validateProjectV9, validateAnyProject as validateUpToV9 } from './validate-project-v9.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV10(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 10) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 10' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message) => { if (own.length < 1000) own.push({ code: 'VALUE_INVALID', path, message }); };
  if (project.renderSemanticsVersion !== 10) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 10');
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  /** @param {any} style @param {string} path */
  const strip = (style, path) => {
    if (!isObj(style)) return style;
    for (const p of textDetailProblems(style)) err(path + '.' + p.key, p.message);
    return withoutTextDetails(style);
  };
  const inner = { ...project, schemaVersion: 9, renderSemanticsVersion: 9 };
  if ('characters' in project) inner.characters = each(project.characters, (c, i) => ('subtitleStyle' in c ? { ...c, subtitleStyle: strip(c.subtitleStyle, '$.characters[' + i + '].subtitleStyle') } : c));
  inner.sequences = each(project.sequences, (s, i) => ({ ...s, textTracks: each(s.textTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => ({ ...c, style: strip(c.style, '$.sequences[' + i + '].textTracks[' + j + '].clips[' + k + '].style') })) })) }));
  const errors = [...validateProjectV9(inner, options).errors, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜10 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 10 ? validateProjectV10(project, options) : validateUpToV9(project, options);
}
