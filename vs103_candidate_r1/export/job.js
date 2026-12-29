// 書き出しの依頼（export-job/1・export-job/2）の組み立てと検査。端末に依存しない JSON（D-041 ③）。純粋な関数。
import { validatePlaylist } from '../playback/playlist.js';
import { ExportError } from './errors.js';
import { AUDIO_BITRATES, AUDIO_SAMPLE_RATE, BOX_LONG, BOX_SHORT, FPS_MARGIN_PERCENT, JOB_FORMAT, JOB_FORMAT_2, JOB_FORMAT_3, MAX_FPS, VIDEO_BITRATE_BASE, VIDEO_BITRATE_MAX, VIDEO_BITRATE_MAX_2, VIDEO_BITRATE_MIN, VIDEO_BITRATE_MIN_2 } from './constants.js';
import { AUDIO_BITRATES_3, CHOICES, DEFAULT_CHOICE, isCustomSize, namedRate, namedSize, QUALITY_FACTOR, SHORT_SIDE_3 } from './settings.js';
import { frameToUs } from '../edit-core/index.js';
import { frameCountFor } from '../editor/frames.js';

/** @typedef {{num: number, den: number}} Rational */
/**
 * @typedef {{startFrame: number, endFrame: number}} Range 編集のコマの番号。[startFrame, endFrame)
 * @typedef {{format: 'export-job/1'|'export-job/2'|'export-job/3', range?: Range|null, playlist: import('../playback/playlist.js').Playlist, output: {width: number, height: number, frameRate: Rational,
 *   video: {codec: 'avc'|'hevc', bitrate: number}, audio: {codec: 'aac', channels: 1|2, sampleRate: number, bitrate: number}, container: 'mp4'|'mov'}}} ExportJob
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

/** 速さの上限（30 と、2 % の余裕）の 100 倍。 */
const FPS_LIMIT_100 = BigInt(MAX_FPS * (100 + FPS_MARGIN_PERCENT));
/** 書き出しの速さ: 上限を超えるときだけ、上限以下になる最小の整数で割る。 @param {Rational} rate @returns {{frameRate: Rational, divisor: number}} */
export function outputRate(rate) {
  const limit = BigInt(rate.den) * FPS_LIMIT_100, divisor = Math.max(1, Number((BigInt(rate.num) * 100n + limit - 1n) / limit));
  return { frameRate: reduced({ num: rate.num, den: rate.den * divisor }), divisor };
}

/** 映像のビットレート: 画素数と速さに比例。 @param {{width: number, height: number, frameRate: Rational}} o */
export function videoBitrate(o) {
  const v = Math.round(VIDEO_BITRATE_BASE * (o.width * o.height * o.frameRate.num / o.frameRate.den) / (BOX_LONG * BOX_SHORT * MAX_FPS));
  return Math.max(VIDEO_BITRATE_MIN, v);
}

/** 選んだ大きさ（選べなければ null）。 @param {string} name @param {{width: number, height: number}} p */
export const sizeFor = (name, p) => (name === 'same' ? outputSize(p.width, p.height) : namedSize(name, p.width, p.height));
/** 選んだ速さ（知らない名前なら null）。 @param {string} name @param {Rational} edit */
export const rateFor = (name, edit) => (name === 'same' ? outputRate(edit).frameRate : namedRate(name, edit));

/**
 * 再生リストから依頼を作る。choice を渡さなければ /1（D-060 の設定）。渡せば /2（何も選んでいなければ、output は /1 と同じ）。
 * @param {unknown} playlist projectToPlaylist の結果 @param {Readonly<import('./settings.js').Choice>} [choice] @returns {ExportJob}
 */
export function buildExportJob(playlist, choice) {
  const p = /** @type {any} */ (playlist), c = choice || DEFAULT_CHOICE;
  let pl;
  try { pl = validatePlaylist(p); } catch (e) { throw new ExportError('JOB_INVALID', '再生リストが正しくない', e); }
  const size = sizeFor(c.size, pl), frameRate = rateFor(c.rate, pl.frameRate), factor = QUALITY_FACTOR[c.quality];
  if (!size || !frameRate || !factor) throw new ExportError('JOB_INVALID', 'この編集では選べない設定');
  return validateExportJob({
    format: choice ? JOB_FORMAT_2 : JOB_FORMAT, playlist: pl,
    output: {
      ...size, frameRate, video: { codec: c.codec, bitrate: Math.round(videoBitrate({ ...size, frameRate }) * factor) },
      audio: { codec: 'aac', channels: c.channels, sampleRate: c.sampleRate, bitrate: c.audioBitrate }, container: c.container
    }
  });
}

