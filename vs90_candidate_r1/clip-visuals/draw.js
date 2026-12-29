// 渡された canvas の描画先（2D）に、絵の並びと波形を描く。DOM には触らない。座標は呼ぶ側の単位（ふつうは CSS px）。
import { slicePeaks, waveGain, waveSwing } from './wave-peaks.js';

/**
 * 絵の並び。クリップの外にはみ出す分は切る。
 * @param {any} g @param {readonly {x: number, picture: any|null}[]} tiles @param {{x: number, width: number, top: number, height: number, tileWidth: number}} box
 */
export function drawTiles(g, tiles, box) {
  if (!tiles.length) return;
  g.save();
  // canvas の座標は 32 ビットの実数なので、長いクリップの本当の端（何百万 px も外）をそのまま渡すと、見えている端までずれる。絵のある範囲に縮めて渡す
  const left = Math.max(box.x, tiles[0].x), right = Math.min(box.x + box.width, tiles[tiles.length - 1].x + box.tileWidth);
  g.beginPath(); g.rect(left, box.top, right - left, box.height); g.clip();
  for (const t of tiles) if (t.picture) g.drawImage(t.picture.image, t.x, box.top, box.tileWidth, box.height);
  g.restore();
}

/**
 * 波形。まだ計算していない所は描かない。1 列の幅は 1 ÷ scale（画面の 1 画素）。
 * @param {any} g @param {ReturnType<typeof import('./wave-peaks.js').createPeaks>} peaks
 * @param {{sourceInUs: number, sourceOutUs: number, x: number, width: number, viewWidth: number, top: number, height: number, color: string, scale: number, fit?: boolean}} o fit: 小さな音も見えるように伸ばす（waveGain・waveSwing）。無ければ、音の限度を欄いっぱいとしてそのまま描く
 */
export function drawWave(g, peaks, o) {
  const columns = Math.max(1, Math.round(o.width * o.scale)), w = o.width / columns;
  const from = Math.max(0, Math.floor(-o.x / w)), to = Math.min(columns, Math.ceil((o.viewWidth - o.x) / w));
  if (to <= from) return;
  const s = slicePeaks(peaks, { startUs: o.sourceInUs, endUs: o.sourceOutUs, columns, from, to }), mid = o.top + o.height / 2, half = o.height / 2, thin = 1 / o.scale, gain = o.fit ? waveGain(peaks) : 1;
  const y = (/** @type {number} */ v) => (o.fit ? waveSwing(v, gain) : v / 32767) * half;
  g.fillStyle = o.color;
  for (let i = 0; i < s.ready; i++) {
    const up = y(s.max[i]), h = Math.max(thin, up - y(s.min[i])), y0 = mid - up;
    g.fillRect(o.x + (from + i) * w, y0, w, h);
  }
}
