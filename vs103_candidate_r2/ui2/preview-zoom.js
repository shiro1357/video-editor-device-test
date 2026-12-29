// プレビューの拡大と移動: 2 本指でつまむと拡大・縮小、2 本指を動かすと移動。再生の帯の数字（％）を押すと、決まった値を選べる。
// 100 % は「全体が枠に収まる大きさ」。見え方を変えるだけで、編集データと書き出しは変わらない。パソコンでは Ctrl を押しながらホイールで拡大できる。
// 数値（10〜800 %）は「実験的な初期値」。表示は textContent だけ。
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const MIN = 0.1, MAX = 8;
const CHOICES = /** @type {const} */ ([['300%', 3], ['100%', 1], ['50%', 0.5], ['フィット', null]]);

const box = /** @type {HTMLElement} */ ($('screenBox')), stage = /** @type {HTMLElement} */ (box.parentElement);
const button = /** @type {HTMLButtonElement} */ ($('ui2Zoom'));
const view = { scale: 1, x: 0, y: 0 };

/** ずれは、絵の中心が枠の外へ出ない所まで。 */
function apply() {
  const w = stage.clientWidth * view.scale / 2, h = stage.clientHeight * view.scale / 2;
  view.x = Math.max(-w, Math.min(w, view.x)); view.y = Math.max(-h, Math.min(h, view.y));
  const plain = view.scale === 1 && !view.x && !view.y;
  box.style.transform = plain ? '' : 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.scale + ')';
  const text = Math.round(view.scale * 100) + '%';
  if (button.textContent !== text) button.textContent = text;
}
/** 画面の点 (px, py) にある絵を動かさずに、倍率を変える。 @param {number} scale @param {number} px @param {number} py */
function zoomAt(scale, px, py) {
  const r = stage.getBoundingClientRect(), cx = px - r.left - r.width / 2, cy = py - r.top - r.height / 2;
  const next = Math.max(MIN, Math.min(MAX, scale)), k = next / view.scale;
  view.x = cx - (cx - view.x) * k; view.y = cy - (cy - view.y) * k; view.scale = next;
}

// ---- 2 本指 ----
/** 枠に触れている指 @type {Map<number, {x: number, y: number, target: EventTarget}>} */
const fingers = new Map();
let pinch = /** @type {{d: number, x: number, y: number}|null} */ (null);
/** つまんだ指。全部離れるまで、下の操作（文字を動かすなど）に渡さない @type {Set<number>} */
const taken = new Set();
const two = () => {
  const [a, b] = [...fingers.values()];
  return { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
stage.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' || !edit()) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, target: /** @type {EventTarget} */ (e.target) });
  if (fingers.size < 2) return;
  e.preventDefault(); e.stopPropagation();
  if (!pinch) { // 1 本目で始まった操作は、やめてもらう
    for (const [id, f] of fingers) { if (id !== e.pointerId) f.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id, pointerType: e.pointerType })); taken.add(id); }
  }
  taken.add(e.pointerId);
  pinch = two();
}, true);
stage.addEventListener('pointermove', e => {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  f.x = e.clientX; f.y = e.clientY;
  if (!taken.has(e.pointerId)) return;
  e.preventDefault(); e.stopPropagation();
  if (!pinch || fingers.size < 2) return;
  const now = two();
  zoomAt(view.scale * now.d / pinch.d, pinch.x, pinch.y);
  view.x += now.x - pinch.x; view.y += now.y - pinch.y;
  pinch = now;
  apply();
}, true);
/** @param {PointerEvent} e */
function end(e) {
  if (!e.isTrusted || !fingers.delete(e.pointerId)) return; // 上で自分が送った中断は数えない
  if (taken.delete(e.pointerId)) { e.stopPropagation(); pinch = fingers.size >= 2 ? two() : null; }
}
stage.addEventListener('pointerup', end, true);
stage.addEventListener('pointercancel', end, true);
// 枠の外で離れた指を残さない
window.addEventListener('pointerup', e => { if (fingers.delete(e.pointerId)) { taken.delete(e.pointerId); pinch = null; } });
window.addEventListener('pointercancel', e => { if (e.isTrusted && fingers.delete(e.pointerId)) { taken.delete(e.pointerId); pinch = null; } });
stage.addEventListener('wheel', e => {
  if (!edit() || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  zoomAt(view.scale * Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) * 0.004), e.clientX, e.clientY);
  apply();
}, { passive: false });

// ---- 数字を押すと出る一覧 ----
const menu = document.createElement('div');
menu.className = 'pz-menu'; menu.id = 'ui2ZoomMenu'; menu.hidden = true;
menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'プレビュー拡大');
const title = document.createElement('p');
title.textContent = 'プレビュー拡大';
menu.append(title);
for (const [label, scale] of CHOICES) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = label; b.setAttribute('role', 'menuitem');
  b.addEventListener('click', () => {
    if (scale === null) Object.assign(view, { scale: 1, x: 0, y: 0 });
    else { const k = scale === 1 ? 0 : scale / view.scale; view.x *= k; view.y *= k; view.scale = scale; }
    close(); apply();
  });
  menu.append(b);
}
/** @type {HTMLElement} */ (document.querySelector('.ui2-preview')).append(menu);
function close() { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); }
button.addEventListener('click', () => { menu.hidden = !menu.hidden; button.setAttribute('aria-expanded', String(!menu.hidden)); });
document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(/** @type {Node} */ (e.target)) && e.target !== button) close(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

let owner = /** @type {any} */ (null);
function tick() {
  requestAnimationFrame(tick);
  const e = edit();
  if (owner !== e) { owner = e; Object.assign(view, { scale: 1, x: 0, y: 0 }); close(); apply(); }
  stage.classList.toggle('pz-on', !!e);
  // 素材のプレビュー（「閉じる」「追加」がある）は枠の中に出るので、出ている間は等倍に戻す
  if (box.querySelector('#mlPreview:not([hidden])') && (view.scale !== 1 || view.x || view.y)) { Object.assign(view, { scale: 1, x: 0, y: 0 }); apply(); }
  if (button.disabled !== !e) button.disabled = !e;
}
apply();
tick();
