// 役割の対応表: どのパーツ画像を、体・眉・目・口のどこに使うか。利用者がいつでも選び直せる。
// 対応表は JSON にできるただの値。直す関数は、元を変えずに新しい対応表を返す。
import { TachieError } from './errors.js';
import { DEFAULT_EXPRESSION, EYE_STATES, FORMAT, MOUTH_STATES, mappedFiles, validateMapping } from '../project/tachie-mapping.js';

export { DEFAULT_EXPRESSION, EYE_STATES, FORMAT, mappedFiles, MOUTH_STATES, validateMapping };
/** 重ねる部品を何枚も置ける役割（下から順）。 */
export const LIST_ROLES = Object.freeze(/** @type {const} */ (['body', 'front']));

/** @typedef {import('../project/tachie-mapping.js').Slots} Slots */
/** @typedef {import('../project/tachie-mapping.js').Expression} Expression */
/** @typedef {import('../project/tachie-mapping.js').Mapping} Mapping */

/** @param {string} id @param {string} name @returns {Expression} */
export const emptyExpression = (id, name) => ({ id, name, brows: null, eyes: { open: null, half: null, closed: null }, mouth: { closed: null, half: null, open: null }, extra: [] });

/** @param {{width: number, height: number}} canvas @returns {Mapping} */
export const emptyMapping = canvas => ({ format: FORMAT, canvas: { width: canvas.width, height: canvas.height }, body: [], front: [], expressions: [emptyExpression(DEFAULT_EXPRESSION, '通常')], offsets: {} });

/**
 * 直す。edit は写しを書き換える。結果が形に合わなければ投げる。
 * @param {Mapping} m @param {(draft: Mapping) => void} edit @returns {Mapping}
 */
function change(m, edit) {
  const draft = structuredClone(m);
  edit(draft);
  const errors = validateMapping(draft);
  if (errors.length) throw new TachieError('MAPPING_INVALID', errors[0], { errors });
  return draft;
}
/** @param {Mapping} m @param {string} id */
function expressionOf(m, id) {
  const e = m.expressions.find(x => x.id === id);
  if (!e) throw new TachieError('MAPPING_NO_EXPRESSION', '表情が無い: ' + id);
  return e;
}

/**
 * 眉・目・口の 1 か所を選び直す。file が null なら外す。
 * @param {Mapping} m @param {string} expressionId @param {'brows'|'eyes'|'mouth'} role @param {'open'|'half'|'closed'|null} state brows のときは null @param {string|null} file
 */
export function setSlot(m, expressionId, role, state, file) {
  return change(m, d => {
    const e = expressionOf(d, expressionId);
    if (role === 'brows' && state === null) e.brows = file;
    else if (role === 'eyes' && state && EYE_STATES.includes(state)) e.eyes[state] = file;
    else if (role === 'mouth' && state && MOUTH_STATES.includes(state)) e.mouth[state] = file;
    else throw new TachieError('MAPPING_INVALID', '役割の指定が違う');
  });
}
/** 体・手前の並び（下から順）を入れ替える。 @param {Mapping} m @param {'body'|'front'} role @param {string[]} files */
export const setList = (m, role, files) => change(m, d => { if (!LIST_ROLES.includes(role)) throw new TachieError('MAPPING_INVALID', '役割の指定が違う'); d[role] = [...files]; });
/** その表情だけで重ねる部品（涙・汗など）。 @param {Mapping} m @param {string} expressionId @param {string[]} files */
export const setExtra = (m, expressionId, files) => change(m, d => { expressionOf(d, expressionId).extra = [...files]; });
/** @param {Mapping} m @param {string} id @param {string} name */
export const addExpression = (m, id, name) => change(m, d => { d.expressions.push(emptyExpression(id, name)); });
/** ふだんの表情は消せない。 @param {Mapping} m @param {string} id */
export const removeExpression = (m, id) => change(m, d => {
  if (id === DEFAULT_EXPRESSION) throw new TachieError('MAPPING_INVALID', 'ふだんの表情は消せない');
  expressionOf(d, id);
  d.expressions = d.expressions.filter(e => e.id !== id);
});
/** 部品を置く位置（重ね合わせる絵の左上からの画素）。0,0 は消す。 @param {Mapping} m @param {string} file @param {{x: number, y: number}} at */
export const setOffset = (m, file, at) => change(m, d => { if (at.x || at.y) d.offsets[file] = { x: at.x, y: at.y }; else delete d.offsets[file]; });
/** @param {Mapping} m @param {{width: number, height: number}} size */
export const setCanvas = (m, size) => change(m, d => { d.canvas = { width: size.width, height: size.height }; });

/** 保存した文字列を読み戻す。 @param {string} text @param {{parts: Map<string, unknown>}} [pack] @returns {Mapping} */
export function parseMapping(text, pack) {
  let m;
  try { m = JSON.parse(text); } catch (_) { throw new TachieError('MAPPING_INVALID', 'JSON ではない'); }
  const errors = validateMapping(m, pack);
  if (errors.length) throw new TachieError('MAPPING_INVALID', errors[0], { errors });
  return m;
}
