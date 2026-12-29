// 文字の並べ方。純粋な関数。単位は「字の大きさ = 1」。
// 幅は同梱のフォントから取った表、上下は「字の大きさ × 決まった倍率」で決める。端末が測った値（measureText）は使わない。
// 自動では折り返さない（改行は、入れた所だけ）。
import { ASCENT } from './glyph-data.js';
import { advanceOf, composeKana } from './glyphs.js';
import { isTurned, uprightShift } from './vertical.js';

const SHIFT = { left: 0, center: 0.5, right: 1 };

/**
 * @param {import('./validate-text.js').TextClip} clip 検査に通り、入っていない字が無いもの
 * @returns {{width: number, height: number, glyphs: {ch: string, x: number, y: number, turn?: {x: number, y: number}}[]}} x・y は、かたまりの左上から、字の基準の点まで。
 *   turn があるとき（縦書きで寝かせる字）は、turn の点を中心に右へ 90 度回し、x・y はその中心からの位置
 */
export function layoutText(clip) {
  const { lineHeight, align } = clip.style, gap = Math.round((clip.style.charSpacing || 0) * 1000);
  if (clip.style.vertical) return layoutVertical(clip.text, lineHeight, align, gap);
  const lines = composeKana(clip.text).split('\n').map(line => {
    let x = 0; // 1/1000 の整数で足す（小数の誤差をためない）
    const glyphs = [...line].map((ch, i) => { if (i) x += gap; const at = x; x += /** @type {number} */ (advanceOf(ch)); return { ch, at }; });
    return { glyphs, width: x };
  });
  const width = Math.max(...lines.map(l => l.width));
  const glyphs = lines.flatMap((l, i) => {
    const left = (width - l.width) * SHIFT[align];
    const y = i * lineHeight + (lineHeight - 1) / 2 + ASCENT / 1000;
    return l.glyphs.map(g => ({ ch: g.ch, x: (left + g.at) / 1000, y }));
  });
  return { width: width / 1000, height: lines.length * lineHeight, glyphs };
}

/**
 * 文字のかたまりの場所（編集の画面の画素。左上が 0,0。縁取りは含まない）。はみ出しの知らせや、選ぶ枠に使う。
 * @param {import('./validate-text.js').TextClip} clip @param {{width: number, height: number}} edit
 */
export function textBox(clip, edit) {
  const l = layoutText(clip), size = clip.style.fontSizePx;
  const width = l.width * size, height = l.height * size;
  return { x: edit.width / 2 + clip.transform.positionX - width / 2, y: edit.height / 2 + clip.transform.positionY - height / 2, width, height };
}

/** 縦書きの字の送り（1/1000）。 @param {string} ch */
export const verticalAdvance = ch => (isTurned(ch) ? /** @type {number} */ (advanceOf(ch)) : 1000);

/**
 * 縦書き: 列は右から左へ。align の left・center・right は、上・中・下。
 * @param {string} text @param {number} lineHeight @param {'left'|'center'|'right'} align @param {number} gap
 * @returns {ReturnType<typeof layoutText>}
 */
function layoutVertical(text, lineHeight, align, gap) {
  const columns = composeKana(text).split('\n').map(line => {
    let y = 0;
    const glyphs = [...line].map((ch, i) => { if (i) y += gap; const at = y; y += verticalAdvance(ch); return { ch, at }; });
    return { glyphs, length: y };
  });
  const length = Math.max(...columns.map(c => c.length)), width = columns.length * lineHeight;
  const glyphs = columns.flatMap((c, i) => {
    const top = (length - c.length) * SHIFT[align], centre = width - (i + 0.5) * lineHeight;
    return c.glyphs.map(g => {
      const at = (top + g.at) / 1000, adv = /** @type {number} */ (advanceOf(g.ch)) / 1000;
      if (isTurned(g.ch)) return { ch: g.ch, x: -adv / 2, y: ASCENT / 1000 - 0.5, turn: { x: centre, y: at + adv / 2 } };
      const d = uprightShift(g.ch);
      return { ch: g.ch, x: centre - adv / 2 + d.x, y: at + ASCENT / 1000 + d.y };
    });
  });
  return { width, height: length / 1000, glyphs };
}
