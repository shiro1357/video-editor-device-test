// フリーズに使う静止画（VS-65）: 元の動画の 1 コマを、向きを当てた大きさのまま PNG にする。見せ方・色・文字は描き込まない（命令が場面の見せ方を写す）。
import { loadMediabunny, openSource } from '../playback/index.js';

/** @param {Blob} file 元の動画 @param {number} sourceUs 元の動画の中の時刻（時刻 0 は再生と同じ所） @returns {Promise<File>} */
export async function captureStill(file, sourceUs) {
  const { input, video } = await openSource(await loadMediabunny(), file, { needSinks: true });
  try {
    const source = /** @type {any} */ (video), sample = await source.sink.getSample((source.originUs + sourceUs) / 1e6);
    if (!sample) throw new Error('コマが無い');
    const canvas = document.createElement('canvas');
    try {
      canvas.width = sample.displayWidth; canvas.height = sample.displayHeight;
      sample.draw(canvas.getContext('2d'), 0, 0, canvas.width, canvas.height);
    } finally { sample.close(); }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('画像にできない');
    return new File([/** @type {Blob} */ (blob)], 'freeze.png', { type: 'image/png' });
  } finally { input.dispose(); }
}
