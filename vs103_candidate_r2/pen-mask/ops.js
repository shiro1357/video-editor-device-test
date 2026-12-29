// 操作の計算。画面を持たない。どれも元の状態を書き換えず、新しい状態を返す
// （変わらないときは、同じものを返す。元に戻すは、呼ぶ側が前の状態を持つだけでよい）。
import { PenMaskError } from './errors.js';
import { MAX_POINTS, MIN_CLOSED_POINTS, MAX_HANDLE } from './limits.js';
import { assertShape, corner, segmentCount, segmentControls } from './shape.js';

/** @typedef {import('./shape.js').Shape} Shape @typedef {import('./shape.js').Point} Point */
/** @typedef {Shape & {selected: number|null}} State */

const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const unit = (/** @type {number} */ v) => clamp(v, 0, 1);
const handle = (/** @type {number} */ v) => clamp(v, -MAX_HANDLE, MAX_HANDLE) + 0; // −0 を 0 にする

/** 新しい状態。shape を渡すと、続きから直せる。 @param {Shape} [shape] @returns {State} */
export function createState(shape = { points: [], closed: false }) {
  assertShape(shape);
  return { points: shape.points.map(p => ({ ...p })), closed: shape.closed, selected: null };
}

/** 保存する形（選択を除く）。 @param {State} state @returns {Shape} */
export const toShape = state => ({ points: state.points.map(p => ({ ...p })), closed: state.closed });

const check = (/** @type {State} */ state, /** @type {number} */ i) => {
  if (!(Number.isInteger(i) && i >= 0 && i < state.points.length)) throw new PenMaskError('BAD_INDEX', '無い点: ' + i);
};
const finite = (/** @type {number[]} */ ...v) => { if (!v.every(Number.isFinite)) throw new PenMaskError('INVALID_INPUT', '数でない値'); };
const replace = (/** @type {State} */ state, /** @type {number} */ i, /** @type {Point} */ p) => ({ ...state, points: state.points.map((q, k) => (k === i ? p : q)), selected: i });

/** @param {State} state @param {number|null} i @returns {State} */
export function select(state, i) {
  if (i !== null) check(state, i);
  return i === state.selected ? state : { ...state, selected: i };
}

/** 開いた形の終わりに点を足す。閉じた形・上限に達した形は変わらない。 @returns {State} */
export function addPoint(/** @type {State} */ state, /** @type {number} */ x, /** @type {number} */ y) {
  finite(x, y);
  if (state.closed || state.points.length >= MAX_POINTS) return state;
  return { ...state, points: [...state.points, corner(unit(x), unit(y))], selected: state.points.length };
}

/** 点を動かす（つまみは一緒に動く）。 @returns {State} */
export function movePoint(/** @type {State} */ state, /** @type {number} */ i, /** @type {number} */ x, /** @type {number} */ y) {
  check(state, i); finite(x, y);
  return replace(state, i, { ...state.points[i], x: unit(x), y: unit(y) });
}

/** 点を消す。閉じた形が 3 点未満になったら、開く。 @returns {State} */
export function deletePoint(/** @type {State} */ state, /** @type {number} */ i) {
  check(state, i);
  const points = state.points.filter((_, k) => k !== i);
  return { points, closed: state.closed && points.length >= MIN_CLOSED_POINTS, selected: null };
}

/**
 * i 番の線の t（0〜1 の間）の所に点を足す。形は変わらない
 * （曲線が素材の外に出ている所に足したときは、点を素材の中に寄せるので、少し変わる）。
 * @returns {State}
 */