/** 依頼の output が、何も選ばないときと同じか。 @param {ExportJob} job */
export const isStandardJob = job => JSON.stringify(job.output) === JSON.stringify(buildExportJob(job.playlist).output);

/**
 * 依頼の検査。決まった項目以外・知らない値・合わない組み合わせは断る。通れば、freeze した写しを返す。
 * @param {unknown} input @returns {ExportJob}
 */
export function validateExportJob(input) {
  const bad = (/** @type {string} */ what) => { throw new ExportError('JOB_INVALID', '書き出しの依頼が正しくない: ' + what); };
  /** @param {any} v @param {string[]} keys @param {string} what */
  const shape = (v, keys, what) => { if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join() !== [...keys].sort().join()) bad(what + ' の項目'); };
  const int = (/** @type {any} */ v, /** @type {number} */ min, /** @type {number} */ max) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
  const j = /** @type {any} */ (input);
  const third = !!j && j.format === JOB_FORMAT_3;
  shape(j, third ? ['format', 'playlist', 'output', 'range'] : ['format', 'playlist', 'output'], '依頼');
  if (j.format !== JOB_FORMAT && j.format !== JOB_FORMAT_2 && !third) bad('format');
  let playlist;
  try { playlist = validatePlaylist(j.playlist); } catch (e) { throw new ExportError('JOB_INVALID', '再生リストが正しくない', e); }
  const o = j.output;
  shape(o, ['width', 'height', 'frameRate', 'video', 'audio', 'container'], 'output');
  shape(o.frameRate, ['num', 'den'], 'frameRate'); shape(o.video, ['codec', 'bitrate'], 'video'); shape(o.audio, ['codec', 'channels', 'sampleRate', 'bitrate'], 'audio');
  if (!int(o.frameRate.num, 1, Number.MAX_SAFE_INTEGER) || !int(o.frameRate.den, 1, Number.MAX_SAFE_INTEGER)) bad('frameRate');
  if (j.format === JOB_FORMAT) checkFirst(o, playlist, int, bad); else if (third) checkThird(o, playlist, int, bad); else checkSecond(o, playlist, int, bad);
  let range = null;
  if (third && j.range !== null) {
    shape(j.range, ['startFrame', 'endFrame'], 'range');
    const last = frameCountFor(playlist.durationUs, playlist.frameRate);
    if (!int(j.range.startFrame, 0, last - 1) || !int(j.range.endFrame, j.range.startFrame + 1, last)) bad('範囲');
    range = Object.freeze({ startFrame: j.range.startFrame, endFrame: j.range.endFrame });
  }
  return Object.freeze({
    format: j.format, playlist, ...(third ? { range } : {}),
    output: Object.freeze({
      width: o.width, height: o.height, frameRate: Object.freeze({ num: o.frameRate.num, den: o.frameRate.den }),
      video: Object.freeze({ codec: o.video.codec, bitrate: o.video.bitrate }), audio: Object.freeze({ codec: /** @type {'aac'} */ ('aac'), channels: o.audio.channels, sampleRate: o.audio.sampleRate, bitrate: o.audio.bitrate }), container: o.container
    })
  });
}
/** /1 の決まり（D-060）。 @param {any} o @param {any} playlist @param {(v: any, min: number, max: number) => boolean} int @param {(what: string) => void} bad */
function checkFirst(o, playlist, int, bad) {
  const [bw, bh] = o.width >= o.height ? [BOX_LONG, BOX_SHORT] : [BOX_SHORT, BOX_LONG];
  if (!int(o.width, 2, bw) || !int(o.height, 2, bh) || o.width % 2 || o.height % 2) bad('大きさ');
  if (BigInt(o.frameRate.num) * 100n > BigInt(o.frameRate.den) * FPS_LIMIT_100) bad('コマの速さが上限を超える');
  if (rateDivisor(playlist.frameRate, o.frameRate) === null) bad('コマの速さが、編集の速さの整数分の 1 でない');
  if (o.video.codec !== 'avc' || !int(o.video.bitrate, VIDEO_BITRATE_MIN, VIDEO_BITRATE_MAX)) bad('video');
  if (o.audio.codec !== 'aac' || o.audio.channels !== 2 || o.audio.sampleRate !== AUDIO_SAMPLE_RATE || !AUDIO_BITRATES.includes(o.audio.bitrate)) bad('audio');
  if (o.container !== 'mp4') bad('container');
}
/** /2 の決まり（D-066）: 大きさ・速さは、その編集で選べるもののどれか。 @param {any} o @param {any} playlist @param {(v: any, min: number, max: number) => boolean} int @param {(what: string) => void} bad */
function checkSecond(o, playlist, int, bad) {
  if (!CHOICES.size.some(n => { const s = sizeFor(n, playlist); return s && s.width === o.width && s.height === o.height; })) bad('この編集では選べない大きさ');
  if (!CHOICES.rate.some(n => { const r = /** @type {Rational} */ (rateFor(n, playlist.frameRate)); return r.num === o.frameRate.num && r.den === o.frameRate.den; })) bad('この編集では選べないコマの速さ');
  if (!CHOICES.codec.includes(o.video.codec) || !int(o.video.bitrate, VIDEO_BITRATE_MIN_2, VIDEO_BITRATE_MAX_2)) bad('video');
  const a = o.audio;
  if (a.codec !== 'aac' || !CHOICES.channels.includes(a.channels) || !CHOICES.sampleRate.includes(a.sampleRate) || !CHOICES.audioBitrate.includes(a.bitrate)) bad('audio');
  if (!CHOICES.container.includes(o.container)) bad('container');
}

