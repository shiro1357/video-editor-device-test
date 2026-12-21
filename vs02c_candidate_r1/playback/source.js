// 元動画を Mediabunny で開いて調べる部分（ブラウザー専用）。
// H.264 以外は、解読（デコード）を始める前に断る（HEVC の動画を Windows で再生しないため。拡張子・MIME では判断しない）。
// 使う Mediabunny の公開機能: Input・BlobSource・ALL_FORMATS・getPrimaryVideoTrack・getPrimaryAudioTrack・getCodec・canDecode・
// getFirstTimestamp・getRotation・getDisplayWidth・getDisplayHeight・getSampleRate・getNumberOfChannels・computeDuration・
// VideoSampleSink・AudioBufferSink・Input.dispose。
import { PlaybackError } from './errors.js';
import { channelPlan } from './schedule.js';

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
    if (codec !== 'avc') throw new PlaybackError('NOT_H264', 'H.264 以外の動画（' + String(codec) + '）は再生しない', { codec: codec ?? null });
    if (!(await vt.canDecode())) throw new PlaybackError('VIDEO_DECODE_UNSUPPORTED', 'この端末では、この動画の映像を解読できない', { codec });
    const firstTimestamp = await vt.getFirstTimestamp();
    const originUs = Math.round(firstTimestamp * 1e6);
    const video = {
      codec, rotation: await vt.getRotation(), displayWidth: await vt.getDisplayWidth(), displayHeight: await vt.getDisplayHeight(),
      durationSec: await vt.computeDuration()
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

/** 調べるだけ（開いて、すぐ閉じる）。 @param {any} mb @param {Blob} file */
export async function inspectSource(mb, file) {
  const r = await openSource(mb, file);
  try { r.input.dispose(); } catch (_) { /* 片付け */ }
  return r.info;
}

/** @param {unknown} e */
function errorName(e) { return e && typeof e === 'object' && 'name' in e ? String(/** @type {any} */ (e).name) : 'Error'; }
