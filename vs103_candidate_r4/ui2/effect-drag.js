// エフェクトと切り替えのカードを、タイムラインのクリップへドラッグして入れる（Weilo と同じ「クリップへドラッグ」）。
// 編集の処理は持たない: 落とした先のクリップを選んでから、そのカードを押すだけ（押したときと同じ道なので「元に戻す」1 回）。
// HTML のドラッグ＆ドロップは指で使えないので、ポインターの知らせで作る。指は、横に引くか長押しで持ち上がる（縦の指送りは今までどおり）。
// 数値（長押しの時間・動かす幅・初めの強さ）は、どれも実験的な初期値で、ユーザーの承認済みの値ではない。
import { PICTURE_EFFECTS } from '../project/effects-v9.js';
import { jumpTo, selectedOverlayVideo } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
const say = (/** @type {string} */ text) => w.__editorTracks.say(text);
/** 指を止めて持ち上げるまでの時間と、ドラッグを始める幅 */
const HOLD_MS = 300, MOVE_PX = 8;
/** 持ったまま帯の左右の端に寄せると、タイムラインを送る（端の幅・段の見出しの幅・1 回に送る幅・間隔） */
const EDGE_PX = 60, HEAD_PX = 146, PAN_PX = 40, PAN_MS = 100;

/** @param {string} tag @param {string} [className] @param {string} [text] */
function el(tag, className, text) {
  const e = /** @type {any} */ (document.createElement(tag));
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ---- エフェクトのカード ----
/** 選んでいる、絵のあるクリップ（場面・重ねた写真・重ねた動画）。 */
function picked() {
  const s = edit()?.session;
  if (!s) return null;
  return s.selected() || s.selectedPhoto()?.clip || selectedOverlayVideo(s) || null;
}
const strength = (/** @type {string} */ name) => /** @type {[(look: any) => boolean, Record<string, any>]} */ ([
  look => !!look.effects?.[name], { effects: { [name]: { strength: 50 } } }
]);
/** [id, 表示, 付いているか, 付ける値] */
const EFFECT_CARDS = /** @type {[string, string, (look: any) => boolean, Record<string, any>][]} */ ([
  ['mosaic', 'モザイク', look => !!look.mosaic, { mosaic: { blockPx: 20 } }],
  ['blur', 'ぼかし', look => !!look.blur, { blur: { radiusPx: 10 } }],
  ['green', '緑を抜く', look => !!look.chromaKey, { chromaKey: { color: '#00ff00', strength: 0.5, softness: 0.25 } }],
  ['blue', '青を抜く', look => !!look.chromaKey, { chromaKey: { color: '#0000ff', strength: 0.5, softness: 0.25 } }],
  ...[['motionBlur', 'モーションブラー'], ['skin', '美肌'], ['frame', 'フレーム'], ['grain', 'フィルムグレイン'], ['vintage', 'ヴィンテージ'], ['wave', 'ウェーブ'], ['fisheye', 'フィッシュアイ'], ['bloom', 'ブルーム'], ['vignette', 'ビネット']]
    .map(([name, label]) => [name, label, ...strength(name)]),
  ['split', '画面分割', look => !!look.effects?.split, { effects: { split: { count: PICTURE_EFFECTS.split.choices[0] } } }]
]);
const gallery = el('div');
gallery.id = 'fxDrag';
const cards = el('div', 'fxd-cards');
cards.setAttribute('role', 'group'); cards.setAttribute('aria-label', 'ドラッグして入れるエフェクト');
for (const [name, label, has, look] of EFFECT_CARDS) {
  const b = el('button', 'fxd-card');
  b.type = 'button'; b.id = 'fxd-' + name;
  const icon = el('span', 'fxd-icon fxd-icon-' + name);
  icon.setAttribute('aria-hidden', 'true');
  b.append(icon, el('span', '', label));
  b.addEventListener('click', () => {
    const c = picked();
    if (look.effects && c && selectedOverlayVideo(edit().session)) { say(label + 'は、重ねた動画には付けられません。'); return; }
    if (!c) { say('クリップを選ぶか、このカードをクリップまでドラッグしてください。'); return; }
    if (has(c.look || {})) { say(label + 'は、もう付いています。下や右の欄で調整できます。'); return; }
    void w.__editorV5.apply('setLook', { clipId: c.id, look });
  });
  cards.append(b);
}
gallery.append(el('h3', '', 'クリップへドラッグして入れる'), cards);
$('fxEffectNote').before(gallery);
// WebGL2 が無いという知らせが出たら（effects-panel.js が調べる）、押せなくする
const gl = $('fxEffectGl');
const dim = () => { for (const b of cards.children) /** @type {any} */ (b).disabled = !gl.hidden; };
new MutationObserver(dim).observe(gl, { attributes: true, attributeFilter: ['hidden'] });
dim();

// ---- 落とす先 ----
/** 指の下のクリップ。メインの帯は番号、段の帯は data-id。 @returns {{id: string, box: Element, scene: number}|null} */
function clipAtPoint(/** @type {number} */ x, /** @type {number} */ y) {
  const e = edit();
  if (!e) return null;
  for (const hit of document.elementsFromPoint(x, y)) {
    const main = /** @type {any} */ (hit.closest('#strip .strip-clip'));
    if (main) { const c = e.session.clips[Number(main.dataset.index)]; return c ? { id: c.id, box: main, scene: Number(main.dataset.index) } : null; }
    const item = /** @type {any} */ (hit.closest('.tl-lane [data-id]'));
    if (item) return { id: item.dataset.id, box: item, scene: -1 };
  }
  return null;
}
/** 段にある物のうち、エフェクトを付けられるもの（写真・重ねた動画）か。 */
function isPicture(/** @type {string} */ id) {
  const p = edit().session.project, q = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
  return q.videoTracks.some((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === id));
}
/** そのカードを、このクリップに落とせない理由（落とせるなら ''）。 */
function refusal(/** @type {any} */ card, /** @type {{id: string, scene: number}} */ at) {
  if (card.disabled) return 'この端末では、この効果は使えません。';
  if (card.closest('#fxTransition')) return at.scene > 0 ? '' : 'トランジションは、2 つ目より後の場面に落としてください。';
  return at.scene >= 0 || isPicture(at.id) ? '' : '映像か写真のクリップに落としてください。';
}
function drop(/** @type {any} */ card, /** @type {{id: string, scene: number}} */ at) {
  const why = refusal(card, at);
  if (why) { say(why); return; }
  w.__ui2Tracks.select(at.id);
  const s = edit().session;
  if (s.selected()?.id !== at.id && s.selectedPhoto()?.clip.id !== at.id && selectedOverlayVideo(s)?.id !== at.id) return; // 断られた（理由は今の部品が出す）
  card.click();
}

// ---- ドラッグ ----
const SOURCES = '.fxd-card, #fxTransition .fx-card, #fxTransition .mfx-card';
/** @type {null|{id: number, card: any, x: number, y: number, at: {x: number, y: number}, on: boolean, hold: number, pan: number, ghost: any, over: Element|null}} */
let drag = null;
/** 持ち上げた直後の「押した」は、捨てる */
let swallowUntil = 0;

function lift() {
  if (!drag || drag.on) return;
  drag.on = true;
  const ghost = drag.ghost = drag.card.cloneNode(true);
  ghost.removeAttribute('id');
  ghost.classList.add('fxd-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  (drag.card.closest('.ui2') || document.body).append(ghost);
  drag.pan = window.setInterval(pan, PAN_MS);
  move(drag.at.x, drag.at.y);
}
/** 見えていないクリップにも落とせるように、端に寄せている間は送る。 */
function pan() {
  const e = edit();
  if (!drag || !e) return;
  const { x, y } = drag.at, box = /** @type {Element} */ (document.querySelector('.ui2-tl-body')).getBoundingClientRect(), strip = $('strip').getBoundingClientRect();
  if (y < box.top || y > box.bottom) return;
  const left = strip.left + HEAD_PX;
  const way = x > strip.right - EDGE_PX && x <= strip.right ? 1 : x >= left && x < left + EDGE_PX ? -1 : 0;
  if (!way) return;
  jumpTo(e.session.clampFrame(e.bridge.getFrame()) + way * Math.max(1, Math.round(PAN_PX / e.bridge.view().pxPerFrame)));
  move(x, y);
}
function mark(/** @type {Element|null} */ box) {
  if (!drag || drag.over === box) return;
  drag.over?.classList.remove('fxd-over');
  drag.over = box;
  box?.classList.add('fxd-over');
}
function move(/** @type {number} */ x, /** @type {number} */ y) {
  if (!drag?.ghost) return;
  drag.at = { x, y };
  drag.ghost.style.left = x + 'px';
  drag.ghost.style.top = y + 'px';
  const at = clipAtPoint(x, y);
  mark(at && !refusal(drag.card, at) ? at.box : null);
}
function end() {
  if (!drag) return;
  clearTimeout(drag.hold);
  clearInterval(drag.pan);
  mark(null);
  drag.ghost?.remove();
  drag = null;
}
document.addEventListener('pointerdown', ev => {
  const card = /** @type {Element} */ (ev.target).closest?.(SOURCES);
  if (!card || drag || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  drag = { id: ev.pointerId, card, x: ev.clientX, y: ev.clientY, at: { x: ev.clientX, y: ev.clientY }, on: false, hold: 0, pan: 0, ghost: null, over: null };
  if (ev.pointerType !== 'mouse') drag.hold = window.setTimeout(lift, HOLD_MS);
});
document.addEventListener('pointermove', ev => {
  if (!drag || ev.pointerId !== drag.id) return;
  if (!drag.on) {
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (Math.hypot(dx, dy) < MOVE_PX) return;
    // 指の縦の動きは、欄を送る操作
    if (ev.pointerType !== 'mouse' && Math.abs(dy) > Math.abs(dx)) { end(); return; }
    clearTimeout(drag.hold);
    drag.at = { x: ev.clientX, y: ev.clientY };
    lift();
  }
  move(ev.clientX, ev.clientY);
});
document.addEventListener('pointerup', ev => {
  if (!drag || ev.pointerId !== drag.id) return;
  if (!drag.on) { end(); return; }
  const card = drag.card, at = clipAtPoint(ev.clientX, ev.clientY);
  end();
  if (at) drop(card, at);
  swallowUntil = performance.now() + 100;
});
document.addEventListener('pointercancel', ev => { if (drag && ev.pointerId === drag.id) end(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') end(); });
// 持ち上げている間は、指で画面が送られないようにする
document.addEventListener('touchmove', ev => { if (drag?.on && ev.cancelable) ev.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', ev => { if (/** @type {Element} */ (ev.target).closest?.(SOURCES)) ev.preventDefault(); });
// 指を離したあとに届く「押した」は、人の操作（isTrusted）だけを捨てる。drop の card.click() は通す
window.addEventListener('click', ev => { if (ev.isTrusted && performance.now() < swallowUntil && /** @type {Element} */ (ev.target).closest?.(SOURCES)) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
