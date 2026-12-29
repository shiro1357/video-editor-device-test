// 文字を 1 字ずつ動かすアニメーション（タイプライター・フロー。VS-86）の計算。純粋な関数（DOM・時計に触らない）。再生と書き出しが同じこれを使う。
// 字の区切りは、見た目の 1 字（書記素）。濁点や、つなげて 1 つになる絵文字は、途中で切らない。
// 動きの大きさ・速さの数値は、どれも実験的な初期値。
import { TEXT_ONLY_ANIMATION_TYPES } from '../project/v5.js';
import { composeKana } from '../overlay/glyphs.js';

/** 見た目の 1 字ずつ。 @param {string} line @returns {string[]} */
export const graphemes = line => Array.from(new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(line), s => s.segment);
/** 行ごとの、見た目の 1 字の並び。 @param {string} text */
export const textLines = text => composeKana(text).split('\n').map(graphemes);

const mod = (/** @type {number} */ a, /** @type {number} */ b) => ((a % b) + b) % b;
const unit = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));

/**
 * 時刻 tUs（編集のコマの始まり）で効いている、1 字ずつの動き。無ければ空。
 * p の意味は app/gpu/animation.js と同じ（in: 進み、out: 残り、loop: 1 回の中の位置）。
 * @param {{timelineStartUs: number, timelineEndUs: number, animation?: any}} clip @param {number} tUs
 * @returns {{type: string, part: 'in'|'loop'|'out', p: number}[]}
 */
export function charParts(clip, tUs) {
  const a = clip.animation;
  if (!a) return [];
  const len = clip.timelineEndUs - clip.timelineStartUs, t = Math.max(0, Math.min(len - 1, tUs - clip.timelineStartUs));
  /** @type {{type: string, part: 'in'|'loop'|'out', p: number}[]} */
  const parts = [];
  const has = (/** @type {any} */ x) => !!x && TEXT_ONLY_ANIMATION_TYPES.includes(x.type);
  if (has(a.in) && t < a.in.durationUs) parts.push({ type: a.in.type, part: 'in', p: t / a.in.durationUs });
  if (has(a.loop)) parts.push({ type: a.loop.type, part: 'loop', p: mod(t + (a.loop.phaseUs || 0), a.loop.durationUs) / a.loop.durationUs });
  if (has(a.out) && t >= len - a.out.durationUs) parts.push({ type: a.out.type, part: 'out', p: (len - t) / a.out.durationUs });
  return parts;
}

/** 前から i 番目（全部で n 字）の見せ方。alpha は濃さの倍率、dy は字の大きさに対する下向きのずれ。 */
function one(/** @type {{type: string, part: string, p: number}} */ { type, part, p }, /** @type {number} */ i, /** @type {number} */ n) {
  if (type === 'typewriter') {
    // ループは、前の 7 割で打ち終え、残りは全部を見せる
    const shown = Math.ceil((part === 'loop' ? unit(p / 0.7) : p) * n - 1e-9);
    return { alpha: i < shown ? 1 : 0, dy: 0 };
  }
  // flow: 前の字から順に、下から浮かび上がる。ループは、波のように順に持ち上がる（位置 0 と 1 は止まった形）
  if (part === 'loop') return { alpha: 1, dy: -0.15 * Math.max(0, Math.sin(2 * Math.PI * p - Math.PI * i / n)) };
  const q = unit((p - 0.6 * i / n) / 0.4);
  return { alpha: q, dy: 0.6 * (1 - q) };
}

/**
 * 全部の字の見せ方（行をまたいで、前から数える）。
 * @param {ReturnType<typeof charParts>} parts @param {string[][]} lines
 * @returns {{alpha: number, dy: number}[][]}
 */
export function charStates(parts, lines) {
  const n = lines.reduce((sum, l) => sum + l.length, 0);
  let i = 0;
  return lines.map(line => line.map(() => {
    const index = i++;
    return parts.reduce((s, part) => { const d = one(part, index, n); return { alpha: s.alpha * d.alpha, dy: s.dy + d.dy }; }, { alpha: 1, dy: 0 });
  }));
}

