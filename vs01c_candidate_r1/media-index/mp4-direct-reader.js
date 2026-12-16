// mvhd・mdhd・elst を元のバイト列から BigInt で直接読む（MP4Box.js の Number の値と照合するため）。
// ftyp・moof/mvex の有無・tkhd の track_id・hdlr の種類は、形式の判定とトラックの対応づけのためだけに読む。
// 値の安全な整数チェックはここではせず、呼び出し側（build-video-index.js）が行う。

import { MediaIndexError } from './errors.js';

/**
 * @typedef {{timescale: bigint, duration: bigint, version: number}} DirectTimeHeader
 * @typedef {{segmentDuration: bigint, mediaTime: bigint, mediaRateInteger: number, mediaRateFraction: number}} DirectElstEntry
 * @typedef {{version: number, entries: DirectElstEntry[]}} DirectElst
 * @typedef {{position: number, trackId: number|null, handler: string|null, mdhd: DirectTimeHeader|null, elst: DirectElst|null, elstCount: number,
 *   matrix: number[]|null, widthFixed: number|null, heightFixed: number|null}} DirectTrack
 *   matrix は tkhd の変換行列（ファイルの並び a, b, u, c, d, v, x, y, w の符号つき32ビット整数。a〜d・x・y は16.16、u・v・w は2.30 の固定小数点）。
 *   widthFixed・heightFixed は tkhd の幅・高さ（16.16 の固定小数点のまま）。
 * @typedef {{ftyp: {majorBrand: string, compatibleBrands: string[]}|null, hasMoov: boolean, moovCount: number,
 *   hasMoof: boolean, hasMvex: boolean, mvhd: DirectTimeHeader|null, mvhdMatrix: number[]|null, tracks: DirectTrack[]}} DirectResult
 */

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'edts']);

/** @param {DataView} dv @param {number} o */
function fourcc(dv, o) {
  return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
}

/**
 * [start, end) の中のボックスを並べる。サイズが壊れていれば MALFORMED_MP4。
 * @param {DataView} dv @param {number} start @param {number} end @param {string} path
 */
function readBoxes(dv, start, end, path) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = BigInt(dv.getUint32(o));
    const type = fourcc(dv, o + 4);
    let hdr = 8;
    if (size === 1n) {
      if (o + 16 > end) throw new MediaIndexError('MALFORMED_MP4', path + '/' + type + ' の64ビットのサイズが途中で切れている', { where: path + '/' + type });
      size = dv.getBigUint64(o + 8);
      hdr = 16;
    } else if (size === 0n) {
      size = BigInt(end - o);
    }
    if (size < BigInt(hdr) || BigInt(o) + size > BigInt(end)) {
      throw new MediaIndexError('MALFORMED_MP4', path + '/' + type + ' のボックスサイズが範囲外（' + size.toString() + '）', { where: path + '/' + type, value: size.toString() });
    }
    const n = Number(size);
    out.push({ type, offset: o, bodyStart: o + hdr, end: o + n });
    o += n;
  }
  return out;
}

/** @param {DataView} dv @param {{bodyStart: number, end: number}} b @param {string} where @param {number} need */
function requireBytes(dv, b, where, need) {
  if (b.bodyStart + need > b.end) throw new MediaIndexError('MALFORMED_MP4', where + ' が短すぎる', { where });
}

/**
 * mvhd / mdhd（どちらも version 0/1 で timescale・duration の位置が同じ形）。
 * @param {DataView} dv @param {{bodyStart: number, end: number}} b @param {string} where @returns {DirectTimeHeader}
 */
function readTimeHeader(dv, b, where) {
  requireBytes(dv, b, where, 4);
  const version = dv.getUint8(b.bodyStart);
  const p = b.bodyStart + 4;
  if (version === 1) {
    requireBytes(dv, b, where, 4 + 28);
    return { version, timescale: BigInt(dv.getUint32(p + 16)), duration: dv.getBigUint64(p + 20) };
  }
  if (version === 0) {
    requireBytes(dv, b, where, 4 + 16);
    return { version, timescale: BigInt(dv.getUint32(p + 8)), duration: BigInt(dv.getUint32(p + 12)) };
  }
  throw new MediaIndexError('MALFORMED_MP4', where + ' の version が 0/1 でない（' + version + '）', { where });
}

/**
 * 変換行列（9個の符号つき32ビット整数）を読む。
 * @param {DataView} dv @param {number} o @returns {number[]}
 */
function readMatrix(dv, o) {
  const m = [];
  for (let i = 0; i < 9; i++) m.push(dv.getInt32(o + i * 4));
  return m;
}

