// 複数選択の計算（VS-81）。純粋な関数（DOM に触らない）。時刻は整数マイクロ秒、区間は半開区間 [start,end)。
import { SNAP_PX } from './track-rows.js';

/** @typedef {{top: number, bottom: number, items: {id: string, startUs: number, endUs: number}[]}} Row top・bottom は画面の y */

/** 押した所の物（重なっていれば後ろの方＝手前）。 @param {readonly Row[]} rows @param {number} us @param {number} y */
export function hitAt(rows, us, y) {
  const row = rows.find(r => y >= r.top && y < r.bottom);
  const hit = row && row.items.filter(i => i.startUs <= us && us < i.endUs).pop();
  return hit ? hit.id : null;
}
/** なぞった四角に少しでも入る物。 @param {readonly Row[]} rows @param {{us0: number, us1: number, y0: number, y1: number}} box */
export function boxHits(rows, box) {
  const [a, b] = [Math.min(box.us0, box.us1), Math.max(box.us0, box.us1)], [top, bottom] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
  return rows.filter(r => r.top < bottom && r.bottom > top).flatMap(r => r.items.filter(i => i.startUs < b && i.endUs > a).map(i => i.id));
}
/** 選びに足す・外す。 @param {readonly string[]} ids @param {string} id */
export const toggled = (ids, id) => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
/**
 * まとめて動かすときの吸い付き。動かしている端（edges）のどれかが、targets の SNAP_PX 以内なら、ぴったり合う移動量（us）。無ければ raw のまま。
 * @param {readonly number[]} edges @param {readonly number[]} targets @param {number} rawUs @param {number} usPerPx
 */
export function snapDelta(edges, targets, rawUs, usPerPx) {
  let best = rawUs, away = SNAP_PX * usPerPx, snapped = false;
  for (const e of edges) for (const t of targets) {
    const d = Math.abs(t - e - rawUs);
    if (d <= away) { away = d; best = t - e; snapped = true; }
  }
  return { deltaUs: best, snapped };
}
