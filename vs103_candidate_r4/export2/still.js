// 画像の書き出し（VS-60）: 編集のコマ 1 枚を、JPEG か PNG にする。DOM に触らない（canvas は外から渡す）。
// 絵は、動画の書き出しと同じ道筋（app/export/run-export.js）で描くので、そのコマの動画の絵と同じになる（圧縮の差を除く）。
// エンコーダー・音・置き場（前に書き出した動画）は使わない・消さない。
import { runExport } from '../export/run-export.js';
import { ExportError } from '../export/errors.js';
import { CHOICES_NEXT, editFrameCount, planExport } from './settings.js';
import { alphaPicture } from './gif.js';

/** JPEG の画質（実験的な初期値）。 */
export const JPEG_QUALITY = 0.92;
export const IMAGE_MIME = Object.freeze({ jpeg: 'image/jpeg', png: 'image/png' });

/** @param {any} canvas @param {string} type @returns {Promise<Blob>} */
async function encode(canvas, type) {
  const blob = await (typeof canvas.convertToBlob === 'function'
    ? canvas.convertToBlob({ type, quality: JPEG_QUALITY })
    : new Promise(r => { canvas.toBlob(r, type, JPEG_QUALITY); })).catch((/** @type {unknown} */ e) => { throw new ExportError('IMAGE_FAILED', '画像を作れない', e); });
  // 作れない形式を頼むと、ブラウザーは黙って PNG にする。そのまま「できた」と言わない
  if (!blob || blob.type !== type) throw new ExportError('IMAGE_FAILED', '画像を作れない');
  return blob;
}

/**
 * @param {{playlist: any, frame: number, format: 'jpeg'|'png', settings?: import('./settings.js').Settings,
 *   openSource: (key: string, kind?: 'video'|'audio'|'image') => Promise<any>, canvas: any, signal?: AbortSignal, wasHidden?: () => boolean, texts?: any, alpha?: boolean}} o
 *   frame: 編集のコマの番号。settings からは大きさだけを使う。
 * @returns {Promise<{ok: true, blob: Blob, width: number, height: number}|{ok: false, code: string, cause?: string}>}
 */
export async function runStillExport(o) {
  const fail = (/** @type {string} */ code) => ({ ok: /** @type {false} */ (false), code });
  if (!CHOICES_NEXT.image.includes(o.format)) return fail('JOB_INVALID');
  const s = o.settings || {};
  if (!Number.isSafeInteger(o.frame) || o.frame < 0) return fail('RANGE_INVALID');
  const planned = planExport(o.playlist, { size: s.size, width: s.width, height: s.height, range: { startFrame: o.frame, endFrame: o.frame + 1 } });
  if (!planned.ok) return fail(planned.code);
  if (o.frame >= editFrameCount(planned.job.playlist)) return fail('RANGE_INVALID');
  // 透明を残すのは、PNG で、背景が「透明」のときだけ
  if (o.alpha && o.format === 'png' && planned.job.playlist.background === 'transparent') {
    try {
      const blob = await alphaPicture({ ...o, job: planned.job });
      return { ok: true, blob, width: planned.job.output.width, height: planned.job.output.height };
    } catch (e) { return { ok: false, code: e instanceof ExportError ? e.code : 'FAILED' }; }
  }
  const r = await runExport(/** @type {any} */ ({
    job: planned.job, openSource: o.openSource, canvas: o.canvas, texts: o.texts, store: null,
    signal: o.signal || new AbortController().signal, wasHidden: o.wasHidden || (() => false),
    picture: (/** @type {any} */ canvas) => encode(canvas, IMAGE_MIME[o.format])
  }));
  if (!r.ok) return { ok: false, code: r.code, cause: r.cause };
  return { ok: true, blob: /** @type {Blob} */ (r.output), width: planned.job.output.width, height: planned.job.output.height };
}
