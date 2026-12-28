// 取り込みフォントの部品の入口。まだ画面にはつないでいない。
// 使う順番: createFontLibrary → add(file) → load(sha256) が ok → createUserTextRenderer → draw(…)。
export { createFontLibrary, familyOf, DB_NAME, MAX_FONT_BYTES } from './library.js';
export { createUserTextRenderer, DRAW_RANGES } from './draw.js';
export { sniffFont, readFontName } from './sniff.js';
export { createIdbKv, createMemoryKv } from './kv.js';
