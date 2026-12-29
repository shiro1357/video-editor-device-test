// 「テキスト」の欄の見本（VS-86）: 見た目と動きを決めた文字を足す。見本を 1 回押すと、文字が 1 つ増える（「元に戻す」1 回）。
// 足すのは editor/page.js の「文字を足す」と同じ道。表示は textContent だけ。数値はどれも実験的な初期値。
// 飾り（背景の四角・光・色の移り変わり）は、選んでいる文字の欄で付け外し・色を変えられる。
import { DEFAULT_TEXT_STYLE } from '../project/text-rules.js';
import { createTextFont } from '../overlay/font.js';
import { paintBackground, paintGlyphs } from '../overlay/decor.js';
import { shadowColorOf } from '../project/text-details.js';
import { chipFilter } from './template-chips.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

/**
 * size は短い辺が 1080 の画面での字の大きさ、x・y は画面の中央からのずれ（画面の幅・高さに対する割合）。
 * @typedef {{id: string, name: string, size: number, x?: number, y?: number, style?: Record<string, any>, animation?: Record<string, any>}} Preset
 */
const anim = (/** @type {string} */ type, /** @type {number} */ sec) => ({ type, durationUs: sec * 1e6 });
/** @type {[string, Preset[]][]} */
export const GROUPS = [
  ['通常', [
    { id: 'title', name: '見出し', size: 130 },
    { id: 'subtitle', name: '字幕', size: 64, y: 0.36 },
    { id: 'name', name: 'ネームテロップ', size: 56, x: -0.24, y: 0.28, style: { align: 'left', color: '#ffe14d' } },
    { id: 'outline', name: '縁取り', size: 96, style: { strokeWidthPx: 14 } }
  ]],
  ['アニメーションテキスト', [
    { id: 'typewriter', name: 'タイプライター', size: 80, animation: { in: anim('typewriter', 1.5) } },
    { id: 'slide', name: 'スライド', size: 80, animation: { in: anim('slide-up', 0.5), out: anim('slide-up', 0.5) } },
    { id: 'bounce', name: 'バウンス', size: 80, animation: { in: anim('bounce', 0.8) } },
    { id: 'flow', name: 'フロー', size: 80, animation: { in: anim('flow', 1), out: anim('flow', 0.5) } },
    { id: 'wiggle', name: 'ウィグル', size: 80, animation: { loop: anim('wiggle', 1) } }
  ]],
  ['デザイン', [
    { id: 'intro', name: 'イントロ', size: 150, style: { color: '#ffffff', strokeWidthPx: 8 }, animation: { in: anim('zoom', 0.8), out: anim('fade', 0.5) } },
    { id: 'boxed', name: '背景付き', size: 72, y: 0.34, style: { strokeWidthPx: 0, backgroundColor: '#1f4fd8' } },
    { id: 'neon', name: 'ネオン', size: 110, style: { color: '#ffffff', strokeColor: '#ff2fd0', strokeWidthPx: 3, glowColor: '#ff2fd0' } },
    { id: 'metal', name: 'メタル', size: 130, style: { color: '#f5f7fa', strokeColor: '#2b2f36', strokeWidthPx: 6, gradientColor: '#6f7a89' } },
    { id: 'gold', name: 'ゴールド', size: 130, style: { color: '#ffe680', strokeColor: '#6b4a00', strokeWidthPx: 8, gradientColor: '#d99a00' } },
    { id: 'pop', name: 'ポップ', size: 120, style: { color: '#ff3b81', strokeColor: '#ffffff', strokeWidthPx: 16, shadow: { color: '#000000', opacity: 0.4, offsetX: 6, offsetY: 8, blurPx: 0 } } },
    { id: 'manga', name: 'まんが', size: 130, style: { color: '#111111', strokeColor: '#ffffff', strokeWidthPx: 16, charSpacing: -0.03 } },
    { id: 'shadowed', name: '影つき', size: 100, style: { strokeWidthPx: 0, shadow: { color: '#000000', opacity: 0.7, offsetX: 5, offsetY: 6, blurPx: 10 } } },
    { id: 'retro', name: 'レトロ', size: 110, style: { color: '#f6d9a0', strokeColor: '#8a3b12', strokeWidthPx: 7, shadow: { color: '#3b1d0a', opacity: 1, offsetX: 8, offsetY: 8, blurPx: 0 } } },
    { id: 'aqua', name: '水色グラデ', size: 120, style: { color: '#e8fbff', strokeColor: '#0a5c99', strokeWidthPx: 7, gradientColor: '#3fb8ff' } },
    { id: 'sunset', name: '夕焼け', size: 120, style: { color: '#ffe14d', strokeColor: '#7a1230', strokeWidthPx: 7, gradientColor: '#ff4f6d' } },
    { id: 'cinema', name: '映画の字', size: 58, y: 0.38, style: { strokeWidthPx: 0, charSpacing: 0.15, shadow: { color: '#000000', opacity: 0.9, offsetX: 0, offsetY: 2, blurPx: 8 } }, animation: { in: anim('fade', 0.6), out: anim('fade', 0.6) } }
  ]],
  ['テロップ', [
    { id: 'news', name: 'ニュース', size: 56, y: 0.36, style: { strokeWidthPx: 0, backgroundColor: '#b3121f' }, animation: { in: anim('slide-right', 0.4) } },
    { id: 'blackband', name: '黒い帯', size: 56, y: 0.38, style: { strokeWidthPx: 0, backgroundColor: '#000000' } },
    { id: 'whiteband', name: '白い札', size: 60, y: 0.3, style: { color: '#14213d', strokeWidthPx: 0, backgroundColor: '#ffffff' } },
    { id: 'variety', name: 'バラエティ', size: 96, y: 0.3, style: { color: '#ffe14d', strokeColor: '#d7191c', strokeWidthPx: 14, shadow: { color: '#000000', opacity: 0.5, offsetX: 4, offsetY: 6, blurPx: 2 } }, animation: { in: anim('bounce', 0.6) } },
    { id: 'warning', name: '注意', size: 80, style: { color: '#111111', strokeWidthPx: 0, backgroundColor: '#ffd60a' }, animation: { loop: anim('pulse', 1) } },
    { id: 'place', name: '場所の表示', size: 46, x: -0.3, y: -0.36, style: { align: 'left', strokeWidthPx: 0, backgroundColor: '#14213d' }, animation: { in: anim('fade', 0.5) } },
    { id: 'whisper', name: 'つぶやき', size: 48, y: 0.2, style: { color: '#dfe3ea', strokeColor: '#3a3f4b', strokeWidthPx: 4 }, animation: { in: anim('fade', 0.8), loop: anim('float', 2) } }
  ]]
];

