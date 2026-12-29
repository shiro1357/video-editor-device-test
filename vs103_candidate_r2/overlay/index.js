// 文字を描く部品（overlay）の入口。呼び出し側はここから import する。
// 使う順番: createTextFont → load() が ok → createTextRenderer → 毎コマ draw(…, visibleTexts(tracks, コマの始まりの時刻))。
// 再生・書き出し・編集画面は、これをまとめた createTextLayer（layer.js）を使う。
export { OverlayError, OVERLAY_ERROR_CODES } from './errors.js';
export { FONT_ID, DEFAULT_STYLE, DEFAULT_TRANSFORM, FONT_SIZE, STROKE_WIDTH, LINE_HEIGHT, TEXT_MAX, ALIGNS } from './constants.js';
export { createTextFont } from './font.js';
export { findMissingGlyphs } from './glyphs.js';
export { validateTextClip } from './validate-text.js';
export { visibleTexts } from './visible-texts.js';
export { textBox } from './layout.js';
export { createTextRenderer } from './renderer.js';
export { createTextLayer } from './layer.js';
