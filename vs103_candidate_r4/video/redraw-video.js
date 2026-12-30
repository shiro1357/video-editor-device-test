// 動画を 1 コマずつ描き直して、H.264（MP4）の新しい動画にする。HDR を SDR にする所と、人の背景を消す所で使う。音はそのまま写す。
// - 作り直した動画はメモリーで作るので、長さに上限がある。
// - 【大事】Windows と、OS が分からないときは、HEVC を、解読できるかを聞く前に断る（D-075 の決まりと同じ）。
import { mayOpenHevc } from '../playback/platform.js';

/** 作り直せる長さの上限（実験的な初期値）。 */
export const REDRAW_MAX_SECONDS = 600;

/** @param {string} code @param {string} message */
export const redrawError = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {File} file
 * @param {{draw: (sample: any, g: OffscreenCanvasRenderingContext2D, width: number, height: number) => unknown, signal?: AbortSignal,
 *   onProgress?: (ratio: number) => void, load?: () => Promise<any>, fail: string, tooLong: string}} o
 *   draw: 1 コマを g に描く。fail・tooLong: 断るときの code
 * @returns {Promise<File>}
 */
export async function redrawVideo(file, o) {
  const mb = await (o.load ? o.load() : import('../vendor/mediabunny/mediabunny.min.mjs'));
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (track && await track.getCodec() !== 'avc' && !mayOpenHevc()) throw redrawError('HEVC_OS_BLOCKED', 'この端末では HEVC を解読しない');
    if (!track || !(await track.canDecode())) throw redrawError(o.fail, 'この端末では映像を解読できない');
    if (await track.computeDuration() > REDRAW_MAX_SECONDS) throw redrawError(o.tooLong, '動画が長すぎる');
    const width = await track.getDisplayWidth(), height = await track.getDisplayHeight();
    const canvas = new OffscreenCanvas(width - width % 2, height - height % 2);
    const g = canvas.getContext('2d', { alpha: false });
    if (!g) throw redrawError(o.fail, '絵を作れない');
    const target = new mb.BufferTarget();
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: false }), target });
    const conversion = await mb.Conversion.init({
      input, output, showWarnings: false,
      video: {
        codec: 'avc', forceTranscode: true, bitrate: mb.QUALITY_HIGH, allowRotationMetadata: false,
        processedWidth: canvas.width, processedHeight: canvas.height,
        process: async (/** @type {any} */ sample) => { await o.draw(sample, g, canvas.width, canvas.height); return canvas; }
      }
    });
    if (!conversion.isValid || !conversion.utilizedTracks.some((/** @type {any} */ t) => t.type === 'video')) throw redrawError(o.fail, 'この端末では H.264 に作り直せない');
    if (await input.getPrimaryAudioTrack() && !conversion.utilizedTracks.some((/** @type {any} */ t) => t.type === 'audio')) throw redrawError('AUDIO_DECODE_UNSUPPORTED', '音を写せない');
    conversion.onProgress = (/** @type {number} */ p) => o.onProgress?.(p);
    const stop = () => { void conversion.cancel(); };
    o.signal?.addEventListener('abort', stop, { once: true });
    try {
      if (o.signal?.aborted) throw redrawError('ABORTED', '中止した');
      await conversion.execute();
    } catch (e) {
      throw o.signal?.aborted ? redrawError('ABORTED', '中止した') : /** @type {any} */ (e).code ? e : redrawError(o.fail, '動画を作り直せない');
    } finally { o.signal?.removeEventListener('abort', stop); }
    const name = file.name.replace(/\.[^.]*$/, '') + '.mp4';
    return new File([/** @type {ArrayBuffer} */ (target.buffer)], name, { type: 'video/mp4', lastModified: file.lastModified });
  } finally { input.dispose(); }
}
