// 区間の映像を作る依頼（VS-100）。書き出しと同じ export-job/3 を使う。純粋な関数。
// 大きさは編集の画面と同じ（FHD まで）、速さは編集とまったく同じ（1 コマずつ対応させるため）、形式は H.264・MP4。音の項目は形をそろえるためで、使わない。
import { rateFor, sizeFor, validateExportJob, videoBitrate } from '../export/job.js';
import { JOB_FORMAT_3 } from '../export/constants.js';
import { CHOICES } from '../export/settings.js';
import { validatePlaylist } from '../playback/playlist.js';

/**
 * @param {any} playlist 再生リスト @param {{startFrame: number, endFrame: number}} range
 * @returns {any|null} 依頼。編集のコマの速さのままでは作れなければ null
 */
export function buildPrerenderJob(playlist, range) {
  const { audio: _, ...picture } = validatePlaylist(playlist), pl = validatePlaylist(picture), edit = pl.frameRate;
  const rate = CHOICES.rate.map(n => rateFor(n, edit)).find(r => r && BigInt(r.num) * BigInt(edit.den) === BigInt(edit.num) * BigInt(r.den)), size = sizeFor('same', pl);
  if (!rate || !size) return null;
  return validateExportJob({
    format: JOB_FORMAT_3, playlist: pl, range: { startFrame: range.startFrame, endFrame: range.endFrame },
    output: { ...size, frameRate: rate, video: { codec: 'avc', bitrate: videoBitrate({ ...size, frameRate: rate }) }, audio: { codec: 'aac', channels: 2, sampleRate: 48000, bitrate: 192000 }, container: 'mp4' }
  });
}
