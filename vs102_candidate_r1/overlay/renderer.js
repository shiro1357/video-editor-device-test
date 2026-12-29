// 文字を描く関数。再生と書き出しの両方が、同じものを使う。
// DOM・時計・保存には触らない（文字の絵を作る canvas は、createCanvas で用意してもらう）。
//
// 位置: transform の位置は、画面の中央から、文字のかたまりの中央までのずれ（編集の画面の画素）。
// 大きさ: 描く先 ÷ 編集 の比率（縦横の小さい方。動画の収め方と同じで、中央にそろえる）。
// 絵: 描く先の大きさで 1 回だけ作り、整数の画素の位置に置く。別の大きさで作って縮めることはしない。
import { userFontOf } from '../project/v5.js';
import { decorMargin, drawWithShadow, paintBackground, paintGlyphs, shadowAt } from './decor.js';
import { CACHE_MAX_ENTRIES, CACHE_MAX_PIXELS, FONT_WEIGHT, SIZE_MAX } from './constants.js';
import { OverlayError } from './errors.js';
import { INK_OVERFLOW } from './glyph-data.js';
import { findMissingGlyphs } from './glyphs.js';
import { layoutText } from './layout.js';
import { validateTextClip } from './validate-text.js';

/**
 * @typedef {{width: number, height: number}} Size
 * @typedef {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} Context2D
 * @typedef {import('./validate-text.js').TextClip} TextClip
 */

/** @param {unknown} s @returns {s is Size} */
const isSize = s => {
  const v = /** @type {any} */ (s);
  return !!v && [v.width, v.height].every(n => Number.isSafeInteger(n) && n >= 1 && n <= SIZE_MAX);
};

/** 描く前の検査。1 つでも描けないものがあれば、何も描かずに断る。 @param {unknown} texts @returns {asserts texts is TextClip[]} */
function checkTexts(texts) {
  if (!Array.isArray(texts)) throw new OverlayError('INPUT_INVALID', '文字の並びがない');
  texts.forEach((t, index) => {
    const r = validateTextClip(t);
    if (!r.valid) throw new OverlayError('TEXT_INVALID', '描けない文字がある: ' + r.errors[0].message, { index, issues: r.errors });
    // 取り込んだフォントの文字を、同梱の字体で代わりに描かない（描くのは layer.js）
    if (userFontOf(t.style) !== null) throw new OverlayError('TEXT_INVALID', '取り込んだフォントの文字は、この部品では描けない', { index });
    const missing = findMissingGlyphs(t.text);
    if (missing.length) throw new OverlayError('GLYPH_MISSING', '同梱していない字がある（' + missing.length + ' 種類）', { index, count: missing.length });
  });
}

/**
 * 描く先の大きさでの、文字の場所。
 * @param {TextClip} clip @param {Size} target @param {Size} edit
 */
