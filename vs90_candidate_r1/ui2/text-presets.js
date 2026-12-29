// 「テキスト」の欄の見本（VS-86）: 見た目と動きを決めた文字を足す。見本を 1 回押すと、文字が 1 つ増える（「元に戻す」1 回）。
// 足すのは editor/page.js の「文字を足す」と同じ道。表示は textContent だけ。数値はどれも実験的な初期値。
// 飾り（背景の四角・光・色の移り変わり）は、選んでいる文字の欄で付け外し・色を変えられる。
import { DEFAULT_TEXT_STYLE } from '../project/text-rules.js';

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
    { id: 'metal', name: 'メタル', size: 130, style: { color: '#f5f7fa', strokeColor: '#2b2f36', strokeWidthPx: 6, gradientColor: '#6f7a89' } }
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
for (const [title, list] of GROUPS) {
  const h = document.createElement('h3'), grid = document.createElement('div');
  h.textContent = title; grid.className = 'tp-grid'; grid.setAttribute('role', 'group'); grid.setAttribute('aria-label', title);
  for (const p of list) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn tp-card'; b.id = 'textPreset-' + p.id; b.textContent = p.name; b.disabled = true;
    b.addEventListener('click', () => /** @type {any} */ (window).__editorV5.addText(presetValues(p)));
    grid.append(b); buttons.push(b);
  }
  root.append(h, grid);
}

// 押せるかどうかは、「文字を足す」と同じ
const add = $('textAddBtn');
const follow = () => { for (const b of buttons) b.disabled = add.disabled; };
new MutationObserver(follow).observe(add, { attributes: true, attributeFilter: ['disabled'] });
follow();

// 選んでいる文字の欄から、入り・出・くり返しと長さを直す欄（エフェクトの欄のアニメーション）を開く
const motion = document.createElement('button');
motion.type = 'button'; motion.className = 'btn'; motion.id = 'textMotionBtn'; motion.textContent = '動きを直す';
motion.addEventListener('click', () => {
  if ($('below').dataset.view !== 'effect') /** @type {any} */ (document.querySelector('[data-open="effect"]')).click();
});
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