export function insertPoint(/** @type {State} */ state, /** @type {number} */ i, /** @type {number} */ t) {
  if (!(Number.isInteger(i) && i >= 0 && i < segmentCount(state))) throw new PenMaskError('BAD_INDEX', '無い線: ' + i);
  if (!(t > 0 && t < 1)) throw new PenMaskError('INVALID_INPUT', 't は 0 と 1 の間');
  if (state.points.length >= MAX_POINTS) return state;
  const j = (i + 1) % state.points.length, a = state.points[i], b = state.points[j];
  const c = segmentControls(state, i);
  const mix = (/** @type {number[]} */ p, /** @type {number[]} */ q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const ab = mix(c[0], c[1]), bc = mix(c[1], c[2]), cd = mix(c[2], c[3]), abc = mix(ab, bc), bcd = mix(bc, cd), at = mix(abc, bcd);
  const straight = !a.outX && !a.outY && !b.inX && !b.inY;
  const x = unit(at[0]), y = unit(at[1]);
  /** @type {Point} */
  const mid = straight ? corner(x, y) : { x, y, mode: 'smooth', inX: handle(abc[0] - at[0]), inY: handle(abc[1] - at[1]), outX: handle(bcd[0] - at[0]), outY: handle(bcd[1] - at[1]) };
  const points = state.points.slice();
  if (!straight) {
    points[i] = { ...a, outX: handle(ab[0] - a.x), outY: handle(ab[1] - a.y) };
    points[j] = { ...points[j], inX: handle(cd[0] - b.x), inY: handle(cd[1] - b.y) };
  }
  points.splice(i + 1, 0, mid);
  return { ...state, points, selected: i + 1 };
}

/**
 * 角 ↔ 曲線。曲線にするときは、前後の点から、なめらかなつまみを作る。角にするときは、つまみを無くす。
 * @returns {State}
 */
export function toggleMode(/** @type {State} */ state, /** @type {number} */ i) {
  check(state, i);
  const p = state.points[i], n = state.points.length;
  if (p.mode === 'smooth') return replace(state, i, corner(p.x, p.y));
  const prev = state.closed || i > 0 ? state.points[(i - 1 + n) % n] : p;
  const next = state.closed || i < n - 1 ? state.points[(i + 1) % n] : p;
  const dx = next.x - prev.x, dy = next.y - prev.y, len = Math.hypot(dx, dy);
  const ux = len ? dx / len : 1, uy = len ? dy / len : 0;
  // 長さは、隣の点までの距離の 3 分の 1（隣が無い側は、反対側と同じ）
  let before = Math.hypot(p.x - prev.x, p.y - prev.y) / 3, after = Math.hypot(next.x - p.x, next.y - p.y) / 3;
  before = before || after || 0.05; after = after || before;
  return replace(state, i, { x: p.x, y: p.y, mode: 'smooth', inX: handle(-ux * before), inY: handle(-uy * before), outX: handle(ux * after), outY: handle(uy * after) });
}

/**
 * つまみを動かす。(x, y) は、つまみの先の位置（素材の割合）。
 * smooth の点は、反対のつまみが一直線のまま向きを変える（長さは保つ）。
 * independent: true は、片方だけ動かして、角にする。mirror: true は、反対も同じ長さにする（点を打ちながら引くとき）。
 * @param {{independent?: boolean, mirror?: boolean}} [opt]
 * @returns {State}
 */
export function moveHandle(/** @type {State} */ state, /** @type {number} */ i, /** @type {'in'|'out'} */ which, /** @type {number} */ x, /** @type {number} */ y, opt = {}) {
  check(state, i); finite(x, y);
  if (which !== 'in' && which !== 'out') throw new PenMaskError('INVALID_INPUT', 'つまみは in か out');
  const p = { ...state.points[i] }, other = which === 'in' ? 'out' : 'in';
  const dx = handle(x - p.x), dy = handle(y - p.y);
  p[`${which}X`] = dx; p[`${which}Y`] = dy;
  if (opt.independent) p.mode = 'corner';
  else if (opt.mirror) { p.mode = 'smooth'; p[`${other}X`] = handle(-dx); p[`${other}Y`] = handle(-dy); }
  else if (p.mode === 'smooth') {
    const len = Math.hypot(dx, dy), keep = Math.hypot(p[`${other}X`], p[`${other}Y`]);
    if (len > 0) { p[`${other}X`] = handle(-dx / len * keep); p[`${other}Y`] = handle(-dy / len * keep); }
  }
  return replace(state, i, p);
}

/** 形を閉じる。3 点未満は変わらない。 @returns {State} */
export function closeShape(/** @type {State} */ state) {
  return state.closed || state.points.length < MIN_CLOSED_POINTS ? state : { ...state, closed: true };
}

/** 全体を動かす。どの点も素材の外へ出ない所で止まる（形はつぶれない）。 @returns {State} */
export function moveAll(/** @type {State} */ state, /** @type {number} */ dx, /** @type {number} */ dy) {
  finite(dx, dy);
  if (!state.points.length) return state;
  const xs = state.points.map(p => p.x), ys = state.points.map(p => p.y);
  const mx = clamp(dx, -Math.min(...xs), 1 - Math.max(...xs)), my = clamp(dy, -Math.min(...ys), 1 - Math.max(...ys));
  return { ...state, points: state.points.map(p => ({ ...p, x: unit(p.x + mx), y: unit(p.y + my) })) };
}
