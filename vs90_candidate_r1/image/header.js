// 写真のファイル（JPEG・PNG）の先頭を読む。純粋な関数（DOM に触らない）。
// - 拡張子・MIME では決めない。中身の形だけで決める。
// - 大きさは、展開する前にここ（ヘッダー）で断る。
// - 向き（EXIF 1〜8）は読み取って返し、解読に渡す写しからは消す（ブラウザーと二重に回さない。元のファイルは書き換えない）。
// - 撮影日時・位置などは読まない・返さない。

/** 画素の数（縦×横）の上限。iPhone の 48MP（8064×6048）が入る。実験的な初期値。 */
export const MAX_IMAGE_PIXELS = 50_000_000;
/** 1 辺の上限。実験的な初期値。 */
export const MAX_IMAGE_SIDE = 16384;
/** ファイルの大きさの上限。実験的な初期値。 */
export const MAX_IMAGE_BYTES = 100 * 1024 * 1024;

/** EXIF の 1〜8 に当たる sourceOrientation（Project Model v1 の名前）。 */
export const ORIENTATION_NAMES = Object.freeze(['normal', 'mirror-horizontal', 'rotate-180', 'mirror-vertical', 'transpose', 'rotate-90', 'transverse', 'rotate-270']);

export class ImageError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.name = 'ImageError'; this.code = code; }
}
const fail = (/** @type {string} */ code, /** @type {string} */ message) => new ImageError(code, message);
const broken = () => fail('IMAGE_BROKEN', '写真のファイルが壊れている');

/** @typedef {{type: 'jpeg'|'png', width: number, height: number, orientation: number, hasAlpha: boolean, patches: [number, number][], cuts: [number, number][]}} ImageHeader
 *  width・height: 回す前の画素。orientation: 1〜8。patches・cuts: 解読に渡す写しで、書き替える所（位置, 値）と抜く所 [始め, 終わり) */

const ascii = (/** @type {Uint8Array} */ b, /** @type {number} */ at, /** @type {number} */ n) => String.fromCharCode(...b.subarray(at, at + n));

/**
 * TIFF の形（EXIF の中身）から向きを読む。読めなければ 1（回さない）。
 * @param {Uint8Array} b @param {number} at TIFF の始まり @param {number} end @param {[number, number][]} patches 向きを 1 にする書き替えを足す
 */
function exifOrientation(b, at, end, patches) {
  if (end - at < 8) return 1;
  const little = ascii(b, at, 2) === 'II';
  if (!little && ascii(b, at, 2) !== 'MM') return 1;
  const u16 = (/** @type {number} */ p) => (little ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1]);
  const u32 = (/** @type {number} */ p) => (little ? u16(p) + u16(p + 2) * 65536 : u16(p) * 65536 + u16(p + 2));
  if (u16(at + 2) !== 42) return 1;
  const ifd = at + u32(at + 4);
  if (ifd < at + 8 || ifd + 2 > end) return 1;
  let found = 1;
  for (let i = 0, n = u16(ifd); i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) break;
    if (u16(e) !== 0x0112) continue;
    const type = u16(e + 2), v = type === 3 ? u16(e + 8) : type === 4 ? u32(e + 8) : 0;
    if (v >= 1 && v <= 8) found = v;
    // 同じ印が 2 つあっても、解読する側がどれを読んでも回らないように、全部 1 にする
    if (type === 3) patches.push([e + 8, little ? 1 : 0], [e + 9, little ? 0 : 1]);
    else if (type === 4) for (let k = 0; k < 4; k++) patches.push([e + 8 + k, k === (little ? 0 : 3) ? 1 : 0]);
  }
  return found;
}

/** @param {Uint8Array} b @returns {ImageHeader} */
function jpeg(b) {
  /** @type {[number, number][]} */ const patches = [];
  let at = 2, width = 0, height = 0, orientation = 0, scanned = false;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) throw broken();
    const m = b[at + 1];
    if (m === 0xff) { at++; continue; } // 詰め物
    if (m === 0xd9) break;
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { at += 2; continue; }
    const len = (b[at + 2] << 8) | b[at + 3], next = at + 2 + len;
    if (len < 2 || next > b.length) throw broken();
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8) throw broken();
      height = (b[at + 5] << 8) | b[at + 6]; width = (b[at + 7] << 8) | b[at + 8];
    } else if (m === 0xe1 && len >= 8 && ascii(b, at + 4, 6) === 'Exif\0\0') {
      const o = exifOrientation(b, at + 10, next, patches);
      if (!orientation) orientation = o; // ブラウザーと同じく、最初のものを使う
    }
    if (m === 0xda) { scanned = true; at = next; break; }
    at = next;
  }
  if (!width || !height || !scanned) throw broken();
  // 途中で切れたファイルは、ブラウザーが下の欠けた絵を黙って出すので、終わりの印があるかを見る（後ろに別のデータが付く写真もある）
  let ended = false;
  for (let i = b.length - 2; i >= at; i--) if (b[i] === 0xff && b[i + 1] === 0xd9) { ended = true; break; }
  if (!ended) throw broken();
  return { type: 'jpeg', width, height, orientation: orientation || 1, hasAlpha: false, patches, cuts: [] };
}

