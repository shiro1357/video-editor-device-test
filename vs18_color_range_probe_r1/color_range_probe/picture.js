// 見本の絵。canvas の 2D だけで描く（1920×1080）。色はすべて sRGB の 0〜255。
import { FRAMES, HEIGHT, WIDTH } from './core.js';

/** @typedef {{group: string, x: number, y: number, w: number, h: number, rgb: number[]}} Patch */
const gray = (/** @type {number} */ v) => [v, v, v];
/** 地の帯。黒と白の帯の中に、見分けの四角が 4 つずつある。 @type {readonly Patch[]} */
export const BANDS = Object.freeze([
  { group: 'top', x: 0, y: 0, w: WIDTH, h: 270, rgb: gray(96) },
  { group: 'black', x: 0, y: 270, w: WIDTH, h: 290, rgb: gray(0) },
  { group: 'middle', x: 0, y: 560, w: WIDTH, h: 210, rgb: gray(128) },
  { group: 'white', x: 0, y: 770, w: WIDTH, h: 310, rgb: gray(255) }
]);
/**
 * 限定レンジの印が無視されると 16 以下は 0 に、235 以上は 255 になる。四角の値はすべてその内側なので、つぶれると地と同じになる。
 */
export const DARK = Object.freeze([10, 12, 14, 16]), LIGHT = Object.freeze([245, 243, 241, 239]), STEPS = Object.freeze([48, 80, 112, 144, 176, 208]);
const COLORS = [['skin', [224, 172, 140]], ['red', [200, 40, 40]], ['green', [40, 160, 60]], ['blue', [40, 70, 200]]];
/** @type {readonly Patch[]} */
export const PATCHES = Object.freeze([
  ...STEPS.map((v, i) => ({ group: 'gray', x: 480 + i * 230, y: 30, w: 230, h: 190, rgb: gray(v) })),
  ...DARK.map((v, i) => ({ group: 'dark', x: 200 + i * 420, y: 320, w: 260, h: 190, rgb: gray(v) })),
  ...COLORS.map(([group, rgb], i) => ({ group: /** @type {string} */ (group), x: 60 + i * 460, y: 580, w: 420, h: 170, rgb: /** @type {number[]} */ (rgb) })),
  ...LIGHT.map((v, i) => ({ group: 'light', x: 200 + i * 420, y: 820, w: 260, h: 190, rgb: gray(v) }))
]);
/** 色を測る所: 板の真ん中と、黒・白の帯の地（四角の間）。 @type {readonly {name: string, x: number, y: number, rgb: number[]}[]} */
export const POINTS = Object.freeze([
  { name: 'black', x: 540, y: 415, rgb: gray(0) }, { name: 'white', x: 540, y: 915, rgb: gray(255) },
  ...PATCHES.map(p => ({ name: ['gray', 'dark', 'light'].includes(p.group) ? p.group + '-' + p.rgb[0] : p.group, x: p.x + p.w / 2, y: p.y + p.h / 2, rgb: p.rgb }))
]);
/** 1 か所で平均する四角の一辺（画素）。 */
export const POINT_SIZE = 40;

/** @param {any} g 2D の文脈 @param {string} letter 左上の大きな字 @param {number} frame コマの番号（上の細い棒が伸びる。動いているかを見るため） */
export function drawPicture(g, letter, frame) {
  const fill = (/** @type {number[]} */ c, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => { g.fillStyle = 'rgb(' + c.join(',') + ')'; g.fillRect(x, y, w, h); };
  for (const p of [...BANDS, ...PATCHES]) fill(p.rgb, p.x, p.y, p.w, p.h);
  fill(gray(230), 480, 236, Math.round(1380 * (frame + 1) / FRAMES), 16);
  g.fillStyle = 'rgb(255,255,255)'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.font = 'bold ' + (letter.length > 1 ? 150 : 250) + 'px system-ui, sans-serif';
  g.fillText(letter, 240, HEIGHT / 8 + 5);
}