function place(clip, target, edit) {
  const k = Math.min(target.width / edit.width, target.height / edit.height);
  const layout = layoutText(clip);
  const size = clip.style.fontSizePx * k, stroke = clip.style.strokeWidthPx * k;
  const w = layout.width * size, h = layout.height * size;
  const left = Math.round(target.width / 2 + clip.transform.positionX * k - w / 2);
  const top = Math.round(target.height / 2 + clip.transform.positionY * k - h / 2);
  // 絵がはみ出す分（縁取り＋字の枠の外に出る形＋行の高さが 1 より小さいとき）。+1 はなめらかな輪郭の分
  const em = (/** @type {number} */ v) => v / 1000 * size;
  const tight = Math.max(0, (1 - clip.style.lineHeight) / 2) * size;
  const own = decorMargin(clip.style, size), shadow = shadowAt(clip.style, k), extra = own + (shadow ? shadow.reach : 0);
  const pad = (/** @type {number} */ v) => Math.ceil(stroke + em(v)) + 1 + own;
  /** 影のほかの絵が収まる四角（影のもとの絵を作るのに使う） */
  const ink = { x0: -pad(INK_OVERFLOW.left), y0: -pad(INK_OVERFLOW.top + tight / size * 1000), x1: Math.ceil(w) + pad(INK_OVERFLOW.right), y1: Math.ceil(h) + pad(INK_OVERFLOW.bottom + tight / size * 1000) };
  // 画面に見える所だけを絵にする（とても長い 1 行でも、画面より大きな絵を作らない）
  const x0 = Math.max(-Math.ceil(stroke + em(INK_OVERFLOW.left)) - 1 - extra, -left);
  const y0 = Math.max(-Math.ceil(stroke + em(INK_OVERFLOW.top) + tight) - 1 - extra, -top);
  const x1 = Math.min(Math.ceil(w + stroke + em(INK_OVERFLOW.right)) + 1 + extra, target.width - left);
  const y1 = Math.min(Math.ceil(h + stroke + em(INK_OVERFLOW.bottom) + tight) + 1 + extra, target.height - top);
  return { layout, size, stroke, shadow, ink, left, top, x0, y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * 縁取り → 中の色の順に、直接描く。(ox, oy) は、かたまりの左上（整数の画素）。
 * @param {Context2D} g @param {TextClip} clip @param {ReturnType<typeof place>} p @param {string} family @param {number} ox @param {number} oy
 * @param {(width: number, height: number) => any} createCanvas 影のもとの絵を作るときだけ使う
 */
function paint(g, clip, p, family, ox, oy, createCanvas) {
  const setup = (/** @type {any} */ c, /** @type {number} */ x, /** @type {number} */ y) => {
    c.setTransform(1, 0, 0, 1, x, y);
    c.font = FONT_WEIGHT + ' ' + p.size.toFixed(4) + 'px "' + family + '"';
    if (!c.font.includes(family)) throw new OverlayError('FONT_NOT_READY', '同梱の文字を canvas に指定できない');
    c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.direction = 'ltr';
  };
  setup(g, ox, oy);
  const at = p.layout.glyphs.map(c => /** @type {const} */ ([c.ch, c.x * p.size, c.y * p.size, c.turn && { x: c.turn.x * p.size, y: c.turn.y * p.size }]));
  paintBackground(g, clip.style, p.layout.width * p.size, p.layout.height * p.size, p.size);
  if (!p.shadow) { paintGlyphs(g, clip.style, p.stroke, p.size, at); return; }
  // 影のもとの絵は、画面の外の字の影が画面に入ることもあるので、影が届く所まで作る
  const { x, y, soft } = p.shadow, x0 = Math.max(p.ink.x0, p.x0 + Math.min(0, Math.floor(-x) - soft)), y0 = Math.max(p.ink.y0, p.y0 + Math.min(0, Math.floor(-y) - soft));
  const width = Math.min(p.ink.x1, p.x0 + p.width + Math.max(0, Math.ceil(-x) + soft)) - x0, height = Math.min(p.ink.y1, p.y0 + p.height + Math.max(0, Math.ceil(-y) + soft)) - y0;
  if (width <= 0 || height <= 0) return;
  const canvas = createCanvas(width, height), c = canvas && canvas.getContext('2d');
  if (!c) throw new OverlayError('CANVAS_UNAVAILABLE', '文字の影を作る場所を用意できない');
  try {
    setup(c, -x0, -y0);
    paintGlyphs(c, clip.style, p.stroke, p.size, at);
    drawWithShadow(g, canvas, x0, y0, p.shadow);
  } finally { canvas.width = 0; canvas.height = 0; }
}

/**
 * @param {{
 *   font: Pick<import('./font.js').TextFont, 'family'|'isReady'>,
 *   createCanvas: (width: number, height: number) => any,
 *   maxEntries?: number, maxPixels?: number
 * }} o createCanvas は、渡した大きさの新しい canvas（または OffscreenCanvas）を返す
 */
export function createTextRenderer(o) {
  const maxEntries = o.maxEntries ?? CACHE_MAX_ENTRIES, maxPixels = o.maxPixels ?? CACHE_MAX_PIXELS;
  /** 使った順（先頭が一番古い） @type {Map<string, {canvas: any, pixels: number}>} */
  const sprites = new Map();
  let pixels = 0, made = 0, reused = 0, disposed = false;

  /** @param {string} key */
  function drop(key) {
    const s = sprites.get(key);
    if (!s) return;
    sprites.delete(key); pixels -= s.pixels;
    s.canvas.width = 0; s.canvas.height = 0; // Safari では、参照を捨てるだけだとメモリーがすぐには空かない
  }
  function clear() { for (const key of [...sprites.keys()]) drop(key); }

  /** @param {TextClip} clip @param {ReturnType<typeof place>} p */
  function spriteFor(clip, p) {
    // 位置は入れない（動かしても使い回す）。画面の端で切れているときだけ、切れ方（x0・y0・幅・高さ）が変わる
    const s = clip.style;
    const key = JSON.stringify([clip.text, s.fontId, s.color, s.strokeColor, s.align, s.lineHeight, s.vertical, s.backgroundColor, s.glowColor, s.gradientColor, s.charSpacing, s.shadow, p.size, p.stroke, p.x0, p.y0, p.width, p.height]);
    const hit = sprites.get(key);
    if (hit) { sprites.delete(key); sprites.set(key, hit); reused++; return hit.canvas; }
    const need = p.width * p.height;
    while (sprites.size && (sprites.size >= maxEntries || pixels + need > maxPixels)) drop(/** @type {string} */ (sprites.keys().next().value));
    const canvas = o.createCanvas(p.width, p.height);
    const g = canvas && canvas.getContext('2d');
    if (!g) throw new OverlayError('CANVAS_UNAVAILABLE', '文字の絵を作る場所を用意できない');
    try { paint(g, clip, p, o.font.family, -p.x0, -p.y0, o.createCanvas); } catch (e) { canvas.width = 0; canvas.height = 0; throw e; }
    sprites.set(key, { canvas, pixels: need }); pixels += need; made++;
    return canvas;
  }

  return {
    /**
     * 出ている文字を、並びの順（奥 → 手前）に描く。動画の絵を描いたあとに呼ぶ。
     * 描けないものがあれば、何も描かずに OverlayError を投げる。
     * @param {Context2D} g @param {Size} target 描く先の大きさ（画素） @param {Size} edit 編集の画面の大きさ @param {readonly TextClip[]} texts
     */
    draw(g, target, edit, texts) {
      if (disposed) throw new OverlayError('DISPOSED', '片付けたあと');
      if (!isSize(target) || !isSize(edit)) throw new OverlayError('INPUT_INVALID', '大きさは 1〜' + SIZE_MAX + ' の整数');
      checkTexts(texts);
      if (!texts.length) return;
      if (!o.font.isReady()) throw new OverlayError('FONT_NOT_READY', '同梱の文字を、まだ読んでいない');
      g.save();
      try {
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.shadowColor = 'transparent';
        for (const clip of texts) {
          const p = place(clip, target, edit);
          if (p.width > 0 && p.height > 0) g.drawImage(spriteFor(clip, p), p.left + p.x0, p.top + p.y0);
        }
      } finally { g.restore(); }
    },
    /** 持っている文字の絵を捨てる（次に描くときに作り直す）。 */
    clear,
    dispose() { disposed = true; clear(); },
    getStats: () => ({ sprites: sprites.size, pixels, made, reused })
  };
}

/** 試験用: 使い回しの絵を通さずに、直接描く（draw と同じ結果になることを確かめるため）。 @param {Context2D} g @param {Size} target @param {Size} edit @param {TextClip} clip @param {string} family @param {(width: number, height: number) => any} [createCanvas] 影のある文字だけ */
export function paintDirect(g, target, edit, clip, family, createCanvas = () => null) {
  const p = place(clip, target, edit);
  g.save();
  try { paint(g, clip, p, family, p.left, p.top, createCanvas); } finally { g.restore(); }
}
