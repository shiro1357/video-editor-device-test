// 立ち絵の役割の対応表の形（tachie-mapping/1）。編集データの検査と、app/tachie が同じものを使う。純粋な値と関数。

/** 部品を重ねる絵の 1 辺の上限（実験的な初期値）。 */
export const MAX_PART_SIDE = 4096;
export const FORMAT = 'tachie-mapping/1';
export const DEFAULT_EXPRESSION = 'default';
export const EYE_STATES = Object.freeze(/** @type {const} */ (['open', 'half', 'closed']));
export const MOUTH_STATES = Object.freeze(/** @type {const} */ (['closed', 'half', 'open']));
/** @typedef {{open: string|null, half: string|null, closed: string|null}} Slots */
/** @typedef {{id: string, name: string, brows: string|null, eyes: Slots, mouth: Slots, extra: string[]}} Expression */
/** @typedef {{format: string, canvas: {width: number, height: number}, body: string[], front: string[], expressions: Expression[], offsets: Record<string, {x: number, y: number}>}} Mapping expressions[0] がふだんの表情（id は default） */

/** 対応表で使っている画像の名前（重複なし）。 @param {Mapping} m */
export function mappedFiles(m) {
  const all = [...m.body, ...m.front];
  for (const e of m.expressions) all.push(...[e.brows, ...EYE_STATES.map(s => e.eyes[s]), ...MOUTH_STATES.map(s => e.mouth[s]), ...e.extra].filter(x => x !== null));
  return [...new Set(/** @type {string[]} */ (all))];
}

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

