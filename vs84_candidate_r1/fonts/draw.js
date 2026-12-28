// 取り込んだフォントで文字（縁取り・影・字間・行間・そろえ）を canvas に描く。DOM・時計・保存には触らない。
// 位置は app/overlay と同じ: positionX・Y は、画面の中央から文字のかたまりの中央までのずれ（編集の画面の画素）。
// 自動では折り返さない。フォントが無いとき・フォントに無い字があるときは、何も描かずに理由を返す（端末の字で代わりをしない）。
// 字間と影の値は、編集データ（番号 5）にはまだ入れ物が無い。範囲はどれも「実験的な初期値」。実機では未確認。
import { TEXT_ALIGNS, TEXT_RANGES } from '../project/text-rules.js';

export const DRAW_RANGES = Object.freeze({
  letterSpacingPx: Object.freeze([-100, 500]),
  shadowOffsetPx: Object.freeze([-500, 500]),
  shadowBlurPx: Object.freeze([0, 200])
});
const SHIFT = { left: 0, center: 0.5, right: 1 };
const PROBE_PX = 48;

/**
 * @typedef {{fontSizePx: number, color: string, strokeColor: string, strokeWidthPx: number, align: 'left'|'center'|'right', lineHeight: number,
 *   letterSpacingPx?: number, shadow?: {color: string, offsetX: number, offsetY: number, blurPx: number}|null}} DrawStyle
 * @typedef {{text: string, style: DrawStyle, positionX?: number, positionY?: number}} DrawText
 */

const within = (/** @type {unknown} */ v, /** @type {readonly number[]} */ r) => typeof v === 'number' && Number.isFinite(v) && v >= r[0] && v <= r[1];
const isColor = (/** @type {unknown} */ v) => typeof v === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v);

/** @param {any} item @returns {string|null} おかしい項目の名前 */
function badField(item) {
  if (!item || typeof item.text !== 'string' || !item.text.trim() || [...item.text].length > TEXT_RANGES.textLength[1]) return 'text';
  const s = item.style;
  if (!s) return 'style';
  if (!within(s.fontSizePx, TEXT_RANGES.fontSizePx)) return 'fontSizePx';
  if (!within(s.strokeWidthPx, TEXT_RANGES.strokeWidthPx)) return 'strokeWidthPx';
  if (!within(s.lineHeight, TEXT_RANGES.lineHeight)) return 'lineHeight';
  if (!TEXT_ALIGNS.includes(s.align)) return 'align';
  if (!isColor(s.color) || !isColor(s.strokeColor)) return 'color';
  if (s.letterSpacingPx !== undefined && !within(s.letterSpacingPx, DRAW_RANGES.letterSpacingPx)) return 'letterSpacingPx';
  if (s.shadow) {
    const h = s.shadow;
    if (!isColor(h.color) || !within(h.offsetX, DRAW_RANGES.shadowOffsetPx) || !within(h.offsetY, DRAW_RANGES.shadowOffsetPx) || !within(h.blurPx, DRAW_RANGES.shadowBlurPx)) return 'shadow';
  }
  for (const k of ['positionX', 'positionY']) if (item[k] !== undefined && !within(item[k], TEXT_RANGES.position)) return k;
  return null;
}

/** 見た目の 1 文字ずつ（結合した絵文字などを分けない）。 @param {string} line @returns {string[]} */
const graphemes = line => Array.from(new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(line), s => s.segment);

/** @param {any} g @param {string} font */
function setFont(g, font) {
  g.font = font;
  g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.direction = 'ltr';
}

/**
 * @param {{library: {family: (sha256: string) => string|null}, createCanvas: (width: number, height: number) => any}} o
 *   library は createFontLibrary の戻り値（描く前に load しておく）
 */
