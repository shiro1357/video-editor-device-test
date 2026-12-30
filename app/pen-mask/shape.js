// 形の持ち方と、その検査、線の計算。
// 座標は素材に対する割合（x は幅、y は高さ。左上が 0,0）。つまみは、点からのずれ。
import { PenMaskError } from './errors.js';
import { MAX_POINTS, MIN_CLOSED_POINTS, MAX_HANDLE } from './limits.js';

/**
 * @typedef {{x: number, y: number, mode: 'corner'|'smooth', inX: number, inY: number, outX: number, outY: number}} Point
 *   corner は 2 本のつまみが別々（両方 0 なら直線の角）。smooth は一直線にそろう。
 * @typedef {{points: Point[], closed: boolean}} Shape
 * @typedef {[number, number]} Vec
 */

export const POINT_KEYS = /** @type {const} */ (['x', 'y', 'mode', 'inX', 'inY', 'outX', 'outY']);

/** @returns {Point} */
export const corner = (/** @type {number} */ x, /** @type {number} */ y) => ({ x, y, mode: 'corner', inX: 0, inY: 0, outX: 0, outY: 0 });

/**
 * 形を調べる。保存・読み込みの境目で使う。
 * @param {unknown} shape
 * @returns {{path: string, message: string}[]} 問題の一覧（空なら正しい）
 */
export function validateShape(shape) {
  /** @type {{path: string, message: string}[]} */
  const errors = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message) => errors.push({ path, message });
  const isObj = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObj(shape)) { err('', 'オブジェクト'); return errors; }
  const s = /** @type {any} */ (shape);
  for (const k of Object.keys(s)) if (k !== 'points' && k !== 'closed') err(k, '知らない項目');
  if (typeof s.closed !== 'boolean') err('closed', '真偽値');
  if (!Array.isArray(s.points)) { err('points', '配列'); return errors; }
  if (s.points.length > MAX_POINTS) { err('points', '点は ' + MAX_POINTS + ' 個まで'); return errors; }
  if (s.closed === true && s.points.length < MIN_CLOSED_POINTS) err('points', '閉じた形は点が ' + MIN_CLOSED_POINTS + ' 個以上');
  for (let i = 0; i < s.points.length; i++) {
    const p = s.points[i], at = 'points[' + i + ']';
    if (!isObj(p)) { err(at, 'オブジェクト'); continue; }
    for (const k of Object.keys(p)) if (!(/** @type {readonly string[]} */ (POINT_KEYS)).includes(k)) err(at + '.' + k, '知らない項目');
    if (p.mode !== 'corner' && p.mode !== 'smooth') err(at + '.mode', 'corner か smooth');
    for (const [k, min, max] of /** @type {const} */ ([['x', 0, 1], ['y', 0, 1], ['inX', -MAX_HANDLE, MAX_HANDLE], ['inY', -MAX_HANDLE, MAX_HANDLE], ['outX', -MAX_HANDLE, MAX_HANDLE], ['outY', -MAX_HANDLE, MAX_HANDLE]])) {
      if (!(Number.isFinite(p[k]) && p[k] >= min && p[k] <= max)) err(at + '.' + k, min + '〜' + max + ' の数');
    }
  }
  return errors;
}

/** @param {unknown} shape @returns {asserts shape is Shape} */
export function assertShape(shape) {
  const errors = validateShape(shape);
  if (errors.length) throw new PenMaskError('INVALID_SHAPE', errors.map(e => e.path + ': ' + e.message).join(' / '));
}

/** 線の数。開いた形は点の数 − 1。 @param {Shape} shape */
export const segmentCount = shape => (shape.closed ? shape.points.length : Math.max(0, shape.points.length - 1));

/** i 番の線の 4 つの制御点（3 次ベジェ）。 @param {Shape} shape @param {number} i @returns {[Vec, Vec, Vec, Vec]} */
export function segmentControls(shape, i) {
  const a = shape.points[i], b = shape.points[(i + 1) % shape.points.length];
  return [[a.x, a.y], [a.x + a.outX, a.y + a.outY], [b.x + b.inX, b.y + b.inY], [b.x, b.y]];
}

/** 3 次ベジェの t の位置。 @param {[Vec, Vec, Vec, Vec]} c @param {number} t @returns {Vec} */
export function bezier(c, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]];
}

/**
 * 曲線を折れ線にする（width × height の画素で、ずれが tolerance 画素以内くらい）。
 * 閉じた形は、始めの点を終わりに重ねない。
 * @param {Shape} shape @param {number} width @param {number} height @param {number} [tolerance]
 * @returns {Vec[]}
 */
export function flatten(shape, width, height, tolerance = 0.25) {
  /** @type {Vec[]} */
  const out = [];
  const n = segmentCount(shape);
  for (let i = 0; i < n; i++) {
    const c = segmentControls(shape, i), px = c.map(p => /** @type {Vec} */ ([p[0] * width, p[1] * height]));
    // 2 階の差の大きさから、分ける数を決める
    const bend = Math.max(...[0, 1].map(k => Math.hypot(px[k][0] - 2 * px[k + 1][0] + px[k + 2][0], px[k][1] - 2 * px[k + 1][1] + px[k + 2][1])));
    const straight = !(c[0][0] !== c[1][0] || c[0][1] !== c[1][1] || c[3][0] !== c[2][0] || c[3][1] !== c[2][1]);
    const steps = straight ? 1 : Math.min(256, Math.max(1, Math.ceil(Math.sqrt(0.75 * bend / tolerance))));
    for (let s = 0; s < steps; s++) out.push(bezier(/** @type {any} */ (px), s / steps));
  }
  if (!shape.closed && shape.points.length) { const last = shape.points[shape.points.length - 1]; out.push([last.x * width, last.y * height]); }
  return out;
}
