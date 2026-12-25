// 文字の並べ方。純粋な関数。単位は「字の大きさ = 1」。
// 幅は同梱のフォントから取った表、上下は「字の大きさ × 決まった倍率」で決める。端末が測った値（measureText）は使わない。
// 自動では折り返さない（改行は、入れた所だけ）。
import { ASCENT } from './glyph-data.js';
import { advanceOf, composeKana } from './glyphs.js';

const SHIFT = { left: 0, center: 0.5, right: 1 };

/**
 * @param {import('./validate-text.js').TextClip} clip 検査に通り、入っていない字が無いもの
 * @returns {{width: number, height: number, glyphs: {ch: string, x: number, y: number}[]}} x・y は、かたまりの左上から、字の基準の点まで
 */
export function layoutText(clip) {
  const { lineHeight, align } = clip.style;
  const lines = composeKana(clip.text).split('\n').map(line => {
    let x = 0; // 1/1000 の整数で足す（小数の誤差をためない）
    const glyphs = [...line].map(ch => { const at = x; x += /** @type {number} */ (advanceOf(ch)); return { ch, at }; });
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
