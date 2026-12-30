// 「トランジション」と「エフェクト」の欄（VS-68）。番号 5 の見た目のうち、描けるのに画面が無かったものを選べるようにする。描くのは app/gpu（VS-64 でつないだ）。
// 編集は window.__editorV5.apply（COMMANDS_V5）の命令を 1 つ呼ぶだけ。だから、1 回の操作が「元に戻す」1 回。表示は textContent だけ。
// 「エフェクト」のつまみは、右の欄の一覧（props-panel.js）へ移して出す。左の「エフェクト」には、右の項目を開くボタンを置く。
// WebGL2 が使えるかは、この欄を開いたときに 1 回だけ、絵を描かずに確かめる（起動しただけでは何も試さない）。
// 数値（つまみの範囲・初めの値）は、どれも実験的な初期値で、ユーザーの承認済みの値ではない。
import { V11_ANIMATIONS } from '../project/keyframe-loop.js';
import { selectedOverlayVideo } from './keyframes.js';
import { ANIMATION_TYPES, BLEND_MODES, MASK_SHAPES, TEXT_ONLY_ANIMATION_TYPES, TRANSITION_TYPES } from '../project/v5.js';
import { CROSSFADE_US } from '../project/crossfade.js';
import { messageFor } from '../editor/messages.js';
import { createSlider } from './slider.js';
import { createLinkPair } from './link-pair.js';
import { card, cardRow, cardsOf } from './cards.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage.get();
const drawer = $('below'), work = $('work');
const say = (/** @type {string} */ text) => /** @type {any} */ (window).__editorTracks.say(text);

const TRANSITION_NAMES = { mix: '混ぜる', 'fade-black': '暗転', 'fade-white': '白く', 'slide-left': '左へ押す', 'slide-right': '右へ押す', 'slide-up': '上へ押す', 'slide-down': '下へ押す', zoom: 'ズーム' };
const ANIMATION_NAMES = { fade: 'フェード', 'slide-left': '左へ', 'slide-right': '右へ', 'slide-up': '上へ', 'slide-down': '下へ', zoom: 'ズーム', bounce: 'はねる', wiggle: 'ゆれる', pulse: '脈打つ', spin: '回る', typewriter: 'タイプライター', flow: 'フロー', float: 'フロート', pop: 'ポップ' };
const BLEND_NAMES = { normal: '通常', darken: '比較（暗）', multiply: '乗算', 'color-burn': '焼き込み', lighten: '比較（明）', screen: 'スクリーン', overlay: 'オーバーレイ', 'soft-light': 'ソフトライト', 'hard-light': 'ハードライト', difference: '差' };
const MASK_NAMES = { rectangle: '四角', ellipse: '楕円', triangle: '三角', diamond: 'ひし形', star: '星', heart: 'ハート' };
/** 図形マスクを初めて付けるときの大きさ（画面いっぱいだと変化が見えないので、少し小さく） */
const MASK_START = { width: 0.8, height: 0.8 };
const CHROMA_START = { color: '#00ff00', strength: 0.5, softness: 0.25 };
const PARTS = [['in', '開始', 500000], ['loop', 'ループ', 1000000], ['out', '終了', 500000]];

/** @param {string} tag @param {string} [className] @param {string} [text] */
function el(tag, className, text) {
  const e = /** @type {any} */ (document.createElement(tag));
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
/** @param {string} id @param {string} text @param {() => void} onClick @param {string} [className] */
function button(id, text, onClick, className = 'btn') {
  const b = el('button', className, text);
  b.type = 'button'; b.id = id;
  b.addEventListener('click', onClick);
  return b;
}
/** @param {string} id @param {string} label @param {[string, string][]} options @param {(v: string) => void} onChange */
function select(id, label, options, onChange) {
  const row = el('label', 'fx-select'), s = el('select');
  s.id = id;
  for (const [value, text] of options) { const o = el('option', '', text); o.value = value; s.append(o); }
  s.addEventListener('change', () => onChange(s.value));
  row.append(el('span', '', label), s);
  return { row, el: s };
}
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };

