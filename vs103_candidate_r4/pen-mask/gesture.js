// 指の当たり判定と、押してから離すまでの操作。画面の要素には触らない。
// view = 画面の上で素材が置かれている四角 {x, y, width, height}（CSS px）。回転・反転して置くときは、
// 呼ぶ側が指の位置を、回す前・返す前の位置に直してから渡す。
import { MAX_POINTS, HIT_RADIUS, DRAG_SLOP } from './limits.js';
import { PenMaskError } from './errors.js';
import { segmentCount, segmentControls, bezier, flatten } from './shape.js';
import * as ops from './ops.js';

/** @typedef {import('./ops.js').State} State */
/** @typedef {{x: number, y: number, width: number, height: number}} View */
/**
 * @typedef {{type: 'handle', index: number, which: 'in'|'out'} | {type: 'point', index: number}
 *   | {type: 'segment', index: number, t: number} | {type: 'inside'} | {type: 'none'}} Hit
 */

export const toScreen = (/** @type {View} */ v, /** @type {number} */ x, /** @type {number} */ y) => /** @type {[number, number]} */ ([v.x + x * v.width, v.y + y * v.height]);
export const toShapeSpace = (/** @type {View} */ v, /** @type {number} */ sx, /** @type {number} */ sy) => /** @type {[number, number]} */ ([(sx - v.x) / v.width, (sy - v.y) / v.height]);

const checkView = (/** @type {View} */ v) => { if (!(v.width > 0 && v.height > 0)) throw new PenMaskError('INVALID_INPUT', '画面の大きさが無い'); };

/**
 * 指の下にあるもの。順: 選んだ点のつまみ → 点 → 線 → 形の中。
 * @param {State} state @param {View} view @param {number} sx @param {number} sy @returns {Hit}
 */
export function hitTest(state, view, sx, sy, radius = HIT_RADIUS) {
  checkView(view);
  const dist = (/** @type {[number, number]} */ p) => Math.hypot(p[0] - sx, p[1] - sy);
  const sel = state.selected === null ? null : state.points[state.selected];
  if (sel) {
    /** @type {{which: 'in'|'out', d: number}|null} */
    let best = null;
    const toAnchor = dist(toScreen(view, sel.x, sel.y));
    for (const which of /** @type {const} */ (['out', 'in'])) {
      const hx = sel[`${which}X`], hy = sel[`${which}Y`];
      if (!hx && !hy) continue;
      const d = dist(toScreen(view, sel.x + hx, sel.y + hy));
      // 短いつまみが点と重なるときは、近いほうを取る
      if (d <= radius && d < toAnchor && (!best || d < best.d)) best = { which, d };
    }
    if (best) return { type: 'handle', index: /** @type {number} */ (state.selected), which: best.which };
  }
  let point = -1, near = radius;
  state.points.forEach((p, i) => { const d = dist(toScreen(view, p.x, p.y)); if (d <= near) { near = d; point = i; } });
  if (point >= 0) return { type: 'point', index: point };
  let segment = -1, at = 0, line = radius;
  for (let i = 0; i < segmentCount(state); i++) {
    const c = segmentControls(state, i);
    const d = (/** @type {number} */ t) => { const p = bezier(c, t); return dist(toScreen(view, p[0], p[1])); };
    let t = 0, m = Infinity;
    for (let k = 0; k <= 64; k++) { const v = d(k / 64); if (v < m) { m = v; t = k / 64; } }
    for (let step = 1 / 128; step > 1e-4; step /= 2) for (const u of [t - step, t + step]) if (u >= 0 && u <= 1) { const v = d(u); if (v < m) { m = v; t = u; } }
    if (m <= line) { line = m; segment = i; at = t; }
  }
  if (segment >= 0) return { type: 'segment', index: segment, t: Math.min(0.999, Math.max(0.001, at)) };
  if (state.closed) {
    const poly = flatten(state, view.width, view.height), px = sx - view.x, py = sy - view.y;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[j];
      if ((ay > py) !== (by > py) && px < ax + (py - ay) / (by - ay) * (bx - ax)) inside = !inside;
    }
    if (inside) return { type: 'inside' };
  }
  return { type: 'none' };
}

/**
 * 指を置いた所から操作を始める。返った物を dragTo・endGesture に渡す。
 * @param {State} state @param {View} view @param {number} sx @param {number} sy
 */
export function startGesture(state, view, sx, sy) {
  let hit = hitTest(state, view, sx, sy), base = state, added = false;
  const [x, y] = toShapeSpace(view, sx, sy);
  // 開いた形では、点（とつまみ）以外は、新しい点を打つ
  if (!state.closed && hit.type !== 'point' && hit.type !== 'handle' && state.points.length < MAX_POINTS) {
    base = ops.addPoint(state, x, y); added = true;
    hit = { type: 'point', index: base.points.length - 1 };
  }
  return { start: state, base, view, hit, added, sx, sy, moved: false, state: base };
}

/** @typedef {ReturnType<typeof startGesture>} Gesture */

/** 指が動いた。いつも始めの状態から計算するので、ずれが積もらない。 @returns {Gesture} */
export function dragTo(/** @type {Gesture} */ g, /** @type {number} */ sx, /** @type {number} */ sy) {
  const moved = g.moved || Math.hypot(sx - g.sx, sy - g.sy) > DRAG_SLOP;
  if (!moved) return g;
  const { view, hit, base } = g, [x, y] = toShapeSpace(view, sx, sy);
  const dx = (sx - g.sx) / view.width, dy = (sy - g.sy) / view.height;
  let state = base;
  if (g.added && hit.type === 'point') state = ops.moveHandle(base, hit.index, 'out', x, y, { mirror: true }); // 打ちながら引くと曲線
  else if (hit.type === 'point') { const p = base.points[hit.index]; state = ops.movePoint(base, hit.index, p.x + dx, p.y + dy); }
  else if (hit.type === 'handle') { const p = base.points[hit.index]; state = ops.moveHandle(base, hit.index, hit.which, p.x + p[`${hit.which}X`] + dx, p.y + p[`${hit.which}Y`] + dy); }
  else if (hit.type === 'segment' || hit.type === 'inside') state = ops.moveAll(base, dx, dy);
  return { ...g, moved, state };
}

/**
 * 指を離した。動かさずに離したとき（タップ）:
 * 開いた形の始めの点 → 閉じる。選んである点 → 角と曲線の切り替え。ほかの点 → 選ぶ。線 → 点を足す。何も無い所 → 選ぶのをやめる。
 * @returns {State}
 */
export function endGesture(/** @type {Gesture} */ g) {
  if (g.moved || g.added) return g.state;
  const { hit, start } = g;
  if (hit.type === 'point') {
    if (!start.closed && hit.index === 0 && start.points.length >= 3) return ops.select(ops.closeShape(start), 0);
    return start.selected === hit.index ? ops.toggleMode(start, hit.index) : ops.select(start, hit.index);
  }
  if (hit.type === 'segment') return ops.insertPoint(start, hit.index, hit.t);
  return hit.type === 'handle' ? start : ops.select(start, null); // つまみのタップは何もしない
}
