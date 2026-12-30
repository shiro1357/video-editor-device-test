// 「エフェクト」と「トランジション」の欄に足した効果と切り替え（VS-92）。見出しの分け方はモックと同じ。
// 今の欄（effects-panel.js）の作りには触らず、最後に足すだけ。編集は window.__editorV5.apply の命令を 1 つ呼ぶだけ（1 回の操作が「元に戻す」1 回）。
// 表示は textContent だけ。数値（つまみの初めの値）は、どれも実験的な初期値で、ユーザーの承認済みの値ではない。
import { MORE_TRANSITION_TYPES } from '../project/v5.js';
import { MOVING_EFFECTS, PICTURE_EFFECTS } from '../project/effects-v9.js';
import { CROSSFADE_US } from '../project/crossfade.js';
import { createSlider } from './slider.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
const drawer = $('below');
const FRAME_COLOR = '#ffffff';

/** 切り替えの見出し（モックの分け方）→ 種類と名前。通常・モーション（混ぜる・暗転・白く・押す・ズーム）は、上の並びにある。 @type {[string, [string, string][]][]} */
const TRANSITIONS = [
  ['回転', [['spin', 'スピン'], ['page-turn', 'ページめくり']]],
  ['スライド', [['over-left', '横（左へ）'], ['over-right', '横（右へ）'], ['over-up', '縦（上へ）'], ['over-down', '縦（下へ）']]],
  ['グリッチ', [['digital-noise', 'デジタルノイズ']]],
  ['光', [['light-leak', 'ライトリーク']]],
  ['ワイプ', [['wipe-left', 'ワイプ左'], ['wipe-right', 'ワイプ右'], ['wipe-up', 'ワイプ上'], ['wipe-down', 'ワイプ下'], ['circle-open', '丸く開く'], ['circle-close', '丸く閉じる'], ['clock-wipe', '時計回り'], ['blinds', 'ブラインド']]],
  ['ぼかし', [['pixelate', 'モザイク'], ['blur-fade', 'ぼかし']]]
];
/** 効果の見出し（モックの分け方）→ 名前と表示。 @type {[string, [string, string][]][]} */
const EFFECTS = [
  ['よく使う', [['motionBlur', 'モーションブラー'], ['skin', '美肌']]],
  ['デザイン', [['frame', 'フレーム（ふち）'], ['split', '画面分割']]],
  ['ノイズ', [['grain', 'フィルムグレイン'], ['vintage', 'ヴィンテージ']]],
  ['歪み', [['wave', 'ウェーブ'], ['fisheye', 'フィッシュアイ']]],
  ['レンズ', [['bloom', 'ブルーム'], ['vignette', 'ビネット']]]
];

