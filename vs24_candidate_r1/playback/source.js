// 元動画を Mediabunny で開いて調べる部分（ブラウザー専用）。
// H.264 と、HEVC（8 ビット・4:2:0・SDR。D-075）だけを開く。ほかは、解読（デコード）を始める前に断る（拡張子・MIME では判断しない）。
// 【大事】Windows と、OS が分からないときは、HEVC を、解読器を作る前・解読できるかを聞く前に断る。取り込み・開き直し・再生・書き出し・サムネイル・波形は、どれもここを通る。
// 使う Mediabunny の公開機能: Input・BlobSource・ALL_FORMATS・getPrimaryVideoTrack・getPrimaryAudioTrack・getCodec・canDecode・
// getFirstTimestamp・getRotation・getDisplayWidth・getDisplayHeight・getSampleRate・getNumberOfChannels・computeDuration・
// VideoSampleSink・AudioBufferSink・EncodedPacketSink（getPacket）・Input.dispose。
import { PlaybackError } from './errors.js';
import { channelPlan } from './schedule.js';
import { readVideoEditRange, readVideoFormatFromFile } from '../media-index/mp4-direct-reader.js';
import { HEVC_REFUSALS, hevcRefusal } from '../media-index/hevc-format.js';
import { mayOpenHevc } from './platform.js';

export const MEDIABUNNY_URL = '../vendor/mediabunny/mediabunny.min.mjs';

/** Mediabunny を読み込む（呼ぶ側が渡していなければ）。 */
export async function loadMediabunny() {
  return import(MEDIABUNNY_URL);
}

/**
 * 元動画を開き、映像・音声を調べる。返り値の input は呼んだ側が dispose する（失敗したときはここで dispose する）。
 * @param {any} mb Mediabunny のモジュール
 * @param {Blob} file
 * @param {{needSinks?: boolean}} [opt] needSinks: true なら VideoSampleSink・AudioBufferSink も作る
 */
export async function openSource(mb, file, opt = {}) {
  let input;
  try {
    input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  } catch (e) { throw new PlaybackError('SOURCE_OPEN_FAILED', '動画を開けない', { cause: errorName(e) }); }
  try {
    let vt;
    try { vt = await input.getPrimaryVideoTrack(); } catch (e) { throw new PlaybackError('SOURCE_OPEN_FAILED', '動画の形式を読めない', { cause: errorName(e) }); }
    if (!vt) throw new PlaybackError('NO_VIDEO_STREAM', '映像が無い');
    const codec = await vt.getCodec();
    if (codec !== 'avc') {
      if (codec === 'hevc' && !mayOpenHevc()) throw new PlaybackError('HEVC_OS_BLOCKED', 'この端末（Windows、または OS が分からない）では、HEVC の動画を再生しない', { codec });
      const format = await formatOf(file);
      const why = codec === 'hevc' && !format ? 'NOT_MP4' : hevcRefusal(format) || (codec === 'hevc' ? null : 'NOT_H264');
      if (why) throw new PlaybackError(why, HEVC_REFUSALS[why] || 'MP4・MOV として読めない', { codec: codec ?? null });
    }
    if (!(await vt.canDecode())) throw new PlaybackError('VIDEO_DECODE_UNSUPPORTED', 'この端末では、この動画の映像を解読できない', { codec });
    const { originUs, endSec } = await shownRange(mb, file, vt);
    const video = {
      codec, rotation: await vt.getRotation(), displayWidth: await vt.getDisplayWidth(), displayHeight: await vt.getDisplayHeight(),
      durationSec: Math.min(await vt.computeDuration(), endSec)
    };
    const at = await input.getPrimaryAudioTrack();
    /** @type {any} */
    let audio = null, plan = null;
    if (at) {
      const acodec = await at.getCodec();
      const channels = await at.getNumberOfChannels();
      const sampleRate = await at.getSampleRate();
      audio = { codec: acodec ?? null, channels, sampleRate };
      if (!(await at.canDecode())) throw new PlaybackError('AUDIO_DECODE_UNSUPPORTED', 'この端末では、この動画の音声（' + String(acodec) + '）を解読できない', { codec: acodec ?? null });
      plan = channelPlan(channels); // モノラル・ステレオ以外は止める
    }
    const info = { video, audio, originUs };
    if (!opt.needSinks) return { input, info, video: null, audio: null };
    return {
      input, info,
      video: { sink: new mb.VideoSampleSink(vt), originUs },
      audio: at ? { sink: new mb.AudioBufferSink(at), originUs, plan } : null
    };
  } catch (e) {
    try { input.dispose(); } catch (_) { /* 片付け */ }
    throw e;
  }
}

/**
 * 時刻 0（整数マイクロ秒）と、見せる範囲の終わり（秒）。どちらも Mediabunny の時刻。
 * 時刻 0 は最初のコマ。見せないコマがある動画（途中から切り出した動画。D-074）だけ、見せる範囲の始まりを 0 とし、終わりも範囲の終わりまでにする。
 * 映像と音で同じ 0 を使う。時刻表（app/media-index）の時刻 0 と同じ所。
 * @param {any} mb @param {Blob} file @param {any} vt 映像
 */
async function shownRange(mb, file, vt) {
  const first = Math.round(await vt.getFirstTimestamp() * 1e6);
  let range;
  try { range = await readVideoEditRange(file); } catch (e) { throw new PlaybackError('SOURCE_OPEN_FAILED', '動画の形式を読めない', { cause: errorName(e) }); }
  if (!range) return { originUs: first, endSec: Infinity };
  const { timescale, startTicks, endTicks } = range, packets = new mb.EncodedPacketSink(vt), opt = { metadataOnly: true };
  // 範囲の始まりより 1 目盛り前までに始まるコマがあるか・範囲の終わり以後に始まるコマがあるか
  const before = await packets.getPacket((startTicks - 1) / timescale, opt), last = await packets.getPacket(Infinity, opt);
  const hidden = !!before || (!!last && Math.round(last.timestamp * timescale) >= endTicks);
  return hidden ? { originUs: Math.round(startTicks / timescale * 1e6), endSec: endTicks / timescale } : { originUs: first, endSec: Infinity };
}

/** 映像の形式（HEVC の設定・色）。読めなければ null。 @param {Blob} file */
async function formatOf(file) {
  try { return await readVideoFormatFromFile(file); } catch (e) { throw new PlaybackError('SOURCE_OPEN_FAILED', '動画の形式を読めない', { cause: errorName(e) }); }
}

/** 調べるだけ（開いて、すぐ閉じる）。 @param {any} mb @param {Blob} file */
export async function inspectSource(mb, file) {
  const r = await openSource(mb, file);
  try { r.input.dispose(); } catch (_) { /* 片付け */ }
  return r.info;
}

/** @param {unknown} e */
function errorName(e) { return e && typeof e === 'object' && 'name' in e ? String(/** @type {any} */ (e).name) : 'Error'; }
