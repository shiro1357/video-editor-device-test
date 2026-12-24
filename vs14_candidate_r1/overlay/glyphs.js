// 入っている字・字の幅。純粋な関数（DOM に触らない）。
import { ADVANCES } from './glyph-data.js';

/** 字の番号 → 幅（字の大きさの 1/1000） @type {Map<number, number>} */
const widths = new Map();
for (const [width, list] of ADVANCES) {
  for (const part of list.split(' ')) {
    const [a, b = a] = part.split('-');
    for (let c = parseInt(a, 16), end = parseInt(b, 16); c <= end; c++) widths.set(c, width);
  }
}

/**
 * 「か」＋「重ねる濁点」のように 2 つに分かれたかなを、1 つの字にする（見た目の意味は同じ。Mac のファイル名の写しなどで出る）。
 * かな以外は変えない（漢字の形が変わるのを防ぐ）。
 * @param {string} text
 */
export const composeKana = text => text.replace(/[\u3040-\u30ff][\u3099\u309a]/g, s => s.normalize('NFC'));

/** 字の幅（字の大きさの 1/1000）。入っていない字は undefined。 @param {string} ch */
export const advanceOf = ch => widths.get(/** @type {number} */ (ch.codePointAt(0)));

/**
 * 同梱していない字を、出てきた順に重複なしで返す（絵文字・一部の漢字など）。改行は数えない。
 * つなぎ合わせて 1 つに見える絵文字は、部品ごとに分けて返す。
 * @param {string} text @returns {string[]}
 */
export function findMissingGlyphs(text) {
  const out = new Set();
  for (const ch of composeKana(text)) if (ch !== '\n' && advanceOf(ch) === undefined) out.add(ch);
  return [...out];
}
