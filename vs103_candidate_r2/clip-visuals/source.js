// 動画から、絵のコマと音を取り出す所（ブラウザー専用）。調べ方（開けない形式・Windows の HEVC を断る・モノラルとステレオだけ）は再生の部品（playback/source.js）と同じ。
import { openSource } from '../playback/source.js';
import { sampleAtOrAfter } from '../playback/schedule.js';
import { openDecodeSession } from './decode-session.js';
import { fitRate } from './wave-peaks.js';

/** 途中から音を取り出すとき、これだけ前から解読する（秒）。圧縮された音は前のかたまりに頼るため。重なった分は、受け取る側が捨てる。 */
const PREROLL_SEC = 0.1;

/**
 * @typedef {{next: () => Promise<{done?: boolean, value: any}>, close: () => Promise<void>, readonly aborted: boolean}} Session
 * @typedef {{
 *   info: {width: number, height: number, durationUs: number, audio: {sampleRate: number, channels: number, totalSamples: number}|null},
 *   keyOf: (tUs: number) => Promise<number|null>,
 *   frames: (timesUs: readonly number[]) => Session,
 *   audio: (fromSample: number) => Session,
 *   close: () => void
 * }} VisualSource
 *   frames: 時刻ごとのコマ（VideoSample。受け取った側が close する。無ければ null）。audio: {start, channels} の並び
 */

/** @param {any} mb Mediabunny @param {Blob} file @returns {Promise<VisualSource>} */
export async function openVisualSource(mb, file) {
  const { input, info } = await openSource(mb, file);
  try {
    const { originUs } = info, vt = await input.getPrimaryVideoTrack(), at = info.audio ? await input.getPrimaryAudioTrack() : null;
    const packets = new mb.EncodedPacketSink(vt), durationUs = Math.max(1, Math.round(info.video.durationSec * 1e6) - originUs);
    // 編集画面と同じく、コマの時刻は「マイクロ秒に丸めて、時刻 0（playback/source.js が決める。ふつうは最初のコマ、途中から切り出した動画では見せる範囲の始まり）を引いた値」。丸める前の時刻で探すので、半マイクロ秒弱だけ後ろで探す
    const secondsOf = (/** @type {number} */ tUs) => (originUs + tUs + 0.499) / 1e6;
    const rate = at ? /** @type {any} */ (info.audio).sampleRate : 0, firstSec = at ? await at.getFirstTimestamp() : 0;
    const phase = Math.round((firstSec - originUs / 1e6) * rate); // 音の最初のサンプルの番号（映像より遅れて・先に始まる音もある）
    return {
      info: {
        width: info.video.displayWidth, height: info.video.displayHeight, durationUs,
        audio: at ? { sampleRate: rate, channels: /** @type {any} */ (info.audio).channels, totalSamples: sampleAtOrAfter(durationUs, rate) } : null
      },
      async keyOf(tUs) {
        const p = await packets.getKeyPacket(secondsOf(tUs), { metadataOnly: true });
        return p ? Math.round(p.timestamp * 1e6) : null;
      },
      frames: times => openDecodeSession(new mb.VideoSampleSink(vt), s => s.samplesAtTimestamps(times.map(secondsOf))),
      audio(fromSample) {
        const s = openDecodeSession(new mb.AudioSampleSink(at), x => x.samples(originUs / 1e6 + Math.max(0, fromSample / rate - PREROLL_SEC), (originUs + durationUs) / 1e6));
        return {
          get aborted() { return s.aborted; },
          close: s.close,
          async next() {
            const r = await s.next();
            if (r.done) return { done: true, value: undefined };
            const a = /** @type {any} */ (r.value);
            try {
              const channels = Array.from({ length: a.numberOfChannels }, (_, planeIndex) => { const d = new Float32Array(a.numberOfFrames); a.copyTo(d, { planeIndex, format: 'f32-planar' }); return fitRate(d, a.sampleRate, rate); });
              return { value: { start: phase + Math.round((a.timestamp - firstSec) * rate), channels } };
            } finally { a.close(); }
          }
        };
      },
      close() { try { input.dispose(); } catch (_) { /* 片付け */ } }
    };
  } catch (e) {
    try { input.dispose(); } catch (_) { /* 片付け */ }
    throw e;
  }
}
