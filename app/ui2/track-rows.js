// 段の並びと、吸い付きの計算（VS-75・VS-88）。純粋な関数（DOM に触らない）。
import { laneMap } from '../project/lanes.js';

/** 画面で、この距離以内なら吸い付く。見本の値は 12px。利用者の「もっと強く」で 20px にした（値は実験的な初期値）。 */
export const SNAP_PX = 20;
/**
 * 動かしている端（edges。コマの位置）を delta コマ動かした所が、targets のどれかの SNAP_PX 以内なら、そこに合うコマ数。無ければ null。いちばん近いものを選ぶ。
 * @param {readonly number[]} edges @param {readonly number[]} targets @param {number} delta 指の移動（コマ。小数） @param {number} pxPerFrame
 */
export function pickSnap(edges, targets, delta, pxPerFrame) {
  let best = null, away = Infinity;
  for (const x of edges) for (const n of targets) {
    const d = Math.abs(n - x - delta) * pxPerFrame;
    if (d <= SNAP_PX && d < away) { away = d; best = Math.round(n - x); }
  }
  return best;
}

/**
 * 画面の上から下の順の段: T+n … T+1、メイン、T-1 … T-m。1 つの段に、文字・声・BGM・重ねる物のトラックがいくつでも入る。
 * 元の動画の音の段は、メインに含めて出さない。
 * @param {any} seq @returns {{kind: 'lane'|'main', lane: number, tracks: any[], name: string}[]}
 */
export function rowsOf(seq) {
  const main = seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId) || seq.videoTracks[0];
  if (!main) return [];
  /** @type {Map<number, any[]>} */
  const lanes = new Map();
  for (const [track, lane] of laneMap(seq)) { if (!lanes.has(lane)) lanes.set(lane, []); /** @type {any[]} */ (lanes.get(lane)).push(track); }
  const rows = [...lanes].sort((a, b) => b[0] - a[0]).map(([lane, tracks]) => ({ kind: /** @type {'lane'} */ ('lane'), lane, tracks, name: 'T' + (lane > 0 ? '+' : '') + lane }));
  return [...rows.filter(r => r.lane > 0), { kind: 'main', lane: 0, tracks: [main], name: 'メイン' }, ...rows.filter(r => r.lane < 0)];
}
