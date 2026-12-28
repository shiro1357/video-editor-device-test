// 新しい画面の書き出しの設定（VS-60）→ 書き出しの依頼。純粋な関数。
// - 今の画面でも選べる設定だけなら、今までと同じ export-job/2 を作る（結果を変えない）。
// - 範囲・QHD・カスタム・画質「最高」・96/320 kbps のどれかがあれば export-job/3。
// - 作れない組み合わせは、例外でなく理由（code。app/export/errors.js）で返す。端末でできるかは host.js の checkExport が確かめる。
// 数値は「実験的な初期値」。
import { buildExportJob, rateFor, sizeFor, validateExportJob, videoBitrate } from '../../export/job.js';
import { AUDIO_BITRATES_3, CHOICES, DEFAULT_CHOICE, isCustomSize, namedSize, QUALITY_FACTOR_3 } from '../../export/settings.js';
import { JOB_FORMAT_3, VIDEO_BITRATE_MAX_2 } from '../../export/constants.js';
import { validatePlaylist } from '../../playback/playlist.js';
import { frameCountFor } from '../../editor/frames.js';
import { ExportError } from '../../export/errors.js';

/** 画面の欄に並べる値。 */
export const CHOICES_NEXT = Object.freeze({
  size: Object.freeze(['same', '4k', 'qhd', 'fhd', 'hd', 'sd', 'custom']),
  rate: CHOICES.rate,
  quality: Object.freeze(['light', 'standard', 'high', 'best']),
  codec: CHOICES.codec,
  container: CHOICES.container,
  channels: CHOICES.channels,
  sampleRate: CHOICES.sampleRate,
  audioBitrate: AUDIO_BITRATES_3,
  image: Object.freeze(['jpeg', 'png']),
  audioFile: Object.freeze(['m4a', 'wav'])
});
/**
 * @typedef {{size?: string, width?: number, height?: number, rate?: string, quality?: string, codec?: string, container?: string,
 *   channels?: number, sampleRate?: number, audioBitrate?: number, range?: {startFrame: number, endFrame: number}|null}} Settings
 *   無い項目は、何も選ばないときの値。width・height は size が 'custom' のときだけ使う。range は編集のコマの番号 [startFrame, endFrame)。null は全体。
 */

/** 編集のコマの数（範囲は 0 〜 この値）。 @param {import('../../playback/playlist.js').Playlist} playlist */
export const editFrameCount = playlist => frameCountFor(playlist.durationUs, playlist.frameRate);

/** その設定の大きさ（作れなければ null）。 @param {Settings} s @param {{width: number, height: number}} playlist */
export function sizeOf(s, playlist) {
  const name = s.size ?? 'same';
  if (name === 'custom') return isCustomSize(s.width, s.height) ? { width: /** @type {number} */ (s.width), height: /** @type {number} */ (s.height) } : null;
  if (name === 'qhd') return namedSize('qhd', playlist.width, playlist.height);
  return CHOICES.size.includes(name) ? sizeFor(name, playlist) : null;
}

/**
 * @param {unknown} playlist @param {Settings} [settings]
 * @returns {{ok: true, job: import('../../export/job.js').ExportJob}|{ok: false, code: string}}
 */
export function planExport(playlist, settings = {}) {
  const fail = (/** @type {string} */ code) => ({ ok: /** @type {false} */ (false), code });
  // undefined の項目は「選んでいない」（初めの値にする）
  const given = Object.fromEntries(Object.entries(settings).filter(([, v]) => v !== undefined));
  const c = /** @type {any} */ ({ size: 'same', ...DEFAULT_CHOICE, ...given }), range = c.range ?? null;
  for (const k of /** @type {const} */ (['rate', 'quality', 'codec', 'container', 'channels', 'sampleRate', 'audioBitrate'])) {
    if (!(/** @type {readonly any[]} */ (CHOICES_NEXT[k])).includes(c[k])) return fail('JOB_INVALID');
  }
  try {
    const pl = validatePlaylist(/** @type {any} */ (playlist));
    if (range !== null) {
      const last = editFrameCount(pl), { startFrame: a, endFrame: b } = range;
      if (!(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && a < b && b <= last)) return fail('RANGE_INVALID');
    }
    const size = sizeOf(c, pl), frameRate = rateFor(c.rate, pl.frameRate);
    if (!size) return fail('SIZE_NOT_AVAILABLE');
    if (!frameRate) return fail('JOB_INVALID');
    const second = range === null && CHOICES.size.includes(c.size) && CHOICES.quality.includes(c.quality) && CHOICES.audioBitrate.includes(c.audioBitrate);
    if (second) {
      const { size: s, rate, quality, codec, container, channels, sampleRate, audioBitrate } = c;
      return { ok: true, job: buildExportJob(pl, /** @type {any} */ ({ size: s, rate, quality, codec, container, channels, sampleRate, audioBitrate })) };
    }
    const bitrate = Math.min(VIDEO_BITRATE_MAX_2, Math.round(videoBitrate({ ...size, frameRate }) * QUALITY_FACTOR_3[c.quality]));
    return {
      ok: true,
      job: validateExportJob({
        format: JOB_FORMAT_3, playlist: pl, range: range && { startFrame: range.startFrame, endFrame: range.endFrame },
        output: { ...size, frameRate, video: { codec: c.codec, bitrate }, audio: { codec: 'aac', channels: c.channels, sampleRate: c.sampleRate, bitrate: c.audioBitrate }, container: c.container }
      })
    };
  } catch (e) { return fail(e instanceof ExportError ? e.code : 'JOB_INVALID'); }
}