/**
 * まとめて描いた文字の絵から切り出す四角と、その見せ方。単位は、文字のかたまりの中央を 0 とした画素。
 * 隣り合う字の見せ方が同じなら 1 つの四角にまとめる（打ち終わった所に、つなぎ目が出ないように）。
 * @param {{lines: string[][], states: {alpha: number, dy: number}[][], size: number, lineHeight: number, align: 'left'|'center'|'right',
 *   margin: number, gap?: number, vertical?: boolean, measure: (prefix: string) => number}} o
 *   size: 字の大きさ（画素）。margin: かたまりの外へはみ出す分（縁取りなど。画素）。measure: 行の頭からの幅（画素。最後の字の後ろの字間は入れない）。gap: 字間（画素）。切れ目は、字と字の間の真ん中
 * @returns {{x: number, y: number, width: number, height: number, alpha: number, dy: number}[]}
 */
export function charCells(o) {
  if (o.vertical) return columnCells(o);
  const widths = o.lines.map(l => o.measure(l.join(''))), width = Math.max(...widths), lineBox = o.lineHeight * o.size, height = o.lines.length * lineBox;
  const shift = { left: 0, center: 0.5, right: 1 }[o.align];
  /** @type {ReturnType<typeof charCells>} */
  const cells = [];
  o.lines.forEach((line, j) => {
    const left = -width / 2 + (width - widths[j]) * shift, top = -height / 2 + j * lineBox;
    const y = j === 0 ? top - o.margin : top, bottom = j === o.lines.length - 1 ? top + lineBox + o.margin : top + lineBox;
    let prefix = '', from = left - o.margin;
    /** @type {typeof cells[number]|null} */ let last = null;
    line.forEach((ch, k) => {
      prefix += ch;
      const to = k === line.length - 1 ? left + widths[j] + o.margin : left + o.measure(prefix) + (o.gap || 0) / 2;
      const s = o.states[j][k], x = Math.round(from), w = Math.round(to) - x;
      from = to;
      if (!(s.alpha > 0) || w <= 0) { last = null; return; }
      if (last && last.alpha === s.alpha && last.dy === s.dy * o.size) { last.width += w; return; }
      last = { x, y: Math.round(y), width: w, height: Math.round(bottom) - Math.round(y), alpha: s.alpha, dy: s.dy * o.size };
      cells.push(last);
    });
  });
  return cells;
}

/** 縦書きの字ごとの四角（列は右から左へ。measure は、列の頭からの長さ）。 @param {Parameters<typeof charCells>[0]} o @returns {ReturnType<typeof charCells>} */
function columnCells(o) {
  const lengths = o.lines.map(l => o.measure(l.join(''))), length = Math.max(...lengths), lineBox = o.lineHeight * o.size, width = o.lines.length * lineBox;
  const shift = { left: 0, center: 0.5, right: 1 }[o.align];
  /** @type {ReturnType<typeof charCells>} */
  const cells = [];
  o.lines.forEach((line, j) => {
    const top = -length / 2 + (length - lengths[j]) * shift, left = width / 2 - (j + 1) * lineBox;
    const x = j === o.lines.length - 1 ? left - o.margin : left, right = j === 0 ? left + lineBox + o.margin : left + lineBox;
    let prefix = '', from = top - o.margin;
    /** @type {typeof cells[number]|null} */ let last = null;
    line.forEach((ch, k) => {
      prefix += ch;
      const to = k === line.length - 1 ? top + lengths[j] + o.margin : top + o.measure(prefix) + (o.gap || 0) / 2;
      const s = o.states[j][k], y = Math.round(from), h = Math.round(to) - y;
      from = to;
      if (!(s.alpha > 0) || h <= 0) { last = null; return; }
      if (last && last.alpha === s.alpha && last.dy === s.dy * o.size) { last.height += h; return; }
      last = { x: Math.round(x), y, width: Math.round(right) - Math.round(x), height: h, alpha: s.alpha, dy: s.dy * o.size };
      cells.push(last);
    });
  });
  return cells;
}