// ---- 対象 ----
/** 選んでいるもの: 場面・重ねた写真・重ねた動画・文字。 @returns {{kind: 'scene'|'photo'|'video'|'text', clip: any, name: string}|null} */
function target() {
  const e = edit();
  if (!e) return null;
  const s = e.session, scene = s.selected(), photo = s.selectedPhoto(), text = s.selectedText();
  if (scene) return { kind: 'scene', clip: scene, name: '場面 ' + (s.clips.indexOf(scene) + 1) };
  if (photo) return { kind: 'photo', clip: photo.clip, name: '写真 ' + (s.photos.indexOf(photo) + 1) };
  if (text) return { kind: 'text', clip: text.clip, name: '文字' };
  const video = selectedOverlayVideo(s);
  return video ? { kind: 'video', clip: video, name: '重ねた動画' } : null;
}

/** @param {string} name @param {any} input */
function apply(name, input) {
  void v5().apply(name, input).then(() => { drawn = ''; });
}
/** @param {Record<string, any>} look */
const setLook = look => { const t = target(); if (t && t.kind !== 'text') apply('setLook', { clipId: t.clip.id, look }); };

// ---- WebGL2 ----
let gl2 = /** @type {boolean|null} */ (null);
/** 使えるか。欄を開いて初めて呼ぶ。作った出口は、すぐ手放す。 */
function webgl2() {
  if (gl2 === null) {
    try {
      const g = document.createElement('canvas').getContext('webgl2');
      gl2 = !!g;
      g?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (_) { gl2 = false; }
  }
  return gl2;
}

// ---- トランジション ----
const transitionRoot = $('fxTransition');
const tNote = el('p', 'muted'), tGl = el('p', 'warn');
tNote.id = 'fxTransitionNote'; tGl.id = 'fxTransitionGl';
/** 見出しの分け方はモックと同じ。残り（回転・スライド・グリッチ・光）は more-effects.js が下に足す */
const [plainCards, motionCards] = ['通常', 'モーション'].map(label => {
  const row = el('div', 'fx-cards');
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
  return row;
});
/** 切り替えを足すときの長さ（まだ無い場面の欄に入れた長さ） */
let pendingUs = CROSSFADE_US;
/** @param {string} type '' は「なし」 */
function chooseTransition(type) {
  const t = target();
  if (!t || t.kind !== 'scene' || edit().session.clips.indexOf(t.clip) < 1) { say('2 つ目より後の場面を選ぶか、このカードをその場面までドラッグしてください。'); return; }
  const has = t.clip.crossfadeInUs > 0;
  if (!type) { if (has) apply('setTransition', { clipId: t.clip.id, remove: true }); return; }
  const name = type === 'mix' ? null : type; // 「混ぜる」は名前を書かない（今の混ぜ合わせと同じ）
  if (has && (t.clip.transitionType || null) === name) return;
  apply('setTransition', { clipId: t.clip.id, type: name, ...(has ? {} : { durationUs: pendingUs }) });
}
for (const type of ['', ...TRANSITION_TYPES]) {
  const b = button('fxT-' + (type || 'none'), '', () => chooseTransition(type), 'fx-card');
  b.setAttribute('aria-pressed', 'false');
  const icon = el('span', 'fx-icon fx-icon-' + (type || 'none'));
  icon.setAttribute('aria-hidden', 'true');
  icon.append(el('i'), el('i'));
  b.append(icon, el('span', '', type ? TRANSITION_NAMES[/** @type {keyof typeof TRANSITION_NAMES} */ (type)] : 'なし'));
  (type.startsWith('slide') || type === 'zoom' ? motionCards : plainCards).append(b);
}
const tLength = createSlider(document, { id: 'fxTransitionSec', label: '長さ', min: 0.1, max: 3, step: 0.1, unit: '秒', def: CROSSFADE_US / 1e6, onCommit: v => {
  const t = target();
  if (!t || t.kind !== 'scene') return;
  pendingUs = Math.round(v * 1e6);
  if (t.clip.crossfadeInUs > 0) apply('setTransition', { clipId: t.clip.id, durationUs: pendingUs });
} });
transitionRoot.append(tNote, tGl, tLength.el, el('h3', '', '通常'), plainCards, el('h3', '', 'モーション'), motionCards);

// ---- アニメーション ----
const effectRoot = $('fxEffect');
const eNote = el('p', 'muted'), eGl = el('p', 'warn');
eNote.id = 'fxEffectNote'; eGl.id = 'fxEffectGl';
const animBox = el('div'), lookBox = el('div');
animBox.id = 'fxAnimation'; lookBox.id = 'fxLook';
effectRoot.append(eNote, eGl, animBox, lookBox); // eGl・animBox・lookBox の中身は、props-panel.js が右の欄へ移す
animBox.append(el('h3', '', 'アニメーション'));

/** @param {'in'|'loop'|'out'} part @param {{type: string, durationUs: number, phaseUs?: number}|null} value */
function setAnimation(part, value) {
  const t = target();
  if (t) apply('setAnimation', { clipId: t.clip.id, [part]: value });
}
const animations = PARTS.map(([key, label, startUs]) => {
  const part = /** @type {'in'|'loop'|'out'} */ (key), box = el('div', 'fx-anim');
  const type = select('fxAnim-' + part, /** @type {string} */ (label), [['', 'なし'], ...[...ANIMATION_TYPES, ...Object.keys(V11_ANIMATIONS).filter(v => V11_ANIMATIONS[v] === part)].map(v => /** @type {[string, string]} */ ([v, ANIMATION_NAMES[/** @type {keyof typeof ANIMATION_NAMES} */ (v)]]))], v => {
    const t = target();
    if (!t) return;
    const a = t.clip.animation || {}, old = a[part];
    if (!v) { if (old) setAnimation(part, null); return; }
    const lengthUs = t.clip.timelineEndUs - t.clip.timelineStartUs, other = part === 'in' ? a.out : part === 'out' ? a.in : null;
    // 始まりと終わりは、合わせてクリップの長さまで。初めの長さは、空きに収める（空きが無ければ、そのまま送って断られた理由を出す）
    const room = part === 'loop' ? Infinity : lengthUs - (other ? other.durationUs : 0);
    const durationUs = old ? old.durationUs : room > 0 ? Math.min(/** @type {number} */ (startUs), room) : /** @type {number} */ (startUs);
    setAnimation(part, { type: v, durationUs, ...(old?.phaseUs ? { phaseUs: old.phaseUs } : {}) });
  });
  const length = createSlider(document, { id: 'fxAnimSec-' + part, label: label + (part === 'loop' ? '（1 回）の長さ' : 'の長さ'), min: 0.1, max: part === 'loop' ? 10 : 5, step: 0.1, unit: '秒', def: /** @type {number} */ (startUs) / 1e6, onCommit: v => {
    const t = target(), old = t && t.clip.animation?.[part];
    if (!old) return;
    const durationUs = Math.round(v * 1e6), phaseUs = old.phaseUs ? old.phaseUs % durationUs : 0;
    setAnimation(part, { type: old.type, durationUs, ...(phaseUs ? { phaseUs } : {}) });
  } });
  const cards = cardsOf(type.el, /** @type {string} */ (label) + 'の動き', value => ({ icon: value || 'none' }));
  type.row.classList.add('cd-box');
  type.row.firstChild.hidden = true; // 名前は折りたたみの見出しにある
  const choice = el('div', 'cd-box');
  choice.append(type.el, cards.row);
  box.append(choice, length.el);
  animBox.append(box);
  return { part, type: type.el, cards, length, startUs: /** @type {number} */ (startUs) };
});

// ---- エフェクト ----
/** @type {ReturnType<typeof createSlider>[]} */
const sliders = [];
/** @param {any} box @param {Omit<Parameters<typeof createSlider>[1], 'onCommit'>} o @param {(v: number) => void} onCommit */
function slider(box, o, onCommit) {
  const s = createSlider(document, { ...o, onCommit });
  box.append(s.el);
  sliders.push(s);
  return s;
}
lookBox.append(el('h3', '', 'クロマキー（背景の色を抜く）'));
/** 背景除去: 「なし」・緑・青・色を指定。抜く色の初めの値は実験的な初期値 */
const KEY_COLORS = { green: CHROMA_START.color, blue: '#0000ff' };
/** @param {string|null} color null は「なし」 */
function chooseKey(color) {
  const t = target();
  if (!t || t.kind === 'text') return;
  const old = t.clip.look?.chromaKey;
  if (color === null) { if (old) setLook({ chromaKey: null }); return; }
  if (old?.color?.toLowerCase() !== color) setLook({ chromaKey: old ? { color } : { ...CHROMA_START, color } });
}
const keyCards = {
  none: card(document, 'fxKey-none', 'なし', { icon: 'none' }, () => chooseKey(null)),
  green: card(document, 'fxKey-green', 'グリーンバック', { icon: 'screen' }, () => chooseKey(KEY_COLORS.green)),
  blue: card(document, 'fxKey-blue', 'ブルーバック', { icon: 'screen' }, () => chooseKey(KEY_COLORS.blue)),
  custom: card(document, 'fxKey-custom', 'カラー指定', { icon: 'dropper' }, () => {
    const t = target();
    if (!t || t.kind === 'text') return;
    if (!t.clip.look?.chromaKey) setLook({ chromaKey: CHROMA_START });
    chromaColor.click(); // 色を選ぶ画面を出す
  })
};
keyCards.green.querySelector('.cd-pic').classList.add('cd-green');
keyCards.blue.querySelector('.cd-pic').classList.add('cd-blue');
const keyRow = cardRow(document, '背景除去', Object.values(keyCards));
keyRow.id = 'fxKeyRow';
const chromaBox = el('div');
const colorRow = el('label', 'fx-select'), chromaColor = el('input');
chromaColor.type = 'color'; chromaColor.id = 'fxChromaColor';
chromaColor.addEventListener('change', () => setLook({ chromaKey: { color: chromaColor.value } }));
colorRow.append(el('span', '', '抜く色'), chromaColor);
chromaBox.append(colorRow);
const chromaStrength = slider(chromaBox, { id: 'fxChromaStrength', label: '強さ', min: 0, max: 100, unit: '%', def: CHROMA_START.strength * 100 }, v => setLook({ chromaKey: { strength: v / 100 } }));
const chromaSoftness = slider(chromaBox, { id: 'fxChromaSoftness', label: '境目のぼかし', min: 0, max: 100, unit: '%', def: CHROMA_START.softness * 100 }, v => setLook({ chromaKey: { softness: v / 100 } }));
lookBox.append(keyRow, chromaBox);

lookBox.append(el('h3', '', 'モザイクとぼかし'));
const mosaic = slider(lookBox, { id: 'fxMosaic', label: 'モザイク（0 はなし）', min: 0, max: 200, unit: 'px', def: 0 }, v => setLook({ mosaic: v >= 1 ? { blockPx: v } : null }));
const blur = slider(lookBox, { id: 'fxBlur', label: 'ぼかし（0 はなし）', min: 0, max: 100, unit: 'px', def: 0 }, v => setLook({ blur: v > 0 ? { radiusPx: v } : null }));

lookBox.append(el('h3', '', '混合モード'));
const blend = select('fxBlend', '重ね方', BLEND_MODES.map(v => /** @type {[string, string]} */ ([v, BLEND_NAMES[/** @type {keyof typeof BLEND_NAMES} */ (v)]])), v => setLook({ blendMode: v }));
const blendCards = cardsOf(blend.el, '混合モード', value => ({ blend: value }));
const blendBox = el('div', 'cd-box');
blendBox.append(blend.el, blendCards.row);
lookBox.append(blendBox);

lookBox.append(el('h3', '', '図形マスク'));
const maskShape = select('fxMask', '形', [['', 'なし'], ...MASK_SHAPES.map(v => /** @type {[string, string]} */ ([v, MASK_NAMES[/** @type {keyof typeof MASK_NAMES} */ (v)]])), ['pen', 'ペン（下のペンツールで描く）']], v => {
  const t = target();
  if (!t) return;
  const old = t.clip.look?.mask;
  if (!v) { if (old) setLook({ mask: null }); return; }
  if (v === 'pen') return; // ペンの形は、右の欄のペンツールで描く（VS-83）
  setLook({ mask: old ? { shape: v } : { shape: v, ...MASK_START } });
});
const maskBox = el('div');
/** @param {string} key @param {string} label @param {number} min @param {number} max @param {string} unit @param {number} [scale] 画面の数 1 あたりの値の数 */
const maskSlider = (key, label, min, max, unit, scale = 100) => ({ key, scale, s: slider(maskBox, { id: 'fxMask-' + key, label, min, max, unit, def: key === 'width' || key === 'height' ? MASK_START.width * 100 : 0 }, v => setLook({ mask: key === 'width' || key === 'height' ? maskSize(key, v / scale) : { [key]: v / scale } })) });
/** 幅と高さ。鎖が固定中なら、今の比を保って両方を変える（どちらも 0〜400 %）。 @param {'width'|'height'} key @param {number} v */
function maskSize(key, v) {
  const m = target()?.clip.look?.mask, other = key === 'width' ? 'height' : 'width', now = m?.[key] ?? MASK_START[key], rest = m?.[other] ?? MASK_START[other];
  if (!maskLink.linked() || !(now > 0 && rest > 0 && v > 0)) return { [key]: v };
  const ratio = key === 'width' ? maskLink.ratio(now, rest) : maskLink.ratio(rest, now);
  const width = key === 'width' ? v : v * ratio, height = width / ratio, k = Math.min(1, 4 / Math.max(width, height)); // 上限を超える分は、両方を同じ倍率で縮める
  return { width: width * k, height: height * k };
}
const masks = [
  maskSlider('feather', 'ふちのぼかし', 0, 100, '%'),
  maskSlider('cornerRadius', '角丸', 0, 100, '%'),
  maskSlider('centerX', '位置（左右）', -200, 200, '%'),
  maskSlider('centerY', '位置（上下）', -200, 200, '%'),
  maskSlider('width', '幅', 0, 400, '%'),
  maskSlider('height', '高さ', 0, 400, '%'),
  maskSlider('rotationDeg', '回転', -360, 360, '度', 1)
];
const maskInvert = button('fxMaskInvert', '内と外を反転', () => { const m = target()?.clip.look?.mask; if (m) setLook({ mask: { invert: !m.invert } }); });
const maskRow = (/** @type {string} */ key) => /** @type {any} */ (masks.find(m => m.key === key)).s.el;
const afterSize = maskRow('height').nextSibling;
const maskLink = createLinkPair(document, { id: 'fxMask-ratio', label: '幅と高さの比を固定', first: maskRow('width'), second: maskRow('height') });
maskBox.insertBefore(maskLink.el, afterSize);
maskBox.append(maskInvert);
const maskCards = cardsOf(maskShape.el, 'マスクの形', value => ({ icon: value || 'none' }), {
  // 「ペン」は、下のペンツールを出す（すでに出ていれば、そのまま）
  pen: () => { const b = $('mkPen'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); }
}, { pen: 'ペンツール' });
const maskChoice = el('div', 'cd-box');
maskChoice.append(maskShape.el, maskCards.row);
lookBox.append(maskChoice, maskBox);

/** この欄で付けるもの（反転・切り抜き・色は「基本の編集」のもの。ここでは触らない） */
const OWN = ['chromaKey', 'mosaic', 'blur', 'blendMode', 'mask'];
const reset = button('fxReset', 'エフェクトを全部解除', () => {
  const look = target()?.clip.look || {};
  const off = Object.fromEntries(OWN.filter(k => k in look).map(k => [k, null]));
  if (Object.keys(off).length) setLook(off);
});
lookBox.append(reset);

// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
const all = [...sliders, tLength, ...animations.map(a => a.length)];
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const s of all) s.commit(); }, true);