export function createUserTextRenderer(o) {
  /** @type {Map<string, boolean>} 「フォント・字」→ そのフォントに無いか */
  const known = new Map();
  /** @type {any} */ let probe = null;
  /** @type {any} */ let layer = null;

  /** 試しの canvas に 1 字を描いた画素と幅。 @param {string} font @param {string} ch */
  function sample(font, ch) {
    const size = PROBE_PX * 3;
    if (!probe) probe = o.createCanvas(size, size);
    const g = probe.getContext('2d', { willReadFrequently: true });
    g.clearRect(0, 0, size, size);
    setFont(g, font);
    g.fillStyle = '#000000';
    g.fillText(ch, PROBE_PX, PROBE_PX * 2);
    return { width: g.measureText(ch).width, data: g.getImageData(0, 0, size, size).data };
  }
  const same = (/** @type {any} */ a, /** @type {any} */ b) => a.width === b.width && a.data.every((/** @type {number} */ v, /** @type {number} */ i) => v === b.data[i]);

  /**
   * フォントに無い字。canvas は無い字を黙って端末の字で描くので、「このフォント＋端末の字」と「端末の字だけ」を 2 種類の端末の字で描き比べ、
   * 両方とも同じなら無いとみなす（実験的な方法。端末の字とまったく同じ形を持つフォントは、無いと取り違えることがある）。
   * @param {string} family @param {string} text @returns {string[]}
   */
  function missingIn(family, text) {
    const out = [];
    for (const ch of new Set(graphemes(text.replace(/\s/gu, '')))) {
      const key = family + '\n' + ch;
      let missing = known.get(key);
      if (missing === undefined) {
        missing = ['serif', 'monospace'].every(f => same(sample(PROBE_PX + 'px "' + family + '", ' + f, ch), sample(PROBE_PX + 'px ' + f, ch)));
        known.set(key, missing);
      }
      if (missing) out.push(ch);
    }
    return out;
  }

  /** 並べ方（描く先の画素）。 @param {any} g @param {DrawText} item @param {number} k @param {string} family */
  function layout(g, item, k, family) {
    const s = item.style, size = s.fontSizePx * k, spacing = (s.letterSpacingPx || 0) * k;
    const font = size.toFixed(4) + 'px "' + family + '"';
    setFont(g, font);
    const m = g.measureText('あAg');
    const ascent = m.fontBoundingBoxAscent ?? size * 0.88, descent = m.fontBoundingBoxDescent ?? size * 0.12;
    const lines = item.text.split('\n').map(line => {
      // 字間が 0 のときは行をまとめて描く（詰め・合字が効く）。字間があるときは 1 字ずつ置く（詰め・合字は効かない）
      if (!spacing) return { parts: [{ ch: line, x: 0 }], width: g.measureText(line).width };
      let x = 0;
      const parts = graphemes(line).map(ch => { const at = x; x += g.measureText(ch).width + spacing; return { ch, x: at }; });
      return { parts, width: parts.length ? x - spacing : 0 };
    });
    const width = Math.max(...lines.map(l => l.width)), lineBox = s.lineHeight * size;
    return { font, size, ascent, descent, lines, width, lineBox, height: lines.length * lineBox };
  }

  /** @param {any} g @param {DrawText} item @param {ReturnType<typeof layout>} l @param {number} left @param {number} top @param {number} k */
  function paint(g, item, l, left, top, k) {
    const s = item.style;
    setFont(g, l.font);
    const at = l.lines.flatMap((line, i) => {
      const x = left + (l.width - line.width) * SHIFT[s.align];
      const y = top + i * l.lineBox + (l.lineBox - l.ascent - l.descent) / 2 + l.ascent;
      return line.parts.map(p => /** @type {const} */ ([p.ch, x + p.x, y]));
    });
    if (s.strokeWidthPx > 0) {
      g.strokeStyle = s.strokeColor; g.lineJoin = 'round'; g.lineCap = 'round';
      g.lineWidth = s.strokeWidthPx * k * 2; // 線は輪郭の両側に付く。内側は中の色で隠れる
      for (const [ch, x, y] of at) g.strokeText(ch, x, y);
    }
    g.fillStyle = s.color;
    for (const [ch, x, y] of at) g.fillText(ch, x, y);
  }

  return {
    /** そのフォントに無い字。フォントを読んでいなければ null。 @param {string} sha256 @param {string} text @returns {string[]|null} */
    missing(sha256, text) {
      const family = o.library.family(sha256);
      return family ? missingIn(family, text) : null;
    },
    /** 字の枠の大きさ（編集の画面の画素。縁取り・影は含まない）。フォントを読んでいなければ null。 @param {string} sha256 @param {DrawText} item */
    measure(sha256, item) {
      const family = o.library.family(sha256);
      if (!family) return null;
      if (!probe) probe = o.createCanvas(PROBE_PX * 3, PROBE_PX * 3);
      const g = probe.getContext('2d', { willReadFrequently: true });
      g.save();
      try { const l = layout(g, item, 1, family); return { width: l.width, height: l.height }; } finally { g.restore(); }
    },
    /**
     * @param {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} g @param {{width: number, height: number}} target 描く先の画素
     * @param {{width: number, height: number}} edit 編集の画面の大きさ @param {string} sha256 使うフォント @param {DrawText} item
     * @returns {{ok: true, box: {x: number, y: number, width: number, height: number}} | {ok: false, code: 'INPUT_INVALID'|'FONT_MISSING'|'GLYPH_MISSING', field?: string, chars?: string[]}}
     *   box は字の枠（描く先の画素。縁取り・影は含まない）
     */
    draw(g, target, edit, sha256, item) {
      const field = badField(item);
      if (field) return { ok: false, code: 'INPUT_INVALID', field };
      if (![target.width, target.height, edit.width, edit.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384)) return { ok: false, code: 'INPUT_INVALID', field: 'size' };
      const family = o.library.family(sha256);
      if (!family) return { ok: false, code: 'FONT_MISSING' };
      const chars = missingIn(family, item.text);
      if (chars.length) return { ok: false, code: 'GLYPH_MISSING', chars };
      const k = Math.min(target.width / edit.width, target.height / edit.height);
      g.save();
      try {
        const l = layout(g, item, k, family);
        const left = target.width / 2 + (item.positionX || 0) * k - l.width / 2;
        const top = target.height / 2 + (item.positionY || 0) * k - l.height / 2;
        g.setTransform(1, 0, 0, 1, 0, 0);
        const shadow = item.style.shadow;
        if (shadow) {
          // 縁取りと中の色を 1 枚にしてから、まとめて 1 回だけ影を付ける（中の色の影が縁取りに重ならないように）
          if (!layer) layer = o.createCanvas(target.width, target.height);
          layer.width = target.width; layer.height = target.height; // 大きさを入れ直すと中身も消える
          paint(layer.getContext('2d'), item, l, left, top, k);
          g.shadowColor = shadow.color; g.shadowOffsetX = shadow.offsetX * k; g.shadowOffsetY = shadow.offsetY * k; g.shadowBlur = shadow.blurPx * k;
          g.drawImage(layer, 0, 0);
        } else {
          g.shadowColor = 'transparent';
          paint(g, item, l, left, top, k);
        }
        return { ok: true, box: { x: left, y: top, width: l.width, height: l.height } };
      } finally { g.restore(); }
    },
    dispose() {
      // Safari では、参照を捨てるだけだとメモリーがすぐには空かない
      for (const c of [probe, layer]) if (c) { c.width = 0; c.height = 0; }
      probe = null; layer = null; known.clear();
    }
  };
}
