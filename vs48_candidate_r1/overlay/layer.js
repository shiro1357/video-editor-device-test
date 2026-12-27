// 文字の形（font.js）と描く関数（renderer.js）をひとまとめにしたもの。再生（playback）・書き出し（export）・編集画面が、同じこれを使う。
// 形を読むのは load() を呼んだときだけ（文字の無い編集では読まない）。読み終わるまで isReady は false で、描く側は文字を出さない。
import { createTextFont } from './font.js';
import { createTextRenderer } from './renderer.js';

/**
 * @typedef {{draw: ReturnType<typeof createTextRenderer>['draw'], isReady: () => boolean}} TextPainter 再生・書き出しが使う部分だけ
 * @param {{FontFace: any, fonts: any, createCanvas: (width: number, height: number) => any, url?: string}} o
 */
export function createTextLayer(o) {
  const font = createTextFont(o), renderer = createTextRenderer({ font, createCanvas: o.createCanvas });
  return {
    isReady: font.isReady, load: font.load, draw: renderer.draw, getStats: renderer.getStats,
    dispose() { renderer.dispose(); font.dispose(); }
  };
}
