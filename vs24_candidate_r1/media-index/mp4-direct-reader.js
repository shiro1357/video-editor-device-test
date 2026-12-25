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

/**
 * 映像（1 本目）のサンプル記述を直接読む（D-075）。MOV と HEVC でだけ使う: MP4Box.js は、MOV の nclc の値を読まないため。
 * 映像が無い・途中で壊れているときは、読めた所まで（検査は呼ぶ側）。
 * @param {ArrayBuffer} buffer moov を含むバイト列 @returns {import('./hevc-format.js').VideoFormat}
 */
export function readVideoFormat(buffer) {
  const dv = new DataView(buffer);
  /** @type {import('./hevc-format.js').VideoFormat} */
  const out = { entryTypes: [], hvcC: null, colr: [], dolbyVision: false, squarePixels: true };
  /** @param {{bodyStart: number, end: number}|undefined} b @param {string} type */
  const kids = (b, type) => (b ? readBoxes(dv, b.bodyStart, b.end, '/moov').filter(c => c.type === type) : []);
  const moov = readBoxes(dv, 0, dv.byteLength, '').find(b => b.type === 'moov');
  const mdia = kids(moov, 'trak').map(t => kids(t, 'mdia')[0]).find(m => kids(m, 'hdlr').some(h => h.end - h.bodyStart >= 12 && fourcc(dv, h.bodyStart + 8) === 'vide'));
  const stsd = kids(kids(kids(mdia, 'minf')[0], 'stbl')[0], 'stsd')[0];
  if (!stsd || stsd.end - stsd.bodyStart < 8) return out;
  const entries = readBoxes(dv, stsd.bodyStart + 8, stsd.end, '/stsd');
  out.entryTypes = entries.map(e => e.type);
  if (!entries.length) return out;
  const first = entries[0];
  if (/^dv/.test(first.type)) out.dolbyVision = true;
  // 映像のサンプル記述は 78 バイトの決まった項目のあとに箱が並ぶ。MOV では終わりの印（0 が 4 バイト）が付くことがある
  for (let o = first.bodyStart + 78; o + 8 <= first.end;) {
    const size = dv.getUint32(o), type = fourcc(dv, o + 4), p = o + 8;
    if (size < 8 || o + size > first.end) break;
    if (type === 'hvcC' && !out.hvcC) out.hvcC = new Uint8Array(buffer.slice(p, o + size));
    else if (type === 'dvcC' || type === 'dvvC' || type === 'dvwC') out.dolbyVision = true;
    else if (type === 'pasp' && size >= 16) out.squarePixels = dv.getUint32(p) === dv.getUint32(p + 4);
    else if (type === 'colr' && size >= 12) {
      const colour_type = fourcc(dv, p);
      if ((colour_type === 'nclx' && size >= 19) || (colour_type === 'nclc' && size >= 18)) {
        out.colr.push({ colour_type, colour_primaries: dv.getUint16(p + 4), transfer_characteristics: dv.getUint16(p + 6), matrix_coefficients: dv.getUint16(p + 8), ...(colour_type === 'nclx' ? { full_range_flag: dv.getUint8(p + 10) >> 7 } : {}) });
      } else out.colr.push({ colour_type }); // ICC など、番号で書かれていない色
    }
    o += size;
  }
  return out;
}

/** これより大きい moov は読まない（build-video-index-from-file.js の MAX_MOOV_BYTES と同じ暫定の値。時刻表も作れない）。 */
const MAX_MOOV_BYTES = 256 * 1024 * 1024;

/**
 * ファイルから moov の箱だけを読む。先頭が ftyp でない・壊れている・大きすぎるときは null。
 * @param {{size: number, slice: (start: number, end: number) => {arrayBuffer: () => Promise<ArrayBuffer>}}} file @returns {Promise<ArrayBuffer|null>}
 */
async function readMoov(file) {
  for (let o = 0; o + 8 <= file.size;) {
    const dv = new DataView(await file.slice(o, Math.min(o + 16, file.size)).arrayBuffer());
    const type = fourcc(dv, 4), size32 = dv.getUint32(0);
    if (o === 0 && type !== 'ftyp') return null;
    if (size32 === 1 && dv.byteLength < 16) return null;
    const size = size32 === 1 ? Number(dv.getBigUint64(8)) : size32 === 0 ? file.size - o : size32;
    if (size < (size32 === 1 ? 16 : 8) || o + size > file.size) return null;
    if (type === 'moov') return size > MAX_MOOV_BYTES ? null : file.slice(o, o + size).arrayBuffer();
    o += size;
  }
  return null;
}
/**
 * readVideoFormat を、ファイルの moov だけを読んで行う。読めなければ null。
 * @param {Parameters<typeof readMoov>[0]} file
 */
export async function readVideoFormatFromFile(file) {
  const moov = await readMoov(file);
  if (!moov) return null;
  try { return readVideoFormat(moov); } catch (e) { if (e instanceof MediaIndexError) return null; throw e; }
}

/**
 * 映像の「見せる範囲」（編集リスト）を、ファイルの moov だけを読んで返す（D-074）。再生の部品が時刻 0 を決めるのに使う。
 * 対応する形は build-video-index.js と同じ（先頭の空き 0〜1 つ ＋ 等速の区間 1 つ、映像 1 本）。それ以外・MP4 でないものは null（呼ぶ側は最初のコマを 0 とする）。
 * @param {{size: number, slice: (start: number, end: number) => {arrayBuffer: () => Promise<ArrayBuffer>}}} file
 * @returns {Promise<{timescale: number, startTicks: number, endTicks: number}|null>}
 *   再生の部品（Mediabunny）の時刻で表した範囲。目盛りは映像の timescale。startTicks = 先頭の空きの長さ（Mediabunny と同じ丸め）、
 *   endTicks = 終わり（切り上げた整数。この目盛り以後に始まるコマは範囲の外）
 */
export async function readVideoEditRange(file) {
  const moov = await readMoov(file);
  if (!moov) return null;
  let direct;
  try { direct = readMp4Direct(moov); } catch (e) { if (e instanceof MediaIndexError) return null; throw e; }
  const videos = direct.tracks.filter(t => t.handler === 'vide'), t = videos[0];
  if (!direct.mvhd || videos.length !== 1 || !t.mdhd || !t.elst || t.elstCount !== 1) return null;
  const Tm = direct.mvhd.timescale, Tt = t.mdhd.timescale, lead = t.elst.entries[0]?.mediaTime === -1n ? t.elst.entries[0] : null;
  const rest = t.elst.entries.slice(lead ? 1 : 0), e = rest[0];
  if (Tm <= 0n || Tt <= 0n || rest.length !== 1 || e.mediaTime < 0n || e.segmentDuration === 0n || [e, lead].some(x => x && (x.mediaRateInteger !== 1 || x.mediaRateFraction !== 0))) return null;
  const startTicks = lead ? Math.round(Number(lead.segmentDuration) / Number(Tm) * Number(Tt)) : 0;
  return { timescale: Number(Tt), startTicks, endTicks: startTicks + Number((e.segmentDuration * Tt + Tm - 1n) / Tm) };
}
