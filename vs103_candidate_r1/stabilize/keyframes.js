// 手ぶれ補正のずれ → 場面の「位置」と「拡大」の点。純粋な関数。
/** 端が見えないように広げる倍率と、動かせる量（倍率で増えた分の半分まで）。実験的な初期値。 */
export const ZOOM = 1.1;
export const LIMIT = (ZOOM - 1) / 2 / ZOOM;
/** なめらかにする幅（秒）。 */
export const SMOOTH_SEC = 0.5;

const round = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;

/**
 * @param {{x: number, y: number}[]} shifts corrections の結果（素材の幅・高さに対する割合）
 * @param {{timesUs: number[], base: {positionX?: number, positionY?: number, scaleX?: number, scaleY?: number, rotationDeg?: number},
 *   size: {width: number, height: number}, flipX?: boolean, flipY?: boolean}} o timesUs: 場面の始まりからの時刻。size: 素材が画面に占める大きさ（編集の画面の画素。広げる前）
 */
export function stabilizeKeyframes(shifts, o) {
  const sx = o.base.scaleX ?? 1, sy = o.base.scaleY ?? 1, r = (o.base.rotationDeg ?? 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const position = shifts.map((d, i) => {
    const x = d.x * o.size.width * ZOOM * (o.flipX ? -1 : 1), y = d.y * o.size.height * ZOOM * (o.flipY ? -1 : 1);
    return { timeUs: o.timesUs[i], x: round((o.base.positionX ?? 0) + x * c - y * s), y: round((o.base.positionY ?? 0) + x * s + y * c) };
  });
  return { position, scale: [{ timeUs: 0, x: round(sx * ZOOM), y: round(sy * ZOOM) }] };
}
