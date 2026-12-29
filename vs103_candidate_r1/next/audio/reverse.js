// ③の 2: 逆再生。長い音は、後ろから少しずつ読んで逆にする（全部を解読して持たない）。
// 速さも変えるときは、逆にしてから stretch.js に通す。
import { need } from '../../audio/stream.js';

/** 配列を逆にした、新しい配列。 @param {readonly Float32Array[]} input */
export const reverse = input => input.map(c => c.slice().reverse());

/**
 * 逆にした音の [start, start + count) に当たる、元の音の範囲。
 * @param {number} totalSamples @param {number} start @param {number} count @returns {{start: number, count: number}}
 */
export function reversedRange(totalSamples, start, count) {
  need(Number.isSafeInteger(totalSamples) && totalSamples >= 0 && Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(count) && count >= 0, 'reversedRange は 0 以上の整数');
  const a = Math.min(start, totalSamples), b = Math.min(start + count, totalSamples);
  return { start: totalSamples - b, count: b - a };
}

/**
 * 逆にした音を、前から順に取り出す。
 * @param {{totalSamples: number, read: (start: number, count: number) => Float32Array[]|Promise<Float32Array[]>, blockSamples?: number, from?: number}} o
 *   read: 元の音の [start, start + count) を返す（ちょうど count サンプル） / from: 逆にした音の、どこから始めるか
 */
export async function* reversedBlocks(o) {
  const size = o.blockSamples ?? 48000;
  need(Number.isSafeInteger(size) && size > 0, 'blockSamples は正の整数');
  for (let at = o.from ?? 0; at < o.totalSamples; at += size) {
    const r = reversedRange(o.totalSamples, at, size), block = await o.read(r.start, r.count);
    need(block.every(c => c.length === r.count), 'read は、頼まれた長さちょうどを返す');
    yield reverse(block);
  }
}