/** /3 の決まり（VS-60）: 大きさはカスタム（範囲の中の偶数）か、QHD を含む名前のある大きさ。 @param {any} o @param {any} playlist @param {(v: any, min: number, max: number) => boolean} int @param {(what: string) => void} bad */
function checkThird(o, playlist, int, bad) {
  const named = ['same', ...Object.keys(SHORT_SIDE_3)].some(n => { const s = sizeFor(n, playlist); return s && s.width === o.width && s.height === o.height; });
  if (!named && !isCustomSize(o.width, o.height)) bad('大きさ');
  if (!CHOICES.rate.some(n => { const r = /** @type {Rational} */ (rateFor(n, playlist.frameRate)); return r.num === o.frameRate.num && r.den === o.frameRate.den; })) bad('この編集では選べないコマの速さ');
  if (!CHOICES.codec.includes(o.video.codec) || !int(o.video.bitrate, VIDEO_BITRATE_MIN_2, VIDEO_BITRATE_MAX_2)) bad('video');
  const a = o.audio;
  if (a.codec !== 'aac' || !CHOICES.channels.includes(a.channels) || !CHOICES.sampleRate.includes(a.sampleRate) || !AUDIO_BITRATES_3.includes(a.bitrate)) bad('audio');
  if (!CHOICES.container.includes(o.container)) bad('container');
}

/**
 * 書き出す区間（編集の時刻）。範囲が無ければ全体。 @param {{playlist: import('../playback/playlist.js').Playlist, range?: Range|null}} job
 * @returns {{startFrame: number, startUs: number, durationUs: number, ranged: boolean}}
 */
export function spanOf(job) {
  const { playlist, range } = job;
  if (!range) return { startFrame: 0, startUs: 0, durationUs: playlist.durationUs, ranged: false };
  const startUs = frameToUs(range.startFrame, playlist.frameRate), endUs = Math.min(playlist.durationUs, frameToUs(range.endFrame, playlist.frameRate));
  return { startFrame: range.startFrame, startUs, durationUs: endUs - startUs, ranged: true };
}

/**
 * 編集の画面と縦横の比が違う大きさ（VS-60 のカスタム）のとき、編集の画面を収める大きさ（偶数）。そのまま描けばよいなら null。
 * /1・/2 と、名前のある大きさは、いつも null（丸めの 1 画素の差で、今の書き出しの結果を変えない）。
 * @param {ExportJob} job @returns {{width: number, height: number}|null}
 */
export function letterboxFor(job) {
  if (job.format !== JOB_FORMAT_3) return null;
  const { playlist: p, output: o } = job;
  if (['same', ...Object.keys(SHORT_SIDE_3)].some(n => { const s = sizeFor(n, p); return s && s.width === o.width && s.height === o.height; })) return null;
  const k = Math.min(o.width / p.width, o.height / p.height), width = Math.min(o.width, even(Math.round(p.width * k))), height = Math.min(o.height, even(Math.round(p.height * k)));
  return width === o.width && height === o.height ? null : { width, height };
}

/** 編集の速さ ÷ 書き出しの速さ（整数でなければ null）。 @param {Rational} edit @param {Rational} out */
export function rateDivisor(edit, out) {
  const n = BigInt(edit.num) * BigInt(out.den), d = BigInt(edit.den) * BigInt(out.num);
  return n % d === 0n ? Number(n / d) : null;
}

/** できあがりの大きさの見込み（バイト）。 @param {ExportJob} job */
export const estimateBytes = job => Math.ceil((job.output.video.bitrate + job.output.audio.bitrate) / 8 * spanOf(job).durationUs / 1e6);
/** 始めるのに要る空き: 見込みに、ビットレートの揺れと目次の分を足す。 @param {ExportJob} job */
export const requiredBytes = job => Math.ceil(estimateBytes(job) * 1.1) + 5000000;