// ---- 毎フレーム: 値と、押せるかどうか（欄を開いているあいだだけ） ----
let drawn = '', drawnProject = /** @type {any} */ (null), drawnFor = '';
const seconds = (/** @type {number} */ us) => Math.round(us / 1e4) / 100;

function drawTransition() {
  const e = edit(), t = target(), can = webgl2();
  const index = e && t?.kind === 'scene' ? e.session.clips.indexOf(t.clip) : -1;
  const ok = index > 0;
  setText(tNote, ok ? '場面 ' + index + ' から場面 ' + (index + 1) + ' への切り替え' : '2 つ目より後の場面を、下の帯で選んでください。前の場面との間に切り替えを付けます。');
  setText(tGl, can ? '' : messageFor('EFFECT_NEEDS_WEBGL2') + '「混ぜる」と「なし」は使えます。');
  tGl.hidden = can;
  const clip = ok ? t.clip : null, has = !!clip && clip.crossfadeInUs > 0;
  const now = has ? clip.transitionType || 'mix' : '';
  for (const b of /** @type {any} */ ([...plainCards.children, ...motionCards.children])) {
    const type = b.id === 'fxT-none' ? '' : b.id.slice(4);
    b.setAttribute('aria-pressed', String(ok && type === now));
    b.disabled = !can && type !== '' && type !== 'mix';
  }
  tLength.set(seconds(has ? clip.crossfadeInUs : pendingUs), { disabled: !ok });
}