/** @param {DataView} dv @param {{bodyStart: number, end: number}} b @param {string} where @returns {DirectElst} */
function readElst(dv, b, where) {
  requireBytes(dv, b, where, 8);
  const version = dv.getUint8(b.bodyStart);
  if (version !== 0 && version !== 1) throw new MediaIndexError('MALFORMED_MP4', where + ' の version が 0/1 でない（' + version + '）', { where });
  const count = dv.getUint32(b.bodyStart + 4);
  const entrySize = version === 1 ? 20 : 12;
  let p = b.bodyStart + 8;
  if (p + count * entrySize > b.end) throw new MediaIndexError('MALFORMED_MP4', where + ' の項目数がボックスに収まらない', { where });
  /** @type {DirectElstEntry[]} */
  const entries = [];
  for (let i = 0; i < count; i++) {
    let segmentDuration, mediaTime;
    if (version === 1) { segmentDuration = dv.getBigUint64(p); mediaTime = dv.getBigInt64(p + 8); p += 16; }
    else { segmentDuration = BigInt(dv.getUint32(p)); mediaTime = BigInt(dv.getInt32(p + 4)); p += 8; }
    const mediaRateInteger = dv.getInt16(p), mediaRateFraction = dv.getInt16(p + 2);
    p += 4;
    entries.push({ segmentDuration, mediaTime, mediaRateInteger, mediaRateFraction });
  }
  return { version, entries };
}

/** @param {DataView} dv @param {{bodyStart: number, end: number}} t @param {number} position @returns {DirectTrack} */
function readTrak(dv, t, position) {
  /** @type {DirectTrack} */
  const tr = { position, trackId: null, handler: null, mdhd: null, elst: null, elstCount: 0, matrix: null, widthFixed: null, heightFixed: null };
  /** @param {{bodyStart: number, end: number}} box @param {string} path */
  const walk = (box, path) => {
    for (const c of readBoxes(dv, box.bodyStart, box.end, path)) {
      const cp = path + '/' + c.type;
      if (c.type === 'tkhd') {
        requireBytes(dv, c, cp, 4);
        const v = dv.getUint8(c.bodyStart);
        requireBytes(dv, c, cp, 4 + (v === 1 ? 16 : 8) + 4);
        tr.trackId = dv.getUint32(c.bodyStart + 4 + (v === 1 ? 16 : 8));
        // 向きを求めるための行列と幅・高さ（v0: 本体の 4+36 から行列、4+72 から幅・高さ。v1: 4+48 と 4+84）
        const mo = c.bodyStart + 4 + (v === 1 ? 48 : 36);
        if (mo + 36 + 8 <= c.end) {
          tr.matrix = readMatrix(dv, mo);
          tr.widthFixed = dv.getUint32(mo + 36);
          tr.heightFixed = dv.getUint32(mo + 40);
        }
      } else if (c.type === 'mdhd') {
        tr.mdhd = readTimeHeader(dv, c, cp);
      } else if (c.type === 'hdlr') {
        requireBytes(dv, c, cp, 12);
        tr.handler = fourcc(dv, c.bodyStart + 8);
      } else if (c.type === 'elst') {
        tr.elstCount++;
        tr.elst = readElst(dv, c, cp);
      } else if (CONTAINERS.has(c.type)) {
        walk(c, cp);
      }
    }
  };
  walk(t, '/moov/trak[' + position + ']');
  return tr;
}

/**
 * 元のバイト列を直接読む。
 * @param {ArrayBuffer} buffer
 * @returns {DirectResult}
 */
export function readMp4Direct(buffer) {
  const dv = new DataView(buffer);
  /** @type {DirectResult} */
  const res = { ftyp: null, hasMoov: false, moovCount: 0, hasMoof: false, hasMvex: false, mvhd: null, mvhdMatrix: null, tracks: [] };
  for (const b of readBoxes(dv, 0, dv.byteLength, '')) {
    if (b.type === 'ftyp' && !res.ftyp) {
      if (b.end - b.bodyStart < 8) throw new MediaIndexError('MALFORMED_MP4', 'ftyp が短すぎる', { where: '/ftyp' });
      const compatibleBrands = [];
      for (let p = b.bodyStart + 8; p + 4 <= b.end; p += 4) compatibleBrands.push(fourcc(dv, p));
      res.ftyp = { majorBrand: fourcc(dv, b.bodyStart), compatibleBrands };
    } else if (b.type === 'moof') {
      res.hasMoof = true;
    } else if (b.type === 'moov') {
      res.moovCount++;
      if (res.hasMoov) continue;
      res.hasMoov = true;
      let position = 0;
      for (const c of readBoxes(dv, b.bodyStart, b.end, '/moov')) {
        if (c.type === 'mvhd') {
          res.mvhd = readTimeHeader(dv, c, '/moov/mvhd');
          // 行列は v0: 本体の 4+32、v1: 4+44 から
          const mo = c.bodyStart + 4 + (res.mvhd.version === 1 ? 44 : 32);
          if (mo + 36 <= c.end) res.mvhdMatrix = readMatrix(dv, mo);
        }
        else if (c.type === 'mvex') res.hasMvex = true;
        else if (c.type === 'trak') res.tracks.push(readTrak(dv, c, position++));
      }
    }
  }
  return res;
}
