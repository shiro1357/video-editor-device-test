// 文字の時間・見た目の計算。純粋な関数（DOM に触らない）。大きさの段・縁の太さ・置き場所の余白は「実験的な初期値」。
import { DEFAULT_TEXT_STYLE, frameToUs, usToFrame } from '../edit-core/index.js';
import { findMissingGlyphs } from '../overlay/glyphs.js';
import { textBox } from '../overlay/layout.js';
import { TEXT_RANGES } from '../project/index.js';
import { frameAtOrAfter } from './frames.js';

/** 足したときの文と長さ。 */
export const NEW_TEXT = '文字';
export const NEW_TEXT_US = 3000000;
/** 選べる色（白・黒・黄・赤・水色・緑）。 */
export const TEXT_COLORS = Object.freeze([['#ffffff', '白'], ['#000000', '黒'], ['#ffd60a', '黄'], ['#ff3b30', '赤'], ['#40c8e0', '水色'], ['#34c759', '緑']]);
const SIZE_STEP = 1.15, EDGE_SPACE = 0.06;
const THIN = DEFAULT_TEXT_STYLE.strokeWidthPx / DEFAULT_TEXT_STYLE.fontSizePx, THICK = THIN * 2;

/** @typedef {{num: number, den: number}} Rate @typedef {{id: string, trackId: string, timelineStartUs: number, timelineEndUs: number}} TextSpan */

/** 再生ヘッドの所に足す文字の時間（動画の終わりまでに収める）。 @param {number} frame @param {Rate} rate @param {number} durationUs */
export function newTextTime(frame, rate, durationUs) {
  const startUs = frameToUs(frame, rate), end = frameToUs(Math.max(frame + 1, Math.round(frame + NEW_TEXT_US * rate.num / (rate.den * 1e6))), rate);
  return { startUs, durationUs: Math.max(1, Math.min(end, durationUs) - startUs) };
}

/** 時刻を格子の上で n コマ動かす（格子に乗っていなければ、最初の 1 コマで乗る）。 @param {number} us @param {number} n @param {Rate} rate */
const step = (us, n, rate) => (n === 0 ? us : frameToUs(Math.max(0, (n > 0 ? usToFrame(us, rate) : frameAtOrAfter(us, rate)) + n), rate));

/**
 * 端を動かす。最短 1 コマ・時刻 0・動画の終わり・同じトラックの隣の文字で止まる。
 * @param {{texts: readonly TextSpan[], clipId: string, edge: 'start'|'end', frames: number, rate: Rate, durationUs: number}} o
 * @returns {{startUs: number, endUs: number, deltaUs: number, limited: boolean}}
 */
export function planTextTrim(o) {
  const c = /** @type {TextSpan} */ (o.texts.find(x => x.id === o.clipId)), { rate } = o, s = c.timelineStartUs, e = c.timelineEndUs;
  const near = o.texts.filter(x => x.id !== c.id && x.trackId === c.trackId);
  let want, lo, hi;
  if (o.edge === 'start') {
    lo = near.reduce((m, x) => (x.timelineEndUs <= s ? Math.max(m, x.timelineEndUs) : m), 0);
    hi = Math.max(s, frameToUs(Math.max(0, frameAtOrAfter(Math.min(e, o.durationUs), rate) - 1), rate));
    want = step(s, o.frames, rate);
  } else {
    lo = Math.min(e, frameToUs(usToFrame(s, rate) + 1, rate));
    hi = Math.max(e, near.reduce((m, x) => (x.timelineStartUs >= e ? Math.min(m, x.timelineStartUs) : m), o.durationUs));
    want = step(e, o.frames, rate);
  }
  const at = Math.max(lo, Math.min(hi, want));
  return { startUs: o.edge === 'start' ? at : s, endUs: o.edge === 'end' ? at : e, deltaUs: at - (o.edge === 'start' ? s : e), limited: at !== want || (o.frames < 0 && at === lo) || (o.frames > 0 && at === hi) };
}

/** 全体を動かす（長さは変えない）。始まりは、時刻 0 から動画の最後のコマまで。 @param {{texts: readonly TextSpan[], clipId: string, frames: number, rate: Rate, durationUs: number}} o */
export function planTextMove(o) {
  const c = /** @type {TextSpan} */ (o.texts.find(x => x.id === o.clipId)), s = c.timelineStartUs;
  const last = Math.max(s, frameToUs(Math.max(0, frameAtOrAfter(o.durationUs, o.rate) - 1), o.rate));
  const startUs = Math.min(last, step(s, o.frames, o.rate));
  return { startUs, endUs: startUs + c.timelineEndUs - s, deltaUs: startUs - s, limited: false };
}

