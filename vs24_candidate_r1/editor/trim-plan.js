// 長さ調整の計算。純粋な関数。つまみを動かしたコマ数 → trimClipEdge へ渡す deltaUs。
// - 動く端は、編集データのコマの格子に乗せる（格子に乗っていない端を動かすと、最初の 1 コマで格子に乗る）。
// - 最短 1 コマ、元の動画の範囲、（隙間を残すとき）隣のクリップ・時刻 0 で止める。元の動画の端では、格子でなくても端ちょうどまで出せる。
import { frameToUs, usToFrame } from '../edit-core/index.js';
import { frameAtOrAfter } from './frames.js';

/** @typedef {import('./frames.js').ClipSpan} ClipSpan */

/**
 * @param {{clips: readonly ClipSpan[], clipId: string, edge: 'start'|'end', frames: number, gapPolicy: 'ripple'|'keep', frameRate: {num: number, den: number}, sourceEndUs: number}} o
 *   frames: つまみの移動（右が正）。sourceEndUs: 元の動画の使える終わり。
 * @returns {{deltaUs: number, limit: null|'source'|'min'|'neighbor', clip: ClipSpan}} clip は調整後の長さ・位置
 */
export function planTrim(o) {
  const { clips, clipId, edge, gapPolicy, frameRate: rate } = o;
  const c = clips.find(x => x.id === clipId);
  if (!c) throw new RangeError('クリップが無い: ' + clipId);
  if (!Number.isSafeInteger(o.frames)) throw new RangeError('frames は整数');
  const ts = c.timelineStartUs, te = c.timelineEndUs, len = te - ts;
  // 実際に時刻が動く端。詰めるときの「始まり」は開始位置が動かず、終わりが逆向きに動く
  const movesEnd = edge === 'end' || gapPolicy === 'ripple';
  const sign = edge === 'start' && gapPolicy === 'ripple' ? -1 : 1;
  const base = movesEnd ? te : ts;
  const n = o.frames * sign;
  /** 端を格子の上で n コマ動かした時刻 */
  let moved = base;
  if (n !== 0) {
    const k = (n > 0 ? usToFrame(base, rate) : frameAtOrAfter(base, rate)) + n;
    moved = k <= 0 ? 0 : frameToUs(k, rate);
  }
  let d = (moved - base) * sign; // つまみの向き（右が正）の移動量

  // 動ける範囲 [lo, hi]
  const oneFrame = Math.floor(1e6 * rate.den / rate.num);
  /** 最短 1 コマになる移動量（格子の上）。今がすでにそれより短ければ、これ以上は縮めない */
  let minLenDelta;
  if (movesEnd) { let k = usToFrame(ts, rate) + 1; while (frameToUs(k, rate) - ts < oneFrame) k++; minLenDelta = Math.max(0, te - frameToUs(k, rate)); }
  else { let k = usToFrame(te, rate); while (k > 0 && te - frameToUs(k, rate) < oneFrame) k--; minLenDelta = Math.max(0, frameToUs(k, rate) - ts); }
  if (minLenDelta >= len) minLenDelta = 0;
  let lo, hi, loWhy = 'source', hiWhy = 'source';
  if (edge === 'start') {
    lo = -c.sourceInUs; hi = minLenDelta; hiWhy = 'min';
    if (gapPolicy === 'keep') {
      const prevEnd = clips.reduce((m, x) => (x.id !== c.id && x.timelineEndUs <= ts ? Math.max(m, x.timelineEndUs) : m), 0);
      if (prevEnd - ts > lo) { lo = prevEnd - ts; loWhy = 'neighbor'; }
    }
  } else {
    lo = -minLenDelta; loWhy = 'min'; hi = Math.max(0, o.sourceEndUs - c.sourceOutUs);
    if (gapPolicy === 'keep') {
      const nextStart = clips.reduce((m, x) => (x.id !== c.id && x.timelineStartUs >= te ? Math.min(m, x.timelineStartUs) : m), Infinity);
      if (nextStart - te < hi) { hi = nextStart - te; hiWhy = 'neighbor'; }
    }
  }
  /** @type {any} */
  let limit = null;
  if (d <= lo && o.frames < 0) { if (d < lo || lo === 0) limit = loWhy; d = lo; }
  else if (d >= hi && o.frames > 0) { if (d > hi || hi === 0) limit = hiWhy; d = hi; }
  d = d === 0 ? 0 : d; // −0 を 0 に
  const clip = { ...c };
  if (edge === 'start') { clip.sourceInUs += d; if (gapPolicy === 'ripple') clip.timelineEndUs -= d; else clip.timelineStartUs += d; }
  else { clip.sourceOutUs += d; clip.timelineEndUs += d; }
  return { deltaUs: d, limit, clip };
}

/**
 * ドラッグ中の帯の見た目（編集データは変えない）。つまんだ端が指に付いてくるように描く。
 * 「詰める」で始まりを動かすときは、離すまでは左の端が動いて見え、離すと詰まる。終わりを動かすときは、後ろのクリップも一緒に動いて見える。
 * @param {readonly ClipSpan[]} clips @param {{clipId: string, edge: 'start'|'end', deltaUs: number, gapPolicy: 'ripple'|'keep'}} o
 * @returns {ClipSpan[]}
 */
export function previewTrim(clips, o) {
  const c = clips.find(x => x.id === o.clipId);
  if (!c) return clips.slice();
  return clips.map(x => {
    if (x.id === o.clipId) return o.edge === 'start' ? { ...x, timelineStartUs: x.timelineStartUs + o.deltaUs, sourceInUs: x.sourceInUs + o.deltaUs } : { ...x, timelineEndUs: x.timelineEndUs + o.deltaUs, sourceOutUs: x.sourceOutUs + o.deltaUs };
    if (o.edge === 'end' && o.gapPolicy === 'ripple' && x.timelineStartUs >= c.timelineEndUs) return { ...x, timelineStartUs: x.timelineStartUs + o.deltaUs, timelineEndUs: x.timelineEndUs + o.deltaUs };
    return x;
  });
}
