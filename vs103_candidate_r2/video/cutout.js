// 人の背景を消す。写真は、背景が透けた PNG にする。動画は透けを持てないので、背景を 1 色で塗った新しい動画にする（クロマキーで抜ける）。
// - 人を見分けるのは MediaPipe の Selfie Segmenter（app/vendor/mediapipe。Apache-2.0）。端末の中だけで動き、写真や動画はどこへも送らない。
// - 得意なのは、手前に大きく写った人。遠くの小さい人・人でない物は、うまく抜けない。
import { redrawError, redrawVideo } from './redraw-video.js';
import { MAX_IMAGE_PIXELS } from '../image/header.js';

const BASE = new URL('../vendor/mediapipe/', import.meta.url).href;
/** 塗る色。 */
export const CUTOUT_COLORS = Object.freeze({ green: '#00ff00', black: '#000000', white: '#ffffff' });

/** 人らしさ（0〜1）→ 透けなさ（0〜255）。境目は少しだけぼかす（実験的な値）。 @param {number} p */
export const personAlpha = p => Math.round(255 * Math.max(0, Math.min(1, (p - 0.35) / 0.3)));

/** 見分ける部品を読み込む。 */
export async function createSegmenter() {
  try {
    const { ImageSegmenter } = await import('../vendor/mediapipe/vision_bundle.mjs');
    const make = () => ImageSegmenter.createFromOptions(
      { wasmLoaderPath: BASE + 'vision_wasm_internal.js', wasmBinaryPath: BASE + 'vision_wasm_internal.wasm' },
      { baseOptions: { modelAssetPath: BASE + 'selfie_segmenter.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false });
    const segmenter = await make();
    return {
      /** 絵の中の人の所だけを、透けを持つ canvas にして返す。 @param {OffscreenCanvas} source */
      person(source) {
        const result = segmenter.segment(source);
        try {
          const mask = result.confidenceMasks?.[0];
          if (!mask) throw redrawError('CUTOUT_FAILED', '見分けられない');
          const small = new OffscreenCanvas(mask.width, mask.height), sg = /** @type {OffscreenCanvasRenderingContext2D} */ (small.getContext('2d'));
          const image = sg.createImageData(mask.width, mask.height), values = mask.getAsFloat32Array();
          for (let i = 0; i < values.length; i++) image.data[4 * i + 3] = personAlpha(values[i]);
          sg.putImageData(image, 0, 0);
          const out = new OffscreenCanvas(source.width, source.height), g = /** @type {OffscreenCanvasRenderingContext2D} */ (out.getContext('2d'));
          g.drawImage(source, 0, 0);
          g.globalCompositeOperation = 'destination-in';
          g.drawImage(small, 0, 0, source.width, source.height);
          return out;
        } finally { result.close(); }
      },
      close: () => segmenter.close()
    };
  } catch (e) { throw /** @type {any} */ (e).code ? e : redrawError('CUTOUT_UNAVAILABLE', '見分ける部品を読み込めない'); }
}

/** 写真 → 背景が透けた PNG。 @param {Blob & {name?: string}} file @returns {Promise<File>} */
export async function cutPhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw redrawError('CUTOUT_FAILED', '写真を解読できない'); });
  let segmenter;
  try {
    const { width, height } = bitmap;
    if (width * height > MAX_IMAGE_PIXELS) throw redrawError('IMAGE_TOO_LARGE', '写真が大きすぎる');
    const source = new OffscreenCanvas(width, height), g = /** @type {OffscreenCanvasRenderingContext2D} */ (source.getContext('2d'));
    g.drawImage(bitmap, 0, 0);
    segmenter = await createSegmenter();
    const blob = await segmenter.person(source).convertToBlob({ type: 'image/png' });
    return new File([blob], (file.name || 'photo').replace(/\.[^.]*$/, '') + '-cutout.png', { type: 'image/png' });
  } finally { bitmap.close(); segmenter?.close(); }
}

/**
 * 動画 → 背景を 1 色で塗った動画。
 * @param {File} file @param {{color: keyof typeof CUTOUT_COLORS, signal?: AbortSignal, onProgress?: (ratio: number) => void}} o
 */
export async function cutVideo(file, o) {
  const segmenter = await createSegmenter();
  try {
    /** @type {OffscreenCanvas|null} */ let frame = null;
    const made = await redrawVideo(file, {
      signal: o.signal, onProgress: o.onProgress, fail: 'CUTOUT_FAILED', tooLong: 'CUTOUT_TOO_LONG',
      draw: (sample, g, width, height) => {
        frame ||= new OffscreenCanvas(width, height);
        sample.draw(/** @type {OffscreenCanvasRenderingContext2D} */ (frame.getContext('2d')), 0, 0, width, height);
        const person = segmenter.person(frame);
        g.fillStyle = CUTOUT_COLORS[o.color];
        g.fillRect(0, 0, width, height);
        g.drawImage(person, 0, 0);
      }
    });
    return new File([made], made.name.replace(/\.mp4$/, '-cutout.mp4'), { type: made.type });
  } finally { segmenter.close(); }
}
