// HDR（PQ・HLG）の動画を、取り込む前に SDR の H.264 に作り直す。以後の道（保存・再生・書き出し）は、今までの動画と同じ。
// - 明るさを SDR に合わせるのは、ブラウザーに任せる（1 コマずつ canvas に描くと、SDR の絵になる）。色が正確かは保証しない（実機で未確認）。
// - 作り直し方（音・長さの上限・Windows の HEVC）は redraw-video.js。
import { readVideoFormatFromFile } from '../media-index/mp4-direct-reader.js';
import { parseHevcSps, parseHvcC } from '../media-index/hevc-format.js';
import { redrawVideo } from './redraw-video.js';

const HDR_TRANSFERS = [16, 18]; // PQ・HLG

/** 映像の形式の記録（colr・SPS）が、HDR（PQ・HLG）か。 @param {any} f readVideoFormatFromFile の結果 */
export function isHdrFormat(f) {
  if (!f) return false;
  const cfg = f.hvcC ? parseHvcC(f.hvcC) : null;
  const sps = cfg ? cfg.spsList.map(parseHevcSps) : [];
  return [...f.colr.map((/** @type {any} */ c) => c.transfer_characteristics), ...sps.map(s => s.transferCharacteristics)].some(t => HDR_TRANSFERS.includes(/** @type {number} */ (t)));
}

/**
 * HDR の動画なら、SDR の H.264（MP4）に作り直して返す。ほかは、渡されたファイルをそのまま返す。
 * @param {File} file
 * @param {{signal?: AbortSignal, onProgress?: (ratio: number) => void, load?: () => Promise<any>}} [o]
 * @returns {Promise<File>}
 */
export async function toSdrVideoFile(file, o = {}) {
  let format = null;
  try { format = await readVideoFormatFromFile(file); } catch (_) { return file; } // 読めないものは、今までの確かめに任せる
  if (!isHdrFormat(format)) return file;
  return redrawVideo(file, { ...o, fail: 'HDR_UNSUPPORTED', tooLong: 'HDR_TOO_LONG', draw: (sample, g, width, height) => sample.draw(g, 0, 0, width, height) });
}