/** 画面の大きさに合わせた、足すときの値。 @param {Preset} p @returns {(size: {width: number, height: number}) => any} */
export const presetValues = p => size => {
  const k = Math.min(size.width, size.height) / 1080, style = { ...p.style };
  style.fontSizePx = Math.max(8, Math.min(1000, Math.round(p.size * k)));
  // 縁取りの太さは、指定が無ければ初めの見た目の割合
  style.strokeWidthPx = Math.min(100, Math.round((style.strokeWidthPx ?? DEFAULT_TEXT_STYLE.strokeWidthPx * p.size / DEFAULT_TEXT_STYLE.fontSizePx) * k));
  return { style, transform: { positionX: Math.round((p.x || 0) * size.width), positionY: Math.round((p.y || 0) * size.height) }, ...(p.animation ? { animation: p.animation } : {}) };
};

const root = $('textPresets');
const buttons = [];
/** @type {{canvas: HTMLCanvasElement, preset: Preset}[]} */
const pictures = [];
const groups = GROUPS.map(([title, list]) => {
  const box = document.createElement('div'), h = document.createElement('h3'), grid = document.createElement('div');
  h.textContent = title; grid.className = 'tp-grid'; grid.setAttribute('role', 'group'); grid.setAttribute('aria-label', title);
  for (const p of list) {
    const b = document.createElement('button'), canvas = document.createElement('canvas'), name = document.createElement('span');
    b.type = 'button'; b.className = 'btn tp-card'; b.id = 'textPreset-' + p.id; b.disabled = true;
    canvas.width = 240; canvas.height = 124; canvas.setAttribute('aria-hidden', 'true');
    name.textContent = p.name;
    b.append(canvas, name);
    b.addEventListener('click', () => /** @type {any} */ (window).__editorV5.addText(presetValues(p)));
    grid.append(b); buttons.push(b); pictures.push({ canvas, preset: p });
  }
  box.append(h, grid);
  return { title, box };
});
root.append(chipFilter('textChip', groups.map(g => g.title), title => { for (const g of groups) g.box.hidden = !!title && g.title !== title; }), ...groups.map(g => g.box));