/** @param {string} tag @param {string} [className] @param {string} [text] */
function el(tag, className, text) {
  const e = /** @type {any} */ (document.createElement(tag));
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
/** @param {string} id @param {string} text @param {string} className @param {() => void} onClick */
function button(id, text, className, onClick) {
  const b = el('button', className, text);
  b.type = 'button'; b.id = id;
  b.addEventListener('click', onClick);
  return b;
}
let drawn = /** @type {any[]} */ ([]);
/** @param {string} name @param {any} input */
const apply = (name, input) => { void w.__editorV5.apply(name, input).then(() => { drawn = []; }); };
/** 選んでいる場面。 */
const scene = () => edit()?.session.selected() || null;
/** 効果を付けられるもの: 選んでいる場面か、重ねた写真・動画。 */
const picture = () => scene() || edit()?.session.selectedPhoto()?.clip || null;
/** WebGL2 が無いという知らせが、上の欄に出ているか（調べるのは effects-panel.js の 1 回だけ）。 @param {string} id */
const noGl = id => !$(id).hidden;

// ---- トランジション ----
const transitionBox = el('div');
transitionBox.id = 'mfxTransition';
/** @type {any[]} */
const cards = [];
for (const [title, list] of TRANSITIONS) {
  const row = el('div', 'mfx-cards');
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', title);
  for (const [type, name] of list) {
    const b = button('fxT-' + type, '', 'mfx-card', () => {
      const c = scene();
      if (!c || edit().session.clips.indexOf(c) < 1) { w.__editorTracks.say('2 つ目より後の場面を選ぶか、このカードをその場面までドラッグしてください。'); return; }
      const has = c.crossfadeInUs > 0;
      if (has && c.transitionType === type) return;
      // 長さは、上の「長さ」の欄に出ている値
      const sec = Number($('fxTransitionSec').value);
      apply('setTransition', { clipId: c.id, type, ...(has ? {} : { durationUs: sec > 0 ? Math.round(sec * 1e6) : CROSSFADE_US }) });
    });
    b.dataset.type = type;
    const icon = el('span', 'mfx-icon mfx-icon-' + type);
    icon.setAttribute('aria-hidden', 'true');
    icon.append(el('i'), el('i'));
    b.append(icon, el('span', '', name));
    row.append(b); cards.push(b);
  }
  transitionBox.append(el('h3', '', title), row);
}
if (cards.length !== MORE_TRANSITION_TYPES.length) throw new Error('画面に無い切り替えがある');
$('fxTransition').append(transitionBox);

// ---- エフェクト ----
const effectBox = el('div');
effectBox.id = 'mfxEffect';
/** @param {string} name @param {Record<string, any>|null} value */
const setEffect = (name, value) => { const c = picture(); if (c) apply('setLook', { clipId: c.id, look: { effects: { [name]: value } } }); };
/** @type {Record<string, ReturnType<typeof createSlider>>} */
const sliders = {};
/** @type {any[]} */
const splits = [];
const colorRow = el('label', 'fx-select'), color = el('input');
color.type = 'color'; color.id = 'mfxFrameColor';
color.addEventListener('change', () => setEffect('frame', { color: color.value }));
colorRow.append(el('span', '', 'ふちの色'), color);
const angle = createSlider(document, { id: 'mfxAngle', label: '流れる向き', min: -180, max: 180, unit: '度', def: 0, onCommit: v => setEffect('motionBlur', { angleDeg: v }) });
const moveNote = el('p', 'muted', '画面分割・ウェーブ・フィッシュアイを使っている間は、マスクや一部だけのモザイクの枠は、効果をかける前の絵の位置に出ます。位置を決めるときは、いったん効果を外してください（付けたあとは、効果と一緒に動きます）。');
moveNote.id = 'mfxMoveNote';
for (const [title, list] of EFFECTS) {
  effectBox.append(el('h3', '', title));
  for (const [name, label] of list) {
    if (name === 'split') {
      const row = el('div', 'mfx-split');
      row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
      row.append(el('span', '', label));
      for (const count of [0, .../** @type {number[]} */ (PICTURE_EFFECTS.split.choices)]) {
        const b = button('mfxSplit-' + count, count ? count + ' つ' : 'なし', 'btn', () => { if ((picture()?.look?.effects?.split?.count || 0) !== count) setEffect('split', count ? { count } : null); });
        b.dataset.count = String(count);
        row.append(b); splits.push(b);
      }
      effectBox.append(row);
      continue;
    }
    sliders[name] = createSlider(document, { id: 'mfx-' + name, label, min: 0, max: 100, unit: '%', def: 0, onCommit: v => setEffect(name, v > 0 ? { strength: v } : null) });
    effectBox.append(sliders[name].el);
    if (name === 'frame') effectBox.append(colorRow);
    if (name === 'motionBlur') effectBox.append(angle.el);
  }
}
const reset = button('mfxReset', 'ここの効果を全部解除', 'btn', () => { const c = picture(); if (c?.look?.effects) apply('setLook', { clipId: c.id, look: { effects: null } }); });
effectBox.append(moveNote, reset);
$('fxEffect').append(effectBox);

// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
const all = [...Object.values(sliders), angle];
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const s of all) s.commit(); }, true);

// ---- 毎フレーム: 値と、押せるかどうか（欄を開いているあいだだけ） ----
function drawTransition() {
  const c = scene(), ok = !!c && edit().session.clips.indexOf(c) > 0, now = ok && c.crossfadeInUs > 0 ? c.transitionType : '';
  for (const b of cards) { b.setAttribute('aria-pressed', String(b.dataset.type === now)); b.disabled = noGl('fxTransitionGl'); }
}
function drawEffect() {
  const c = picture(), off = noGl('fxEffectGl'), e = c?.look?.effects || {};
  effectBox.hidden = !c;
  if (!c) return;
  for (const [name, s] of Object.entries(sliders)) s.set(e[name]?.strength || 0, { disabled: off && !e[name] });
  angle.set(e.motionBlur?.angleDeg || 0, { disabled: off || !e.motionBlur });
  color.value = (e.frame?.color || FRAME_COLOR).toLowerCase();
  color.disabled = off || !e.frame;
  for (const b of splits) { b.setAttribute('aria-pressed', String(Number(b.dataset.count) === (e.split?.count || 0))); b.disabled = off && b.dataset.count !== '0'; }
  moveNote.hidden = !MOVING_EFFECTS.some(k => k in e);
  reset.disabled = !Object.keys(e).length;
}
let drawnFor = '';
function tick() {
  requestAnimationFrame(tick);
  const view = drawer.dataset.view;
  if (view !== 'transition' && view !== 'effect') { drawn = []; return; } // 閉じた編集をつかんだままにしない
  const c = picture(), id = c?.id || '', key = [view, id, edit()?.session.project || null, noGl('fxTransitionGl'), noGl('fxEffectGl')];
  if (key.every((v, i) => v === drawn[i])) return;
  if (id !== drawnFor) for (const s of all) s.drop(); // 別のものに、入れていない値を移さない
  drawn = key; drawnFor = id;
  if (view === 'transition') drawTransition(); else drawEffect();
}
tick();
