// 音だけのファイル（BGM）を Mediabunny で開いて調べる部分（ブラウザー専用）。動画は source.js が開く。
// 受け取るのは WAV・MP3・M4A（AAC）の、モノラルとステレオだけ。形式は中身で決める（拡張子・MIME では判断しない）。
// 時刻 0 はファイルの時刻 0。MP3・M4A の先頭に入る決まりの無音（0 より前の時刻）は、並べるときに捨てられる。
// ファイルは少しずつ読む（全部をメモリーに載せない）。
import { PlaybackError } from './errors.js';
import { channelPlan } from './schedule.js';

/** @param {unknown} e */
const nameOf = e => (e && typeof e === 'object' && 'name' in e ? String(/** @type {any} */ (e).name) : 'Error');
/** @param {unknown} codec */
const isAllowed = codec => codec === 'aac' || codec === 'mp3' || (typeof codec === 'string' && codec.startsWith('pcm-'));

/** モノラル・ステレオ以外は断る（理由の code は、動画の音のときと分ける）。 @param {unknown} n */
function planOf(n) { if (n !== 1 && n !== 2) throw new PlaybackError('AUDIO_FILE_CHANNELS', 'モノラル・ステレオ以外の音（' + String(n) + ' チャンネル）'); return channelPlan(n); }

/**
 * 音のファイルを開く。返り値の input は呼んだ側が dispose する（失敗したときはここで dispose する）。
 * @param {any} mb Mediabunny のモジュール @param {Blob} file @param {{needSinks?: boolean}} [opt]
 */
export async function openAudioSource(mb, file, opt = {}) {
  let input;
  try { input = new mb.Input({ source: new mb.BlobSource(file), formats: [mb.WAVE, mb.MP3, mb.MP4, mb.QTFF] }); } catch (e) { throw new PlaybackError('AUDIO_FILE_UNSUPPORTED', '音のファイルを開けない', { cause: nameOf(e) }); }
  try {
    let track, video;
    try { video = await input.getPrimaryVideoTrack(); track = await input.getPrimaryAudioTrack(); } catch (e) { throw new PlaybackError('AUDIO_FILE_UNSUPPORTED', '音のファイルの形式を読めない', { cause: nameOf(e) }); }
    if (video) throw new PlaybackError('AUDIO_FILE_HAS_VIDEO', '映像が入っている');
    if (!track) throw new PlaybackError('AUDIO_FILE_UNSUPPORTED', '音が無い');
    const codec = await track.getCodec();
    if (!isAllowed(codec)) throw new PlaybackError('AUDIO_FILE_UNSUPPORTED', '扱えない音の形式（' + String(codec) + '）', { codec: codec ?? null });
    const channels = await track.getNumberOfChannels(), sampleRate = await track.getSampleRate(), plan = planOf(channels);
    if (!(await track.canDecode())) throw new PlaybackError('AUDIO_FILE_DECODE_UNSUPPORTED', 'この端末では、この音（' + String(codec) + '）を解読できない', { codec });
    const info = { video: null, audio: { codec, channels, sampleRate }, originUs: 0 };
    return { input, track, info, video: null, audio: opt.needSinks ? { sink: new mb.AudioBufferSink(track), originUs: 0, plan } : null };
  } catch (e) {
    try { input.dispose(); } catch (_) { /* 片付け */ }
    throw e;
  }
}

/**
 * 取り込む前の確かめと、編集データに書く音のストリームの情報。最初のかたまりを実際に解読してみて、音が出ないものは断る。
 * @param {any} mb @param {Blob} file
 * @returns {Promise<{durationUs: number, stream: {streamId: string, streamIndex: number, durationUs: number, sampleRate: number, channelCount: number, channelLayout: 'mono'|'stereo', codec: string}}>}
 */
export async function inspectAudioFile(mb, file) {
  const s = await openAudioSource(mb, file, { needSinks: true });
  try {
    let durationUs, decoded = null;
    try {
      durationUs = Math.floor(await s.track.computeDuration() * 1e6);
      for await (const x of s.audio.sink.buffers(0)) { decoded = x.buffer; break; }
    } catch (e) { throw new PlaybackError('AUDIO_FILE_DECODE_UNSUPPORTED', '音を解読できない', { cause: nameOf(e) }); }
    if (!decoded || !(durationUs > 0) || !Number.isSafeInteger(durationUs)) throw new PlaybackError('AUDIO_FILE_UNSUPPORTED', '音の長さが 0');
    const { codec, sampleRate, channels } = s.info.audio;
    // 解読した音の形が、ファイルに書いてある形と違うもの（AAC の拡張など）は、解読したほうで決める
    const plan = planOf(decoded.numberOfChannels);
    if (decoded.numberOfChannels !== channels) throw new PlaybackError('AUDIO_FILE_CHANNELS', 'チャンネル数が、書いてあるものと違う');
    return { durationUs, stream: { streamId: 'audio-0', streamIndex: 0, durationUs, sampleRate, channelCount: channels, channelLayout: plan.layout, codec } };
  } finally { try { s.input.dispose(); } catch (_) { /* 片付け */ } }
}
