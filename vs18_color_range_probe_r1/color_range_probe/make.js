// 1 本作る: 描く →（B・C は画素を限定レンジへ変える）→ H.264 → MP4（メモリーの中）。
import { encoderConfigs, FPS, FRAMES, HEIGHT, KEY_EVERY, summarize, WIDTH } from './core.js';
import { nv12Size, rgbaToLimitedNv12 } from './nv12.js';
import { drawPicture } from './picture.js';

const MAX_QUEUE = 6; // app/export と同じ
/** 使える設定を、始める前に 1 つ選ぶ。始めたあとに失敗しても、別の設定では試さない。 @param {any} api @param {any} waiter */
export async function pickConfig(api, waiter) {
  for (const c of encoderConfigs()) { let r = null; try { r = await waiter.within(api.VideoEncoder.isConfigSupported(c)); } catch (e) { if (['CANCELLED', 'TIMEOUT'].includes(/** @type {any} */ (e).code)) throw e; } if (r && r.supported === true) return c; }
  throw Object.assign(new Error('この端末では H.264 を作れない'), { code: 'NOT_SUPPORTED' });
}
/** ブラウザーの色の情報から、決めた項目だけ。 @param {any} c */
export const colorInfo = c => (c ? { primaries: c.primaries ?? null, transfer: c.transfer ?? null, matrix: c.matrix ?? null, fullRange: c.fullRange ?? null } : null);

/**
 * @param {{variant: any, config: any, mb: any, api: any, canvas: any, waiter: any, now: () => number, pause: () => Promise<any>, onProgress: (frames: number) => void}} o
 * @returns {Promise<{blob: Blob, made: any}>}
 */
export async function makeVideo(o) {
  const { waiter, now } = o, t0 = now(), space = o.variant.colorSpace;
  const g = o.canvas.getContext('2d', { alpha: false }); // app/export と同じ取り方（読み出しの時間も、製品に近い形で測る）
  const buffer = space ? new Uint8Array(nv12Size(WIDTH, HEIGHT)) : null;
  const target = new o.mb.BufferTarget(), output = new o.mb.Output({ format: new o.mb.Mp4OutputFormat({ fastStart: false }), target });
  const track = new o.mb.EncodedVideoPacketSource('avc');
  output.addVideoTrack(track, { frameRate: FPS });
  /** @type {(e: any) => void} */ let fail = () => {};
  const failed = new Promise((_, reject) => { fail = reject; }); failed.catch(() => {});
  /** @type {any} */ let encoder = null;
  /** @type {any} */ let frameColor = null;
  /** @type {any} */ let encoderColor = null;
  let writes = Promise.resolve(), chunks = 0, done = false;
  const wait = (/** @type {any} */ p) => waiter.within(Promise.race([p, failed]));
  const read = [], convert = [], create = [];
  try {
    waiter.check();
    await wait(output.start());
    encoder = new o.api.VideoEncoder({
      output: (/** @type {any} */ chunk, /** @type {any} */ meta) => {
        chunks++;
        if (meta && meta.decoderConfig) encoderColor = colorInfo(meta.decoderConfig.colorSpace);
        const packet = o.mb.EncodedPacket.fromEncodedChunk(chunk);
        writes = writes.then(() => track.add(packet, meta)); writes.catch(fail);
      },
      error: fail
    });
    encoder.configure(o.config);
    for (let k = 0; k < FRAMES; k++) {
      while (encoder.encodeQueueSize >= MAX_QUEUE) await wait(new Promise(r => encoder.addEventListener('dequeue', r, { once: true })));
      drawPicture(g, o.variant.id, k);
      const timestamp = Math.round(k * 1e6 / FPS), time = { timestamp, duration: Math.round((k + 1) * 1e6 / FPS) - timestamp }, t1 = now();
      /** @type {any} */ let frame;
      if (buffer) {
        const { data } = g.getImageData(0, 0, WIDTH, HEIGHT), t2 = now();
        rgbaToLimitedNv12(data, WIDTH, HEIGHT, buffer);
        const t3 = now();
        frame = new o.api.VideoFrame(buffer, { format: 'NV12', codedWidth: WIDTH, codedHeight: HEIGHT, ...time, colorSpace: { ...space } });
        read.push(t2 - t1); convert.push(t3 - t2); create.push(now() - t3);
      } else { frame = new o.api.VideoFrame(o.canvas, time); create.push(now() - t1); }
      try { if (k === 0) frameColor = { format: frame.format ?? null, ...colorInfo(frame.colorSpace) }; encoder.encode(frame, { keyFrame: k % KEY_EVERY === 0 }); } finally { frame.close(); }
      o.onProgress(k + 1);
      await wait(o.pause());
    }
    await wait(encoder.flush()); await wait(writes); await wait(output.finalize());
    if (chunks !== FRAMES) throw Object.assign(new Error('コマの数が合わない（' + chunks + '）'), { code: 'FRAME_COUNT' });
    done = true;
  } finally {
    try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch (_) { /* もう閉じている */ }
    if (!done) Promise.resolve().then(() => output.cancel()).catch(() => {}); // メモリーの中だけなので、待たない
  }
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  return {
    blob, made: {
      frames: FRAMES, bytes: blob.size, codec: o.config.codec, hardwareAcceleration: o.config.hardwareAcceleration, totalMs: Math.round(now() - t0),
      perFrameMs: { readPixels: summarize(read), convert: summarize(convert), createFrame: summarize(create), extraMean: buffer ? Math.round((sum(read) + sum(convert) + sum(create)) / FRAMES * 100) / 100 : null },
      colorOfFirstFrame: frameColor, colorFromEncoder: encoderColor
    }
  };
}
const sum = (/** @type {number[]} */ v) => v.reduce((a, b) => a + b, 0);