/** @param {number} v @param {readonly number[]} r */
const within = (v, r) => Math.max(r[0], Math.min(r[1], Math.round(v)));
/** 縁の太さ。 @param {'none'|'thin'|'thick'} kind @param {number} size */
export const strokeWidthOf = (kind, size) => (kind === 'none' ? 0 : within(Math.max(kind === 'thin' ? 1 : 2, size * (kind === 'thin' ? THIN : THICK)), TEXT_RANGES.strokeWidthPx));
/** 今の縁は、どれに近いか。 @param {any} style @returns {'none'|'thin'|'thick'} */
export function strokeKindOf(style) {
  if (style.strokeWidthPx === 0) return 'none';
  const far = (/** @type {'thin'|'thick'} */ k) => Math.abs(style.strokeWidthPx - strokeWidthOf(k, style.fontSizePx));
  return far('thin') <= far('thick') ? 'thin' : 'thick';
}
/** 初めの見た目: 画面の短い辺に合わせた大きさ。 @param {{width: number, height: number}} edit */
export function newTextStyle(edit) {
  const fontSizePx = within(DEFAULT_TEXT_STYLE.fontSizePx * Math.min(edit.width, edit.height) / 1080, TEXT_RANGES.fontSizePx);
  return { fontSizePx, strokeWidthPx: strokeWidthOf('thin', fontSizePx) };
}
/** 1 段大きく・小さく（縁の太さも付いていく）。 @param {any} style @param {-1|1} dir */
export function resizeStyle(style, dir) {
  const size = style.fontSizePx;
  return sizeStyle(style, dir > 0 ? Math.max(size + 1, size * SIZE_STEP) : Math.min(size - 1, size / SIZE_STEP));
}
/** 大きさを決める。縁の太さは、「細」「太」ならその決まりで、自分で決めた太さなら同じ割合で付いていく。 @param {any} style @param {number} size */
export function sizeStyle(style, size) {
  const next = within(size, TEXT_RANGES.fontSizePx), kind = strokeKindOf(style), width = style.strokeWidthPx;
  return { fontSizePx: next, strokeWidthPx: width === strokeWidthOf(kind, style.fontSizePx) ? strokeWidthOf(kind, next) : Math.max(1, within(width * next / style.fontSizePx, TEXT_RANGES.strokeWidthPx)) };
}
/** 色。縁は、黒い字なら白、ほかは黒。今の縁の色を自分で選んであれば（style）、字と同じ色にならない限り変えない。 @param {string} color @param {any} [style] */
export function colorStyle(color, style) {
  const auto = (/** @type {string} */ c) => (c === '#000000' ? '#ffffff' : '#000000');
  return style && style.strokeColor !== auto(style.color) && style.strokeColor !== color ? { color } : { color, strokeColor: auto(color) };
}
/** 上・中央・下に置いたときの位置（左右は中央）。 @param {any} clip @param {{width: number, height: number}} edit @param {'top'|'middle'|'bottom'} place */
export function placeText(clip, edit, place) {
  const room = Math.max(0, (edit.height - textBox(clip, edit).height) / 2 - edit.height * EDGE_SPACE);
  return { positionX: 0, positionY: place === 'middle' ? 0 : Math.round(place === 'top' ? -room : room) };
}
/** 指で動かした位置（編集の画面の画素）。文字の中心は、画面の外に出さない。 @param {any} transform @param {number} dx @param {number} dy @param {{width: number, height: number}} edit */
export const dragText = (transform, dx, dy, edit) => ({
  positionX: within(transform.positionX + dx, [-Math.floor(edit.width / 2), Math.floor(edit.width / 2)]), positionY: within(transform.positionY + dy, [-Math.floor(edit.height / 2), Math.floor(edit.height / 2)])
});

/** 入れた文の問題。無ければ null。chars: 同梱していない字（画面に出すだけ。記録しない）。 @param {string} text @returns {{code: string, chars: string[]}|null} */
export function textProblem(text) {
  if (text.trim() === '') return { code: 'TEXT_EMPTY', chars: [] };
  if ([...text].length > TEXT_RANGES.textLength[1]) return { code: 'TEXT_TOO_LONG', chars: [] };
  const chars = findMissingGlyphs(text);
  return chars.length ? { code: 'TEXT_GLYPH_MISSING', chars } : null;
}
