// 書き出しの依頼（export-job/1）の組み立てと検査。端末に依存しない JSON（D-041 ③）。純粋な関数。
import { validatePlaylist } from '../playback/playlist.js';
import { ExportError } from './errors.js';
import { AUDIO_BITRATES, AUDIO_SAMPLE_RATE, BOX_LONG, BOX_SHORT, JOB_FORMAT, MAX_FPS, VIDEO_BITRATE_BASE, VIDEO_BITRATE_MAX, VIDEO_BITRATE_MIN } from './constants.js';

/** @typedef {{num: number, den: number}} Rational */
/**
 * @typedef {{format: 'export-job/1', playlist: import('../playback/playlist.js').Playlist, output: {width: number, height: number, frameRate: Rational,
 *   video: {codec: 'avc', bitrate: number}, audio: {codec: 'aac', channels: 2, sampleRate: 48000, bitrate: number}, container: 'mp4'}}} ExportJob
 */

/** @param {number} a @param {number} b @returns {number} */
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/** @param {Rational} r */
const reduced = r => { const g = gcd(r.num, r.den); return { num: r.num / g, den: r.den / g }; };
const even = (/** @type {number} */ v) => Math.max(2, v - (v % 2));

/** 書き出しの大きさ: 収まらないときだけ、比率を保って縮める。拡大しない。縦横とも偶数。 @param {number} width @param {number} height */
export function outputSize(width, height) {
  const [bw, bh] = width >= height ? [BOX_LONG, BOX_SHORT] : [BOX_SHORT, BOX_LONG];
  if (width <= bw && height <= bh) return { width: even(width), height: even(height) };
  return width * bh >= height * bw
    ? { width: bw, height: even(Math.round(height * bw / width)) }
    : { width: even(Math.round(width * bh / height)), height: bh };
}

/** 書き出しの速さ: 30 を超えるときだけ、30 以下になる最小の整数で割る。 @param {Rational} rate @returns {{frameRate: Rational, divisor: number}} */
export function outputRate(rate) {
  const divisor = Math.max(1, Math.ceil(rate.num / (rate.den * MAX_FPS)));
  return { frameRate: reduced({ num: rate.num, den: rate.den * divisor }), divisor };
}

/** 映像のビットレート: 画素数と速さに比例。 @param {{width: number, height: number, frameRate: Rational}} o */
export function videoBitrate(o) {
  const v = Math.round(VIDEO_BITRATE_BASE * (o.width * o.height * o.frameRate.num / o.frameRate.den) / (BOX_LONG * BOX_SHORT * MAX_FPS));
  return Math.max(VIDEO_BITRATE_MIN, v);
}

/** 再生リストから依頼を作る。 @param {unknown} playlist projectToPlaylist の結果 @returns {ExportJob} */
export function buildExportJob(playlist) {
  const p = /** @type {any} */ (playlist);
  let pl;
  try { pl = validatePlaylist(p); } catch (e) { throw new ExportError('JOB_INVALID', '再生リストが正しくない', e); }
  const size = outputSize(pl.width, pl.height), { frameRate } = outputRate(pl.frameRate);
  return validateExportJob({
    format: JOB_FORMAT, playlist: pl,
    output: {
      ...size, frameRate, video: { codec: 'avc', bitrate: videoBitrate({ ...size, frameRate }) },
      audio: { codec: 'aac', channels: 2, sampleRate: AUDIO_SAMPLE_RATE, bitrate: AUDIO_BITRATES[0] }, container: 'mp4'
    }
  });
}

/**
 * 依頼の検査。決まった項目以外・知らない値は断る。通れば、freeze した写しを返す。
 * @param {unknown} input @returns {ExportJob}
 */
export function validateExportJob(input) {
  const bad = (/** @type {string} */ what) => { throw new ExportError('JOB_INVALID', '書き出しの依頼が正しくない: ' + what); };
  /** @param {any} v @param {string[]} keys @param {string} what */
  const shape = (v, keys, what) => { if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join() !== [...keys].sort().join()) bad(what + ' の項目'); };
  const int = (/** @type {any} */ v, /** @type {number} */ min, /** @type {number} */ max) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
  const j = /** @type {any} */ (input);
  shape(j, ['format', 'playlist', 'output'], '依頼');
  if (j.format !== JOB_FORMAT) bad('format');
  let playlist;
  try { playlist = validatePlaylist(j.playlist); } catch (e) { throw new ExportError('JOB_INVALID', '再生リストが正しくない', e); }
  const o = j.output;
  shape(o, ['width', 'height', 'frameRate', 'video', 'audio', 'container'], 'output');
  shape(o.frameRate, ['num', 'den'], 'frameRate'); shape(o.video, ['codec', 'bitrate'], 'video'); shape(o.audio, ['codec', 'channels', 'sampleRate', 'bitrate'], 'audio');
  const [bw, bh] = o.width >= o.height ? [BOX_LONG, BOX_SHORT] : [BOX_SHORT, BOX_LONG];
  if (!int(o.width, 2, bw) || !int(o.height, 2, bh) || o.width % 2 || o.height % 2) bad('大きさ');
  if (!int(o.frameRate.num, 1, Number.MAX_SAFE_INTEGER) || !int(o.frameRate.den, 1, Number.MAX_SAFE_INTEGER)) bad('frameRate');
  if (BigInt(o.frameRate.num) > BigInt(o.frameRate.den) * BigInt(MAX_FPS)) bad('コマの速さが上限を超える');
  if (rateDivisor(playlist.frameRate, o.frameRate) === null) bad('コマの速さが、編集の速さの整数分の 1 でない');
  if (o.video.codec !== 'avc' || !int(o.video.bitrate, VIDEO_BITRATE_MIN, VIDEO_BITRATE_MAX)) bad('video');
  if (o.audio.codec !== 'aac' || o.audio.channels !== 2 || o.audio.sampleRate !== AUDIO_SAMPLE_RATE || !AUDIO_BITRATES.includes(o.audio.bitrate)) bad('audio');
  if (o.container !== 'mp4') bad('container');
  return Object.freeze({
    format: JOB_FORMAT, playlist,
    output: Object.freeze({
      width: o.width, height: o.height, frameRate: Object.freeze({ num: o.frameRate.num, den: o.frameRate.den }),
      video: Object.freeze({ codec: 'avc', bitrate: o.video.bitrate }), audio: Object.freeze({ codec: 'aac', channels: 2, sampleRate: AUDIO_SAMPLE_RATE, bitrate: o.audio.bitrate }), container: 'mp4'
    })
  });
}

/** 編集の速さ ÷ 書き出しの速さ（整数でなければ null）。 @param {Rational} edit @param {Rational} out */
export function rateDivisor(edit, out) {
  const n = BigInt(edit.num) * BigInt(out.den), d = BigInt(edit.den) * BigInt(out.num);
  return n % d === 0n ? Number(n / d) : null;
}

/** できあがりの大きさの見込み（バイト）。 @param {ExportJob} job */
export const estimateBytes = job => Math.ceil((job.output.video.bitrate + job.output.audio.bitrate) / 8 * job.playlist.durationUs / 1e6);
/** 始めるのに要る空き: 見込みに、ビットレートの揺れと目次の分を足す。 @param {ExportJob} job */
export const requiredBytes = job => Math.ceil(estimateBytes(job) * 1.1) + 5000000;
