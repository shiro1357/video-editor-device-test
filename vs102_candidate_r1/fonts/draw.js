// 取り込んだフォントで文字（縁取り・影・字間・行間・そろえ）を canvas に描く。DOM・時計・保存には触らない。
// 位置は app/overlay と同じ: positionX・Y は、画面の中央から文字のかたまりの中央までのずれ（編集の画面の画素）。
// 自動では折り返さない。フォントが無いとき・フォントに無い字があるときは、何も描かずに理由を返す（端末の字で代わりをしない）。
// 字間と影の値は、編集データ（番号 10）の charSpacing・shadow を drawStyle で直したもの。範囲はどれも「実験的な初期値」。実機では未確認。
import { drawWithShadow, paintBackground, paintGlyphs } from '../overlay/decor.js';
import { shadowColorOf } from '../project/text-details.js';
import { isTurned, uprightShift } from '../overlay/vertical.js';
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
 *   vertical?: true, letterSpacingPx?: number, shadow?: {color: string, offsetX: number, offsetY: number, blurPx: number}|null}} DrawStyle
 * @typedef {{text: string, style: DrawStyle, positionX?: number, positionY?: number}} DrawText
 */

/** 字間（字の大きさに対する倍率）と影を、取り込みフォントの描く部品の形にする。 @param {any} s */
export function drawStyle(s) {
  if (!s.charSpacing && !s.shadow) return s;
  const { charSpacing, shadow, ...rest } = s;
  return { ...rest, ...(charSpacing ? { letterSpacingPx: charSpacing * s.fontSizePx } : {}), ...(shadow ? { shadow: { color: shadowColorOf(shadow), offsetX: shadow.offsetX, offsetY: shadow.offsetY, blurPx: shadow.blurPx } } : {}) };
}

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
    if (s.vertical) return layoutColumns(g, item, font, size, spacing, ascent, descent);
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

  /** 縦書き: 全角は立てて 1 字ぶん、半角などは寝かせて幅ぶん。列は右から左へ。 @param {any} g @param {DrawText} item @param {string} font @param {number} size @param {number} spacing @param {number} ascent @param {number} descent */
  function layoutColumns(g, item, font, size, spacing, ascent, descent) {
    const s = item.style, lineBox = s.lineHeight * size;
    const lines = item.text.split('\n').map(line => {
      let y = 0;
      const parts = graphemes(line).map(ch => {
        const turned = isTurned(ch), adv = g.measureText(ch).width, step = turned ? adv : size, at = y;
        y += step + spacing;
        return { ch, x: 0, at, adv, step, turned };
      });
      return { parts, width: parts.length ? y - spacing : 0 };
    });
    // 縦書きでは、width は列の並びの幅、height は一番長い列の長さ。各列の width は、その列の長さ
    return { font, size, ascent, descent, lines, width: lines.length * lineBox, lineBox, height: Math.max(...lines.map(l => l.width)), vertical: true };
  }

  /** @param {any} g @param {DrawText} item @param {ReturnType<typeof layout>} l @param {number} left @param {number} top */
  function paintBox(g, item, l, left, top) {
    if (!item.style.backgroundColor) return;
    g.save(); g.translate(left, top); paintBackground(g, item.style, l.width, l.height, l.size); g.restore();
  }
  /** @param {any} g @param {DrawText} item @param {ReturnType<typeof layout>} l @param {number} left @param {number} top @param {number} k */
  function paint(g, item, l, left, top, k) {
    const s = item.style;
    setFont(g, l.font);
    const at = l.lines.flatMap((line, i) => {
      if (l.vertical) {
        const centre = left + l.width - (i + 0.5) * l.lineBox, from = top + (l.height - line.width) * SHIFT[s.align];
        return line.parts.map((/** @type {any} */ p) => {
          if (p.turned) return /** @type {const} */ ([p.ch, -p.adv / 2, (l.ascent - l.descent) / 2, { x: centre, y: from + p.at + p.step / 2 }]);
          const d = uprightShift(p.ch);
          return /** @type {const} */ ([p.ch, centre - p.adv / 2 + d.x * l.size, from + p.at + (l.size - l.ascent - l.descent) / 2 + l.ascent + d.y * l.size]);
        });
      }
      const x = left + (l.width - line.width) * SHIFT[s.align];
      const y = top + i * l.lineBox + (l.lineBox - l.ascent - l.descent) / 2 + l.ascent;
      return line.parts.map(p => /** @type {const} */ ([p.ch, x + p.x, y]));
    });
    paintGlyphs(g, s, s.strokeWidthPx * k, l.size, at);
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
        g.shadowColor = 'transparent';
        paintBox(g, item, l, left, top);
        if (shadow) {
          // 縁取りと中の色を 1 枚にしてから、まとめて 1 回だけ影を付ける（中の色の影が縁取りに重ならないように）
          // 画面の外の字の影が画面に入ることもあるので、影が届く所まで作る
          const x = shadow.offsetX * k, y = shadow.offsetY * k, blur = shadow.blurPx * k, soft = Math.ceil(blur * 1.5) + 1;
          const x0 = Math.min(0, Math.floor(-x) - soft), y0 = Math.min(0, Math.floor(-y) - soft);
          const width = target.width + Math.max(0, Math.ceil(-x) + soft) - x0, height = target.height + Math.max(0, Math.ceil(-y) + soft) - y0;
          if (!layer) layer = o.createCanvas(width, height);
          layer.width = width; layer.height = height; // 大きさを入れ直すと中身も消える
          paint(layer.getContext('2d'), item, l, left - x0, top - y0, k);
          drawWithShadow(g, layer, x0, y0, { color: shadow.color, x, y, blur });
        } else paint(g, item, l, left, top, k);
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
