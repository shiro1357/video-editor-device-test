// 画面の中で 1 つだけのフォントの置き場（描く層と画面の欄が、同じ FontFace を使う）。ブラウザーの部品が無ければ null（Node の試験など）。
import { createFontLibrary } from './library.js';

/** @type {ReturnType<typeof createFontLibrary>|null|undefined} */
let shared;

export function sharedFontLibrary() {
  if (shared === undefined) {
    const g = /** @type {any} */ (globalThis);
    shared = typeof g.FontFace === 'function' && g.document?.fonts && g.indexedDB ? createFontLibrary({ FontFace: g.FontFace, fonts: g.document.fonts }) : null;
  }
  return shared;
}
