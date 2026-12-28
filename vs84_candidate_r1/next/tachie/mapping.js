// 役割の対応表: どのパーツ画像を、体・眉・目・口のどこに使うか。利用者がいつでも選び直せる。
// 対応表は JSON にできるただの値。直す関数は、元を変えずに新しい対応表を返す。
import { TachieError } from './errors.js';
import { MAX_PART_SIDE } from './limits.js';

export const FORMAT = 'tachie-mapping/1';
export const DEFAULT_EXPRESSION = 'default';
export const EYE_STATES = Object.freeze(/** @type {const} */ (['open', 'half', 'closed']));
export const MOUTH_STATES = Object.freeze(/** @type {const} */ (['closed', 'half', 'open']));
/** 重ねる部品を何枚も置ける役割（下から順）。 */
export const LIST_ROLES = Object.freeze(/** @type {const} */ (['body', 'front']));

/** @typedef {{open: string|null, half: string|null, closed: string|null}} Slots */
/** @typedef {{id: string, name: string, brows: string|null, eyes: Slots, mouth: Slots, extra: string[]}} Expression */
/** @typedef {{format: string, canvas: {width: number, height: number}, body: string[], front: string[], expressions: Expression[], offsets: Record<string, {x: number, y: number}>}} Mapping expressions[0] がふだんの表情（id は default） */

/** @param {string} id @param {string} name @returns {Expression} */
export const emptyExpression = (id, name) => ({ id, name, brows: null, eyes: { open: null, half: null, closed: null }, mouth: { closed: null, half: null, open: null }, extra: [] });

/** @param {{width: number, height: number}} canvas @returns {Mapping} */
export const emptyMapping = canvas => ({ format: FORMAT, canvas: { width: canvas.width, height: canvas.height }, body: [], front: [], expressions: [emptyExpression(DEFAULT_EXPRESSION, '通常')], offsets: {} });

/** 対応表で使っている画像の名前（重複なし）。 @param {Mapping} m */
export function mappedFiles(m) {
  const all = [...m.body, ...m.front];
  for (const e of m.expressions) all.push(...[e.brows, ...EYE_STATES.map(s => e.eyes[s]), ...MOUTH_STATES.map(s => e.mouth[s]), ...e.extra].filter(x => x !== null));
  return [...new Set(/** @type {string[]} */ (all))];
}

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

/**
 * 形を確かめる。pack を渡すと、使っている画像が ZIP にあるかも確かめる。
 * @param {any} m @param {{parts: Map<string, unknown>}} [pack] @returns {string[]} 問題の一覧（空なら正しい）
 */
export function validateMapping(m, pack) {
  /** @type {string[]} */ const errors = [];
  const obj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const text = (/** @type {any} */ v) => typeof v === 'string' && v.length > 0 && v.length <= 300;
  const slot = (/** @type {any} */ v, /** @type {string} */ at) => { if (v !== null && !text(v)) errors.push(at + ': 画像の名前か null'); };
  const list = (/** @type {any} */ v, /** @type {string} */ at) => { if (!Array.isArray(v) || v.length > 100 || !v.every(text)) errors.push(at + ': 画像の名前の配列'); };
  if (!obj(m) || m.format !== FORMAT) return ['format が違う'];
  const size = (/** @type {any} */ n) => Number.isInteger(n) && n >= 1 && n <= MAX_PART_SIDE;
  if (!obj(m.canvas) || !size(m.canvas.width) || !size(m.canvas.height)) errors.push('canvas: 1〜' + MAX_PART_SIDE);
  list(m.body, 'body'); list(m.front, 'front');
  if (!Array.isArray(m.expressions) || !m.expressions.length || m.expressions.length > 50 || m.expressions[0]?.id !== DEFAULT_EXPRESSION) errors.push('expressions: 先頭は default（50 まで）');
  else {
    const ids = new Set();
    for (const e of m.expressions) {
      if (!obj(e) || !text(e.id) || !text(e.name) || !obj(e.eyes) || !obj(e.mouth)) { errors.push('expressions: 形が違う'); continue; }
      if (ids.has(e.id)) errors.push('expressions: 同じ id ' + e.id);
      ids.add(e.id);
      slot(e.brows, e.id + '.brows'); list(e.extra, e.id + '.extra');
      for (const s of EYE_STATES) slot(e.eyes[s], e.id + '.eyes.' + s);
      for (const s of MOUTH_STATES) slot(e.mouth[s], e.id + '.mouth.' + s);
    }
  }
  if (!obj(m.offsets) || !Object.values(m.offsets).every(o => obj(o) && Number.isInteger(o.x) && Number.isInteger(o.y) && Math.abs(o.x) <= MAX_PART_SIDE && Math.abs(o.y) <= MAX_PART_SIDE)) errors.push('offsets: 整数の x・y');
  if (!errors.length && pack) for (const f of mappedFiles(m)) if (!pack.parts.has(f)) errors.push('ZIP に無い画像: ' + f);
  return errors;
}

/** 保存した文字列を読み戻す。 @param {string} text @param {{parts: Map<string, unknown>}} [pack] @returns {Mapping} */
export function parseMapping(text, pack) {
  let m;
  try { m = JSON.parse(text); } catch (_) { throw new TachieError('MAPPING_INVALID', 'JSON ではない'); }
  const errors = validateMapping(m, pack);
  if (errors.length) throw new TachieError('MAPPING_INVALID', errors[0], { errors });
  return m;
}