/** カードの絵: 足すときと同じ色・縁・飾り・影で、端末の中で描く。 @param {HTMLCanvasElement} canvas @param {Preset} p @param {string} family */
function paint(canvas, p, family) {
  const g = canvas.getContext('2d');
  if (!g) return;
  const style = { ...DEFAULT_TEXT_STYLE, ...p.style }, size = 56, text = 'あア';
  const stroke = (p.style?.strokeWidthPx ?? DEFAULT_TEXT_STYLE.strokeWidthPx * p.size / DEFAULT_TEXT_STYLE.fontSizePx) * size / p.size;
  g.font = '700 ' + size + 'px "' + family + '", sans-serif';
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  const width = g.measureText(text).width;
  g.save();
  g.translate((canvas.width - width) / 2, (canvas.height - size * 1.2) / 2);
  paintBackground(g, style, width, size * 1.2, size);
  if (style.shadow) {
    const k = size / p.size;
    g.shadowColor = shadowColorOf(style.shadow); g.shadowOffsetX = style.shadow.offsetX * k; g.shadowOffsetY = style.shadow.offsetY * k; g.shadowBlur = style.shadow.blurPx * k;
  }
  paintGlyphs(g, style, stroke, size, [[text, 0, size * 0.96]]);
  g.restore();
}
// 絵は、「テキスト」の欄を初めて開いたときに描く（同梱の字体も、そのときに読む）
const drawer = $('below');
const watch = new MutationObserver(() => {
  if (drawer.dataset.view !== 'text') return;
  watch.disconnect();
  const font = createTextFont({ FontFace: window.FontFace, fonts: document.fonts });
  void font.load().then(r => { for (const x of pictures) paint(x.canvas, x.preset, r.ok ? font.family : 'sans-serif'); });
});
watch.observe(drawer, { attributes: true, attributeFilter: ['data-view'] });

// 押せるかどうかは、「文字を足す」と同じ
const add = $('textAddBtn');
const follow = () => { for (const b of buttons) b.disabled = add.disabled; };
new MutationObserver(follow).observe(add, { attributes: true, attributeFilter: ['disabled'] });
follow();

// 選んでいる文字の欄から、入り・出・くり返しと長さを直す欄（エフェクトの欄のアニメーション）を開く
const motion = document.createElement('button');
motion.type = 'button'; motion.className = 'btn'; motion.id = 'textMotionBtn'; motion.textContent = '動きを直す';
// 押したら右の「イン」を開くのは、props-panel.js（この部品が props-panel.js を読み込むと、欄がそろう前に並べてしまう）
$('textDeleteBtn').before(motion);

// 飾りの付け外しと色（選んでいる文字の欄）。1 回の操作が「元に戻す」1 回
const selected = () => /** @type {any} */ (window).__editorPage.get()?.session.selectedText()?.clip || null;
/** @param {Record<string, string|null>} style */
const setStyle = style => { const c = selected(); if (c) void /** @type {any} */ (window).__editorV5.apply('setTextClip', { clipId: c.id, style }); };
const decor = document.createElement('span');
decor.className = 'text-group tp-decor'; decor.setAttribute('role', 'group'); decor.setAttribute('aria-label', '飾り');
const items = [['backgroundColor', '背景', '#1f4fd8'], ['glowColor', '光', '#ff2fd0'], ['gradientColor', '色の移り変わり', '#6f7a89']].map(([key, label, start]) => {
  const toggle = document.createElement('button'), color = document.createElement('input');
  toggle.type = 'button'; toggle.className = 'btn'; toggle.id = 'textDecor-' + key; toggle.textContent = label; toggle.setAttribute('aria-pressed', 'false');
  toggle.addEventListener('click', () => setStyle({ [key]: selected()?.style[key] ? null : color.value }));
  color.type = 'color'; color.className = 'tp-color'; color.id = 'textDecorColor-' + key; color.value = start; color.setAttribute('aria-label', label + 'の色');
  color.addEventListener('change', () => setStyle({ [key]: color.value }));
  decor.append(toggle, color);
  return { key, toggle, color };
});
motion.before(decor);
let drawn = /** @type {any} */ (null);
(function tick() {
  requestAnimationFrame(tick);
  const clip = $('textPanel').hidden ? null : selected();
  if (clip === drawn) return;
  drawn = clip;
  for (const { key, toggle, color } of items) {
    const value = clip?.style[key];
    toggle.setAttribute('aria-pressed', String(!!value));
    color.hidden = !value;
    if (value) color.value = value.toLowerCase();
  }
})();
