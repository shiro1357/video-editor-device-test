// MP4・MOV の組み立て（Mediabunny）と、元の動画の取り出し口。Mediabunny のモジュールは外から渡す。
import { openAudioSource } from '../playback/audio-source.js';
import { openSource } from '../playback/source.js';

/** 動画の種類（MIME）。 @param {string} [container] */
export const containerMime = container => (container === 'mov' ? 'video/quicktime' : 'video/mp4');

/**
 * @param {any} mb
 * @param {{stream: WritableStream|null, frameRate: {num: number, den: number}, audioCodec: string, audioBitrate: number, videoCodec?: 'avc'|'hevc', container?: 'mp4'|'mov', sampleRate?: number}} o stream: 書き込み先（null ならメモリーで作る）
 */
export function createMp4Output(mb, o) {
  const target = o.stream ? new mb.StreamTarget(o.stream) : new mb.BufferTarget();
  const mov = o.container === 'mov', rate = o.sampleRate ?? 48000;
  const output = new mb.Output({ format: mov ? new mb.MovOutputFormat({ fastStart: false }) : new mb.Mp4OutputFormat({ fastStart: false }), target });
  const video = new mb.EncodedVideoPacketSource(o.videoCodec ?? 'avc'), audio = new mb.AudioSampleSource({ codec: o.audioCodec, bitrate: o.audioBitrate });
  output.addVideoTrack(video, { frameRate: o.frameRate.num / o.frameRate.den });
  output.addAudioTrack(audio);
  return {
    start: () => output.start(),
    /** @param {any} chunk EncodedVideoChunk @param {any} meta */
    addVideo: (chunk, meta) => video.add(mb.EncodedPacket.fromEncodedChunk(chunk), meta),
    /** @param {Float32Array[]} channels @param {number} startSample */
    async addAudio(channels, startSample) {
      const n = channels[0].length, data = new Float32Array(n * channels.length);
      channels.forEach((c, i) => data.set(c, i * n));
      const s = new mb.AudioSample({ data, format: 'f32-planar', numberOfChannels: channels.length, sampleRate: rate, timestamp: startSample / rate });
      try { await audio.add(s); } finally { s.close(); }
    },
    finalize: () => output.finalize(),
    async cancel() { if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel(); },
    /** メモリーで作ったときの中身。 */
    blob: () => new Blob([target.buffer], { type: containerMime(o.container) })
  };
}

/** 動画ファイルから、映像と音の取り出し口を作る係（H.264 以外は断る）。kind が 'audio' なら、音だけのファイル（BGM）。 @param {any} mb @param {(sourceKey: string) => Blob} fileOf */
export const mediaSourceOpener = (mb, fileOf) => async (/** @type {string} */ key, /** @type {'video'|'audio'} */ kind = 'video') => {
  const s = await (kind === 'audio' ? openAudioSource : openSource)(mb, fileOf(key), { needSinks: true });
  return { video: s.video, audio: s.audio, close: () => { s.input.dispose(); } };
};