/** @param {Uint8Array} b @returns {ImageHeader} */
function png(b) {
  /** @type {[number, number][]} */ const patches = [], cuts = [];
  const u32 = (/** @type {number} */ p) => b[p] * 16777216 + ((b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]);
  let at = 8, width = 0, height = 0, hasAlpha = false, data = false, ended = false, orientation = 1;
  while (at + 12 <= b.length) {
    const len = u32(at), type = ascii(b, at + 4, 4), next = at + 12 + len;
    if (next > b.length) throw broken();
    if (at === 8) {
      if (type !== 'IHDR' || len !== 13) throw broken();
      width = u32(at + 8); height = u32(at + 12); hasAlpha = b[at + 17] === 4 || b[at + 17] === 6;
    }
    if (type === 'acTL') throw fail('IMAGE_ANIMATED', '動く画像（APNG）');
    if (type === 'cICP' && len >= 2 && (b[at + 9] === 16 || b[at + 9] === 18)) throw fail('IMAGE_HDR', 'HDR の画像');
    if (type === 'tRNS') hasAlpha = true;
    if (type === 'eXIf') { orientation = exifOrientation(b, at + 8, at + 8 + len, []); cuts.push([at, next]); }
    if (type === 'IDAT') data = true;
    if (type === 'IEND') { ended = true; break; }
    at = next;
  }
  if (!width || !height || !data || !ended) throw broken();
  return { type: 'png', width, height, orientation, hasAlpha, patches, cuts };
}

/** 中身が何かを調べて、使えない形なら理由つきで断る。 @param {Uint8Array} b ファイル全体 @returns {ImageHeader} */
export function readImageHeader(b) {
  if (b.length > MAX_IMAGE_BYTES) throw fail('IMAGE_TOO_LARGE', 'ファイルが大きすぎる');
  /** @type {ImageHeader} */ let h;
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) h = jpeg(b);
  else if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 7) === 'PNG\r\n\x1a\n') h = png(b);
  else {
    if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
      const size = Math.min(b.length, Math.max(16, (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]), 256);
      const brands = [ascii(b, 8, 4)];
      for (let at = 16; at + 4 <= size; at += 4) brands.push(ascii(b, at, 4));
      // AVIF も mif1 を持つので、先に外す
      if (!brands.some(x => /^avi[fs]$/.test(x)) && brands.some(x => /^(heic|heix|heim|heis|hevc|hevx|hevm|hevs|mif1|msf1)$/.test(x))) throw fail('IMAGE_HEIC', 'HEIC・HEIF の写真');
    }
    throw fail('IMAGE_FORMAT_UNSUPPORTED', 'JPEG でも PNG でもない');
  }
  if (h.width > MAX_IMAGE_SIDE || h.height > MAX_IMAGE_SIDE || h.width * h.height > MAX_IMAGE_PIXELS) throw fail('IMAGE_TOO_LARGE', '画素の数が多すぎる');
  return h;
}

/** 解読に渡す写し（向きの印を消したもの）。書き替える所が無ければ、そのまま返す。 @param {Uint8Array} b @param {ImageHeader} h @returns {Uint8Array} */
export function withoutOrientation(b, h) {
  if (!h.patches.length && !h.cuts.length) return b;
  const copy = b.slice();
  for (const [at, v] of h.patches) copy[at] = v;
  if (!h.cuts.length) return copy;
  const keep = copy.length - h.cuts.reduce((n, [from, to]) => n + to - from, 0), out = new Uint8Array(keep);
  let src = 0, dst = 0;
  for (const [from, to] of [...h.cuts, [copy.length, copy.length]]) { out.set(copy.subarray(src, from), dst); dst += from - src; src = to; }
  return out;
}
