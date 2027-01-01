// プレビューの枠（transform-box.js）の計算。純粋な関数。

/** 大きさの範囲（右の欄の「拡大」と同じ 10〜400 %）。 */
export const SCALE_MIN = 0.1, SCALE_MAX = 4;

/** 指で (dx, dy)（編集の画面の画素）動かしたあとの位置。右の欄の範囲（画面 1 枚ぶん）に収める。
 * @param {{x: number, y: number}} from @param {number} dx @param {number} dy @param {{width: number, height: number}} size */
export function movedPosition(from, dx, dy, size) {
  const fit = (/** @type {number} */ v, /** @type {number} */ was, /** @type {number} */ limit) => Math.round(Math.max(Math.min(-limit, was), Math.min(Math.max(limit, was), v)));
  return { x: fit(from.x + dx, from.x, size.width), y: fit(from.y + dy, from.y, size.height) };
}

/** 角を start から now へ動かしたあとの大きさ。中心（center）からの距離の比で、縦横の比を保って変える。
 * @param {{x: number, y: number}} from @param {{x: number, y: number}} start @param {{x: number, y: number}} now @param {{x: number, y: number}} center */
export function scaledBy(from, start, now, center) {
  const base = Math.hypot(start.x - center.x, start.y - center.y);
  if (!(base > 1)) return { x: from.x, y: from.y };
  const low = Math.min(1, SCALE_MIN / Math.min(from.x, from.y)), high = Math.max(1, SCALE_MAX / Math.max(from.x, from.y));
  const r = Math.max(low, Math.min(high, Math.hypot(now.x - center.x, now.y - center.y) / base));
  const round = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
  return { x: round(from.x * r), y: round(from.y * r) };
}

/** 端の真ん中を start から now へ動かしたあとの、その向きだけの大きさ。中心からの、絵の軸（回したあとの向き）に沿った距離の比で変える。
 * @param {number} from その向きの今の大きさ @param {{x: number, y: number}} start @param {{x: number, y: number}} now @param {{x: number, y: number}} center
 * @param {'x'|'y'} axis @param {number} rotationDeg */
export function stretchedBy(from, start, now, center, axis, rotationDeg) {
  const r = rotationDeg * Math.PI / 180, u = axis === 'x' ? { x: Math.cos(r), y: Math.sin(r) } : { x: -Math.sin(r), y: Math.cos(r) };
  const along = (/** @type {{x: number, y: number}} */ p) => (p.x - center.x) * u.x + (p.y - center.y) * u.y;
  const base = along(start);
  if (!(Math.abs(base) > 1)) return from;
  const value = Math.max(Math.min(SCALE_MIN, from), Math.min(Math.max(SCALE_MAX, from), from * along(now) / base));
  return Math.round(value * 1000) / 1000;
}

/** 切り抜いたあとの絵の 4 つの角の、プレビューの枠の中の位置（左上から時計回り）。
 * @param {{toSeq: (u: number, v: number) => {x: number, y: number}}} map @param {{left?: number, right?: number, top?: number, bottom?: number}|undefined} crop
 * @param {{w: number, h: number, k: number, size: {width: number, height: number}}} view */
export function cornersOnScreen(map, crop, view) {
  const l = crop?.left || 0, r = 1 - (crop?.right || 0), t = crop?.top || 0, b = 1 - (crop?.bottom || 0);
  return [[l, t], [r, t], [r, b], [l, b]].map(([u, v]) => {
    const p = map.toSeq(u, v);
    return { x: view.w / 2 + (p.x - view.size.width / 2) * view.k, y: view.h / 2 + (p.y - view.size.height / 2) * view.k };
  });
}
