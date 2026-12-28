// ZIP を読む（自前）。展開はブラウザー標準の DecompressionStream('deflate-raw')。
// - 中央ディレクトリを正とする。中身はどこにも書き出さない（名前は、対応表の鍵に使うだけ）。
// - 扱う形: 無圧縮（0）と deflate（8）。暗号化・ZIP64・分割は断る。
// - 展開は、書いてある大きさを超えた所で止め、大きさと CRC-32 を確かめる。
import { TachieError } from './errors.js';
import { MAX_NAME_BYTES, MAX_PART_BYTES, MAX_ZIP_BYTES, MAX_ZIP_ENTRIES } from './limits.js';

/** @typedef {{name: string, method: number, crc: number, compressedSize: number, size: number, offset: number, end: number}} ZipEntry end: 中身がここより後ろに出てはいけない位置（中央ディレクトリの始まり） */

const broken = (/** @type {string} */ why) => new TachieError('ZIP_BROKEN', 'ZIP が壊れている: ' + why);
const unsupported = (/** @type {string} */ why) => new TachieError('ZIP_UNSUPPORTED', '扱えない形の ZIP: ' + why);
const read = async (/** @type {Blob} */ file, /** @type {number} */ from, /** @type {number} */ to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
const view = (/** @type {Uint8Array} */ b) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/**
 * 名前の文字コード: UTF-8 の印が無くても UTF-8 として読めれば UTF-8（Mac の ZIP）。読めなければ Shift_JIS（日本語の Windows の ZIP）。
 * @param {Uint8Array} raw @param {boolean} utf8
 */
function decodeName(raw, utf8) {
  for (const enc of utf8 ? ['utf-8'] : ['utf-8', 'shift_jis']) {
    try { return new TextDecoder(enc, { fatal: true }).decode(raw).normalize('NFC').replace(/\\/g, '/'); } catch (_) { /* 次を試す */ }
  }
  throw unsupported('名前の文字コードが読めない');
}

/** @param {Blob} file @returns {Promise<ZipEntry[]>} フォルダーは除く */
export async function listZip(file) {
  if (file.size > MAX_ZIP_BYTES) throw new TachieError('ZIP_TOO_LARGE', 'ZIP が大きすぎる');
  const tailAt = Math.max(0, file.size - 22 - 0xffff), tail = await read(file, tailAt, file.size), t = view(tail);
  let at = tail.length - 22;
  while (at >= 0 && !(t.getUint32(at, true) === 0x06054b50 && at + 22 + t.getUint16(at + 20, true) === tail.length)) at--;
  if (at < 0) throw new TachieError('ZIP_NOT_ZIP', 'ZIP ではない');
  const disk = t.getUint16(at + 4, true), cdDisk = t.getUint16(at + 6, true), here = t.getUint16(at + 8, true), count = t.getUint16(at + 10, true);
  const cdSize = t.getUint32(at + 12, true), cdAt = t.getUint32(at + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdAt === 0xffffffff) throw unsupported('ZIP64');
  if (disk || cdDisk || here !== count) throw unsupported('分割された ZIP');
  if (count > MAX_ZIP_ENTRIES) throw new TachieError('ZIP_TOO_MANY', 'ZIP の中のファイルが多すぎる');
  if (cdAt + cdSize > tailAt + at) throw broken('中央ディレクトリの位置');
  if (cdSize > count * (46 + 3 * 0xffff)) throw broken('中央ディレクトリの大きさ');
  const cd = await read(file, cdAt, cdAt + cdSize), v = view(cd);
  /** @type {ZipEntry[]} */ const out = [];
  const seen = new Set();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.length || v.getUint32(p, true) !== 0x02014b50) throw broken('中央ディレクトリの項目');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const nameLen = v.getUint16(p + 28, true), next = p + 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (next > cd.length) throw broken('項目の長さ');
    if (nameLen > MAX_NAME_BYTES) throw unsupported('名前が長すぎる');
    if (flags & 1) throw new TachieError('ZIP_ENCRYPTED', 'パスワード付きの ZIP');
    const name = decodeName(cd.subarray(p + 46, p + 46 + nameLen), !!(flags & 0x800));
    const e = { name, method, crc: v.getUint32(p + 16, true), compressedSize: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), offset: v.getUint32(p + 42, true), end: cdAt };
    p = next;
    if (name.endsWith('/')) continue;
    if (e.compressedSize === 0xffffffff || e.size === 0xffffffff || e.offset === 0xffffffff) throw unsupported('ZIP64');
    if (name.startsWith('/') || name.split('/').includes('..')) throw unsupported('外を指す名前');
    if (seen.has(name)) throw unsupported('同じ名前が 2 つある');
    seen.add(name);
    out.push(e);
  }
  return out;
}

let table = /** @type {Uint32Array|null} */ (null);
/** @param {Uint8Array} b */
export function crc32(b) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {Uint8Array} data @param {number} size */
async function inflate(data, size) {
  if (typeof DecompressionStream === 'undefined') throw new TachieError('ZIP_NO_DECOMPRESSION', 'このブラウザーは ZIP を展開できない');
  const out = new Uint8Array(size);
  let n = 0;
  try {
    const reader = new Blob([/** @type {any} */ (data)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > size) { reader.cancel().catch(() => {}); throw broken('書いてある大きさより大きい'); }
      out.set(value, n); n += value.length;
    }
  } catch (e) { throw e instanceof TachieError ? e : broken('展開できない'); }
  if (n !== size) throw broken('書いてある大きさより小さい');
  return out;
}

/** 1 つの中身を取り出す。 @param {Blob} file @param {ZipEntry} e @returns {Promise<Uint8Array>} */
export async function readZipEntry(file, e) {
  if (e.size > MAX_PART_BYTES || e.compressedSize > MAX_PART_BYTES) throw new TachieError('ZIP_TOO_LARGE', 'ZIP の中のファイルが大きすぎる', { name: e.name });
  if (e.method !== 0 && e.method !== 8) throw unsupported('圧縮の方式 ' + e.method);
  const head = await read(file, e.offset, e.offset + 30);
  if (head.length < 30 || view(head).getUint32(0, true) !== 0x04034b50) throw broken('項目の位置');
  const from = e.offset + 30 + view(head).getUint16(26, true) + view(head).getUint16(28, true);
  if (from + e.compressedSize > e.end) throw broken('中身の位置');
  const data = await read(file, from, from + e.compressedSize);
  const out = e.method === 0 ? data : await inflate(data, e.size);
  if (out.length !== e.size || crc32(out) !== e.crc) throw broken('中身が合わない（CRC）');
  return out;
}
