// 立ち絵の素材を読む。中身の先頭で、PSD（psd.js）かパーツ画像の ZIP かを分ける。
// ZIP は PNG だけを使い、ほかは理由を付けて飛ばす。
// 大きさは、解読する前に PNG の先頭で確かめる（写真と同じ読み取り）。
import { readImageHeader } from '../image/header.js';
import { TachieError } from './errors.js';
import { MAX_PARTS, MAX_PART_BYTES, MAX_PART_SIDE, MAX_TOTAL_BYTES } from './limits.js';
import { isPsd, readPsdPack } from './psd.js';
import { listZip, readZipEntry } from './zip.js';

/** @typedef {{name: string, width: number, height: number, bytes: Uint8Array, header: import('../image/header.js').ImageHeader}} Part */
/** @typedef {{parts: Map<string, Part>, skipped: {name: string, reason: 'NOT_PNG'|'SYSTEM_FILE'|'BROKEN'|'ANIMATED'|'HDR'|'TOO_LARGE'}[], canvas?: undefined}} ZipPack name は、全部に共通する一番上のフォルダーを除いた名前 */

/** @typedef {ZipPack|import('./psd.js').PsdPack} Pack canvas があれば PSD（位置が分かっていて、parts は下から順） */

const REASONS = /** @type {const} */ ({ IMAGE_ANIMATED: 'ANIMATED', IMAGE_HDR: 'HDR', IMAGE_TOO_LARGE: 'TOO_LARGE' });
const system = (/** @type {string} */ n) => n.split('/').some(s => s === '__MACOSX' || s.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(s));

/** @param {Blob} file @returns {Promise<Pack>} */
export async function readTachiePack(file) {
  return await isPsd(file) ? readPsdPack(file) : readZipPack(file);
}

/** @param {Blob} file @returns {Promise<ZipPack>} */
async function readZipPack(file) {
  const entries = await listZip(file);
  /** @type {ZipPack['skipped']} */ const skipped = [];
  const used = entries.filter(e => {
    if (system(e.name)) skipped.push({ name: e.name, reason: 'SYSTEM_FILE' });
    else if (!/\.png$/i.test(e.name)) skipped.push({ name: e.name, reason: 'NOT_PNG' });
    else return true;
    return false;
  });
  if (used.length > MAX_PARTS) throw new TachieError('PACK_TOO_MANY', 'パーツ画像が多すぎる');
  // 大きすぎる 1 枚は飛ばす。合計は、展開する前に（書いてある大きさで）断る
  const small = used.filter(e => { if (e.size <= MAX_PART_BYTES && e.compressedSize <= MAX_PART_BYTES) return true; skipped.push({ name: e.name, reason: 'TOO_LARGE' }); return false; });
  if (small.reduce((n, e) => n + e.size, 0) > MAX_TOTAL_BYTES) throw new TachieError('PACK_TOO_LARGE', 'パーツ画像の合計が大きすぎる');
  // フォルダーごと圧縮した ZIP は、一番上のフォルダー名を外す
  const top = small.length ? small[0].name.split('/')[0] + '/' : '';
  const root = top && small.every(e => e.name.startsWith(top)) ? top.length : 0;
  /** @type {ZipPack['parts']} */ const parts = new Map();
  for (const e of small.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const bytes = await readZipEntry(file, e), name = e.name.slice(root);
    try {
      const header = readImageHeader(bytes);
      if (header.type !== 'png') { skipped.push({ name, reason: 'NOT_PNG' }); continue; }
      if (header.width > MAX_PART_SIDE || header.height > MAX_PART_SIDE) { skipped.push({ name, reason: 'TOO_LARGE' }); continue; }
      parts.set(name, { name, width: header.width, height: header.height, bytes, header });
    } catch (err) {
      skipped.push({ name, reason: REASONS[/** @type {keyof typeof REASONS} */ (/** @type {any} */ (err).code)] || 'BROKEN' });
    }
  }
  if (!parts.size) throw new TachieError('PACK_EMPTY', '使える PNG が無い', { skipped });
  return { parts, skipped };
}
