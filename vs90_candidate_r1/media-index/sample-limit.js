// MP4Box.js に渡す前の守り（点検 3 回目の低-10）。コマ数が多すぎる・ありえない映像は断り、映像のコマの表のほかは MP4Box.js に見せない。DOM を使わない。
// MP4Box.js は、stsz・stz2・trun の件数ぶんの配列や繰り返しを、どの箱の中にあっても作る。件数だけを書き換えた小さいファイルで、ページが落ちる。
// 時刻表に使うのは映像のトラックの表だけなので、渡す写しの上で、ほかの stsz・stz2・trun の名前を free に変える（どこに隠れていても読まれない）。
// 音のトラックの表は読ませないので、非圧縮の音（PCM。1 秒で数万と数える）が長くても断らない。
// 数値は「実験的な初期値」で、ユーザー承認済みの値ではない。

import { MediaIndexError } from './errors.js';

/** 映像のコマ数の上限（60 コマ/秒で約 9 時間）。 */
export const MAX_SAMPLES = 2000000;

/** moov から映像のコマの表までの道にある箱。 */
const PATH = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);
/** 件数の後ろに決まった大きさの項目が並ぶ表の、1 項目のバイト数。 */
const ENTRY_BYTES = /** @type {Record<string, number>} */ ({ stts: 8, ctts: 8, stsc: 12, stco: 4, co64: 8, stss: 4 });
/** 中に箱を持たず、数が並ぶ箱。映像のトラックのものは、中にたまたま同じ 4 文字があっても書き換えない。 */
const LEAVES = new Set([...Object.keys(ENTRY_BYTES), 'mvhd', 'tkhd', 'mdhd', 'hdlr', 'elst']);
const HIDE = ['stsz', 'stz2', 'trun'];

/** @param {string} why @param {Record<string, unknown>} [details] */
const refuse = (why, details) => new MediaIndexError('MALFORMED_MP4', why, details);

/** @typedef {{video: boolean, keep: [number, number][], counts: number[], error: MediaIndexError|null}} Trak */

/**
 * 断るときは MALFORMED_MP4 を投げる。返すのは、MP4Box.js に渡すバイト列（変える所が無ければ、渡されたものそのまま）。
 * @param {ArrayBuffer} buffer ファイル全体、または ftyp と moov だけ @param {number} fileSize 元のファイルの大きさ（映像の 1 コマは 1 バイト以上ある）
 * @returns {ArrayBuffer}
 */
export function guardForMp4Box(buffer, fileSize) {
  const dv = new DataView(buffer), bytes = new Uint8Array(buffer);
  const type = (/** @type {number} */ o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  /** 書き換えない範囲（映像のトラックの表と数の箱）。 @type {[number, number][]} */
  const keep = [];
  let total = 0;
  /** 件数が箱に収まるか。 @param {string} t @param {number} p @param {number} end @param {number} at 件数の位置 @param {number} bits 1 項目のビット数 */
  const fits = (t, p, end, at, bits) => (at + 4 > end || Math.ceil(dv.getUint32(at) * bits / 8) <= end - at - 4 ? null : refuse(t + ' の件数が箱に収まらない', { reason: 'impossible-entry-count', box: t }));

  /** @param {number} start @param {number} end @param {string} parent @param {Trak|null} trak @param {number} depth */
  const walk = (start, end, parent, trak, depth) => {
    for (let o = start; o + 8 <= end;) {
      let size = dv.getUint32(o), hdr = 8;
      const t = type(o + 4);
      if (size === 1 && o + 16 <= end) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; } else if (size === 0) size = end - o;
      if (size < hdr || o + size > end) { if (parent) throw refuse('/' + t + ' のボックスサイズが範囲外', { where: t }); return; }
      const p = o + hdr, e = o + size;
      if (t === 'trak' && parent === 'moov') {
        /** @type {Trak} */ const own = { video: false, keep: [], counts: [], error: null };
        walk(p, e, t, own, depth + 1);
        if (own.video) { // 映像でないトラックの表は、読ませないので調べない
          if (own.error) throw own.error;
          keep.push(...own.keep);
          for (const n of own.counts) {
            if (n > fileSize) throw refuse('コマの数（' + n + '）がファイルの大きさ（' + fileSize + ' バイト）より多い', { reason: 'impossible-sample-count', count: n });
            total += n;
          }
          if (total > MAX_SAMPLES) throw refuse('コマの数が多すぎる（上限 ' + MAX_SAMPLES + '）', { reason: 'too-many-samples', count: total });
        }
      } else if (PATH.has(t) && depth < 8) walk(p, e, t, trak, depth + 1);
      else if (trak) {
        if (t === 'hdlr' && parent === 'mdia' && p + 12 <= e && type(p + 8) === 'vide') trak.video = true;
        if (LEAVES.has(t)) trak.keep.push([p, e]);
        if (parent === 'stbl' && (t === 'stsz' || t === 'stz2') && p + 12 <= e) {
          trak.keep.push([o + 4, e]);
          trak.counts.push(dv.getUint32(p + 8));
          const bits = t === 'stz2' ? dv.getUint8(p + 7) : dv.getUint32(p + 4) === 0 ? 32 : 0;
          trak.error ??= fits(t, p, e, p + 8, bits);
        } else if (parent === 'stbl' && Object.hasOwn(ENTRY_BYTES, t)) trak.error ??= fits(t, p, e, p + 4, ENTRY_BYTES[t] * 8);
      }
      o += size;
    }
  };
  walk(0, buffer.byteLength, '', null, 0);

  keep.sort((a, b) => a[0] - b[0]);
  /** @type {number[]} */ const hide = [];
  for (const name of HIDE) {
    const c = [...name].map(x => x.charCodeAt(0));
    for (let at = bytes.indexOf(c[0]); at >= 0 && at + 4 <= bytes.length; at = bytes.indexOf(c[0], at + 1)) {
      if (bytes[at + 1] === c[1] && bytes[at + 2] === c[2] && bytes[at + 3] === c[3] && !keep.some(([a, b]) => at >= a && at < b)) hide.push(at);
    }
  }
  if (!hide.length) return buffer;
  const copy = buffer.slice(0), out = new Uint8Array(copy);
  for (const at of hide) out.set([0x66, 0x72, 0x65, 0x65], at); // free
  return copy;
}
