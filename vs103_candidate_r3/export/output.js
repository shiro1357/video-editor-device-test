// MP4・MOV の組み立て（Mediabunny）と、元の動画の取り出し口。Mediabunny のモジュールは外から渡す。
import { openAudioSource } from '../playback/audio-source.js';
import { openSource } from '../playback/source.js';
import { decodeStill, inspectImage } from '../image/still.js';

/** 動画の種類（MIME）。 @param {string} [container] */
export const containerMime = container => (container === 'mov' ? 'video/quicktime' : 'video/mp4');

/**
 * @param {any} mb
 * @param {{stream: WritableStream|null, frameRate: {num: number, den: number}, audioCodec: string, audioBitrate: number, videoCodec?: 'avc'|'hevc', container?: 'mp4'|'mov', sampleRate?: number, silent?: boolean}} o stream: 書き込み先（null ならメモリーで作る）。silent: 音のトラックを作らない（区間のレンダリング）
 */
export function createMp4Output(mb, o) {
  const target = o.stream ? new mb.StreamTarget(o.stream) : new mb.BufferTarget();
  const mov = o.container === 'mov', rate = o.sampleRate ?? 48000;
  const output = new mb.Output({ format: mov ? new mb.MovOutputFormat({ fastStart: false }) : new mb.Mp4OutputFormat({ fastStart: false }), target });
  const video = new mb.EncodedVideoPacketSource(o.videoCodec ?? 'avc'), audio = o.silent ? null : new mb.AudioSampleSource({ codec: o.audioCodec, bitrate: o.audioBitrate });
  output.addVideoTrack(video, { frameRate: o.frameRate.num / o.frameRate.den });
  if (audio) output.addAudioTrack(audio);
  const frameSec = o.frameRate.den / o.frameRate.num;
  return {
    start: () => output.start(),
    /** @param {any} chunk EncodedVideoChunk @param {any} meta */
    addVideo(chunk, meta) {
      // 最後のコマの長さは、chunk の長さがそのまま書かれる（ほかのコマは、次のコマの時刻との差）。Mac の Safari の H.265 で 0 になったので、
      // 0・欠け（半コマ未満は、書くときに 0 へ丸まる）なら 1 コマ分にする。半コマ以上の値は、そのまま（VS-41）
      const p = mb.EncodedPacket.fromEncodedChunk(chunk);
      return video.add(p.duration >= frameSec / 2 ? p : p.clone({ duration: frameSec }), meta);
    },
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

/** 動画ファイルから、映像と音の取り出し口を作る係（H.264 以外は断る）。kind が 'audio' なら、音だけのファイル（BGM）。'image' なら写真。 @param {any} mb @param {(sourceKey: string) => Blob} fileOf */
export const mediaSourceOpener = (mb, fileOf) => async (/** @type {string} */ key, /** @type {'video'|'audio'|'image'} */ kind = 'video') => {
  if (kind === 'image') {
    const file = fileOf(key);
    await inspectImage(file);
    return { video: null, audio: null, load: (/** @type {{width: number, height: number}} */ box) => decodeStill(file, box), close: () => {} };
  }
  const s = await (kind === 'audio' ? openAudioSource : openSource)(mb, fileOf(key), { needSinks: true });
  return { video: s.video, audio: s.audio, close: () => { s.input.dispose(); } };
};