function drawEffect() {
  const t = target(), can = webgl2();
  const picture = t && t.kind !== 'text' ? t : null;
  setText(eNote, !t ? '場面・重ねた写真・重ねた動画・文字を選んでください。' : t.name + (picture ? '' : '（文字には、アニメーションだけを付けられます）'));
  setText(eGl, can ? '' : messageFor('EFFECT_NEEDS_WEBGL2') + '付いているものの解除はできます。');
  eGl.hidden = can;
  animBox.hidden = !t;
  lookBox.hidden = !picture;
  if (!t) return;
  const drawable = can || t.kind === 'text'; // 文字の動きは、WebGL2 を使わない
  const a = t.clip.animation || {};
  for (const x of animations) {
    const v = a[x.part];
    x.type.value = v ? v.type : '';
    for (const o of x.type.options) {
      const textOnly = TEXT_ONLY_ANIMATION_TYPES.includes(o.value) && t.kind !== 'text';
      o.hidden = textOnly; o.disabled = textOnly || (!drawable && o.value !== '');
    }
    x.cards.sync();
    x.length.set(seconds(v ? v.durationUs : x.startUs), { disabled: !v || !drawable });
  }
  if (!picture) return;
  const look = picture.clip.look || {}, key = look.chromaKey, mask = look.mask;
  const picked = !key ? 'none' : key.color.toLowerCase() === KEY_COLORS.green ? 'green' : key.color.toLowerCase() === KEY_COLORS.blue ? 'blue' : 'custom';
  for (const [name, b] of Object.entries(keyCards)) { b.setAttribute('aria-pressed', String(name === picked)); b.disabled = !can && !(name === 'none' && key); }
  chromaBox.hidden = !key;
  chromaColor.value = (key?.color || CHROMA_START.color).toLowerCase();
  chromaColor.disabled = !can;
  chromaStrength.set(Math.round((key?.strength ?? CHROMA_START.strength) * 100), { disabled: !can });
  chromaSoftness.set(Math.round((key?.softness ?? CHROMA_START.softness) * 100), { disabled: !can });
  mosaic.set(Math.round(look.mosaic?.blockPx || 0), { disabled: !can && !look.mosaic });
  blur.set(Math.round(look.blur?.radiusPx || 0), { disabled: !can && !look.blur });
  blend.el.value = look.blendMode || 'normal';
  for (const o of blend.el.options) o.disabled = !can && o.value !== 'normal';
  blendCards.sync();
  maskShape.el.value = mask?.shape || '';
  for (const o of maskShape.el.options) o.disabled = !can && o.value !== '';
  maskCards.sync();
  maskBox.hidden = !mask;
  const defaults = /** @type {Record<string, number>} */ ({ width: 1, height: 1 });
  for (const m of masks) m.s.el.hidden = mask?.shape === 'pen' && m.key !== 'feather';
  maskLink.el.hidden = mask?.shape === 'pen';
  for (const m of masks) m.s.set(Math.round((mask?.[m.key] ?? defaults[m.key] ?? 0) * m.scale), { disabled: !can || (m.key === 'cornerRadius' && mask?.shape !== 'rectangle') });
  maskInvert.setAttribute('aria-pressed', String(!!mask?.invert));
  maskInvert.disabled = !can;
  reset.disabled = !OWN.some(k => k in look);
}

function tick() {
  requestAnimationFrame(tick);
  // 切り替えは左の欄、エフェクトとアニメーションは右の欄（左の「エフェクト」には、選んでいる物の名前を出す）
  const transition = drawer.dataset.view === 'transition', effect = drawer.dataset.view === 'effect' || work.classList.contains('props-open');
  if (!transition && !effect) { drawn = ''; return; }
  const t = target(), project = edit()?.session.project || null, key = [transition, effect, t?.kind, t?.clip.id, t?.name].join('|');
  if (key === drawn && project === drawnProject) return;
  if ((t?.clip.id || '') !== drawnFor) for (const x of all) x.drop(); // 別のものに、入れていない値を移さない
  drawn = key; drawnProject = project; drawnFor = t?.clip.id || '';
  if (transition) drawTransition();
  if (effect) drawEffect();
}
tick();
