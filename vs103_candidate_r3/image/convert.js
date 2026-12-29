// WebP・GIF・HEIC の写真を、取り込む前に PNG・JPEG に作り直す。以後の道（保存・再生・書き出し）は、今までの写真と同じ。
// - 拡張子・MIME では決めない。中身の先頭で決める。どれでもなければ、渡されたファイルをそのまま返す。
// - 解読はブラウザーに任せる。HEIC は、対応していない端末（Windows の Chrome など）では解読できず、断る。
// - 動く絵（GIF・WebP）は、最初の 1 コマだけの写真になる。
// - WebP・GIF は PNG（透けたまま）、HEIC は JPEG にする。向きは、解読のときにブラウザーが当てる。
import { ImageError, MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from './header.js';

/** JPEG に作り直すときの画質（実験的な初期値）。 */
const HEIC_JPEG_QUALITY = 0.95;
const HEIF_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];

/** 中身の先頭から、作り直す種類を見分ける。 @param {Uint8Array} b 先頭の 32 バイトほど @returns {'webp'|'gif'|'heic'|null} */
export function convertibleKind(b) {
  const text = (/** @type {number} */ at, /** @type {number} */ n) => String.fromCharCode(...b.subarray(at, at + n));
  if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') return 'webp';
  if (text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a') return 'gif';
  if (text(4, 4) === 'ftyp' && HEIF_BRANDS.includes(text(8, 4))) return 'heic';
  return null;
}

/** 解読して canvas に描き、指定の形にする。 @param {Blob} file @param {string} type */
async function redraw(file, type) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = bitmap;
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) throw new ImageError('IMAGE_TOO_LARGE', '写真が大きすぎる');
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new ImageError('IMAGE_DECODE_FAILED', '絵を作れない');
    g.drawImage(bitmap, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, HEIC_JPEG_QUALITY));
    canvas.width = canvas.height = 1;
    if (!blob || /** @type {Blob} */ (blob).type !== type) throw new ImageError('IMAGE_DECODE_FAILED', '絵を作れない');
    return /** @type {Blob} */ (blob);
  } finally { bitmap.close(); }
}

/**
 * 写真のファイルを、取り込める形にする。作り直さなくてよければ、同じファイルを返す。
 * @param {File} file @param {(file: Blob, type: string) => Promise<Blob>} [draw] 試験で差し替える
 * @returns {Promise<File>}
 */
export async function toStillFile(file, draw = redraw) {
  const kind = convertibleKind(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
  if (!kind) return file;
  if (file.size > MAX_IMAGE_BYTES) throw new ImageError('IMAGE_TOO_LARGE', '写真が大きすぎる');
  const type = kind === 'heic' ? 'image/jpeg' : 'image/png';
  /** @type {Blob} */ let blob;
  try { blob = await draw(file, type); } catch (e) {
    if (e instanceof ImageError) throw e;
    throw new ImageError(kind === 'heic' ? 'IMAGE_HEIC' : 'IMAGE_BROKEN', '写真を解読できない');
  }
  const name = file.name.replace(/\.[^.]*$/, '') + (kind === 'heic' ? '.jpg' : '.png');
  return new File([blob], name, { type, lastModified: file.lastModified });
}
