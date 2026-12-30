// 素材の欄（メディア）の見せ方と操作: 小さな絵・プレビューと右下の「追加」・タイムラインへのドラッグ（指・マウス）。
// 素材を読む・タイムラインへ入れるのは editor/page.js の窓口（__editorV5）だけ。一覧の行は editor/materials-panel.js が作ったものに足す。表示は textContent だけ。
import { xToFrame, frameToX, usToFramePos } from '../editor/strip-math.js';
import { frameToUs } from '../edit-core/index.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const page = () => /** @type {any} */ (window).__editorPage;
const edit = () => page()?.get();
const make = (/** @type {string} */ tag, /** @type {string} */ cls = '', /** @type {string} */ text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return /** @type {any} */ (e); };

/** 指がこれだけ横に動いたら、ドラッグを始める（実験的な初期値） */
const DRAG_PX = 10;
/** 長押しでもドラッグを始める時間（実験的な初期値） */
const HOLD_MS = 350;

// ---- プレビュー ----
const box = make('div', 'ml-preview'), stage = make('div', 'ml-stage'), bar = make('div', 'ml-bar'), title = make('span', 'ml-title');
const close = make('button', 'btn ml-close', '閉じる'), addBtn = make('button', 'btn main ml-add', '追加');
box.id = 'mlPreview'; box.hidden = true; addBtn.id = 'mlAdd'; close.id = 'mlClose'; close.type = addBtn.type = 'button';
bar.append(close, title, addBtn);
box.append(stage, bar);
$('screenBox').append(box);
/** 出しているもの @type {{id: string, url: string}|null} */ let shown = null;
let wanted = '';

function hide() {
  wanted = '';
  if (!shown) return;
  for (const m of stage.querySelectorAll('video, audio')) { m.pause(); m.removeAttribute('src'); m.load(); } // 解読器を手放す
  stage.replaceChildren();
  URL.revokeObjectURL(shown.url);
  shown = null;
  box.hidden = true;
}
/** @param {string} id */
export async function preview(id) {
  hide();
  wanted = id;
  let got = null;
  try { got = await v5().materialFile(id); } catch (_) { /* 下で知らせる */ }
  if (wanted !== id) return;
  if (!got) { $('materialStatus').textContent = 'この素材は開けませんでした。'; return; }
  if (page().isPlaying()) $('playBtn').click();
  const url = URL.createObjectURL(got.file), m = make(got.kind === 'image' ? 'img' : got.kind === 'audio' ? 'audio' : 'video');
  if (got.kind === 'image') m.alt = got.name;
  else { m.controls = true; m.preload = 'metadata'; m.setAttribute('playsinline', ''); }
  m.addEventListener('error', () => { if (shown?.url === url) stage.replaceChildren(make('p', 'ml-cannot', 'この端末では、プレビューを表示できません。「追加」はできます。')); });
  m.src = got.kind === 'video' ? url + '#t=0.001' : url; // 始めの絵を出す（iPad）
  stage.replaceChildren(m);
  title.textContent = got.name;
  shown = { id, url };
  box.hidden = false;
}
close.addEventListener('click', hide);
addBtn.addEventListener('click', () => { const id = shown?.id; if (!id) return; hide(); void v5().addMaterial(id, null); });
// タイムラインを動かした・再生した: 素材のプレビューは閉じて、編集の映像に戻る
$('playBtn').addEventListener('click', hide, true);
document.querySelector('.ui2-timeline')?.addEventListener('pointerdown', hide, true);

// ---- 小さな絵（1 つずつ作る。この画面の間だけ覚える） ----
/** @type {Map<string, HTMLCanvasElement|null>} 作れなかったものは null */
const thumbs = new Map();
const W = 160, H = 90;
/** @param {any} source @param {number} w @param {number} h */
function draw(source, w, h) {
  const c = make('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), k = Math.min(W / w, H / h);
  g.drawImage(source, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
  return c;
}
/** @param {Blob} file */
function videoThumb(file) {
  return new Promise(resolve => {
    const v = make('video'), url = URL.createObjectURL(file);
    const done = (/** @type {HTMLCanvasElement|null} */ c) => { clearTimeout(timer); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); resolve(c); };
    const timer = setTimeout(() => done(null), 4000);
    v.muted = true; v.preload = 'auto'; v.setAttribute('playsinline', '');
    v.addEventListener('loadeddata', () => { v.currentTime = Math.min(0.1, v.duration / 2 || 0); });
    v.addEventListener('seeked', () => done(v.videoWidth ? draw(v, v.videoWidth, v.videoHeight) : null));
    v.addEventListener('error', () => done(null));
    v.src = url;
  });
}
let making = false;
/** 絵の無い行を 1 つ選んで作る。書き出し・再生の間は作らない。 */
async function nextThumb() {
  if (making || $('below').dataset.view !== 'media' || page()?.isPlaying() || (edit() && !page().idle())) return;
  const li = /** @type {any} */ ([...document.querySelectorAll('#storeList .store-item[data-id]')].find(x => !thumbs.has(/** @type {any} */ (x).dataset.id)));
  if (!li) return;
  making = true;
  const id = li.dataset.id;
  try {
    const got = await v5().materialFile(id);
    let c = null;
    if (got?.kind === 'video') c = await videoThumb(got.file);
    else if (got?.kind === 'image') { const b = await createImageBitmap(got.file); c = draw(b, b.width, b.height); b.close(); }
    thumbs.set(id, /** @type {any} */ (c));
  } catch (_) { thumbs.set(id, null); } finally { making = false; }
}

// ---- 一覧の行に、絵を足す ----
const KIND = { video: '動画', image: '画像', audio: '音' };
const kindOf = (/** @type {any} */ li) => (li.querySelector('.use-bgm') ? 'audio' : li.querySelector('.use-image') ? 'image' : 'video');
function decorate() {
  for (const li of /** @type {any} */ (document.querySelectorAll('#storeList .store-item[data-id]:not([data-ml])'))) {
    li.dataset.ml = '';
    const kind = /** @type {keyof typeof KIND} */ (kindOf(li)), tile = make('button', 'ml-tile');
    tile.type = 'button'; tile.dataset.kind = kind;
    tile.setAttribute('aria-label', li.querySelector('.name').textContent + 'をプレビュー');
    tile.append(make('span', 'ml-kind', KIND[kind]));
    drag(tile, li.dataset.id);
    li.prepend(tile);
  }
  for (const li of /** @type {any} */ (document.querySelectorAll('#storeList .store-item[data-ml]'))) {
    const c = thumbs.get(li.dataset.id), tile = li.querySelector('.ml-tile');
    if (c && !tile.querySelector('canvas')) {
      const copy = make('canvas'); copy.width = W; copy.height = H; copy.getContext('2d').drawImage(c, 0, 0);
      tile.prepend(copy);
    }
  }
}

// ---- ドラッグ ----
const ghost = make('div', 'ml-ghost'), line = make('div', 'ml-insert');
ghost.hidden = line.hidden = true;
document.body.append(ghost, line);
const timeline = () => /** @type {HTMLElement} */ (document.querySelector('.ui2-timeline'));
/** 指の下の時刻。タイムラインの外なら undefined。編集が無ければ null（末尾＝始める）。 @param {number} x @param {number} y */
function dropAt(x, y) {
  const r = timeline().getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return undefined;
  const e = edit();
  if (!e) return { atUs: null, x: r.left + r.width / 2, rect: r };
  const s = e.session, strip = $('strip').getBoundingClientRect(), view = { ...e.bridge.view(), width: strip.width };
  const atUs = Math.max(0, frameToUs(Math.max(0, Math.round(xToFrame(x - strip.left, view))), s.frameRate));
  // 目印は、入る境目（近い方）に出す
  const next = s.clips.find((/** @type {any} */ c) => atUs < (c.timelineStartUs + c.timelineEndUs) / 2);
  const edge = next ? next.timelineStartUs : s.durationUs;
  return { atUs: /** @type {number|null} */ (atUs), x: Math.max(r.left, Math.min(r.right, strip.left + frameToX(usToFramePos(edge, s.frameRate), view))), rect: r };
}
/** @param {any} tile @param {string} id */
function drag(tile, id) {
  /** @type {{pointerId: number, x: number, y: number, on: boolean, hold: any}|null} */ let d = null;
  let dragged = false;
  const end = () => {
    if (!d) return;
    clearTimeout(d.hold);
    d = null;
    ghost.hidden = line.hidden = true;
    tile.classList.remove('ml-lifted');
    timeline().classList.remove('ml-over');
  };
  const start = () => {
    if (!d || d.on) return;
    d.on = dragged = true;
    try { tile.setPointerCapture(d.pointerId); } catch (_) { /* なくても動く */ }
    ghost.textContent = tile.getAttribute('aria-label').replace('をプレビュー', '');
    tile.classList.add('ml-lifted');
    move(d.x, d.y);
    ghost.hidden = false;
  };
  const move = (/** @type {number} */ x, /** @type {number} */ y) => {
    ghost.style.transform = 'translate(' + (x + 8) + 'px,' + (y - 40) + 'px)';
    const at = dropAt(x, y);
    timeline().classList.toggle('ml-over', !!at);
    line.hidden = !at || at.atUs === null || tile.dataset.kind === 'audio';
    if (at && !line.hidden) { line.style.transform = 'translate(' + at.x + 'px,' + at.rect.top + 'px)'; line.style.height = at.rect.height + 'px'; }
  };
  tile.addEventListener('pointerdown', (/** @type {any} */ e) => {
    if (e.button !== 0 || d) return;
    dragged = false;
    d = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, on: false, hold: e.pointerType === 'mouse' ? 0 : setTimeout(start, HOLD_MS) };
  });
  tile.addEventListener('pointermove', (/** @type {any} */ e) => {
    if (!d || e.pointerId !== d.pointerId) return;
    if (d.on) { move(e.clientX, e.clientY); return; }
    const dx = Math.abs(e.clientX - d.x), dy = Math.abs(e.clientY - d.y);
    if (e.pointerType === 'mouse' ? Math.hypot(dx, dy) > DRAG_PX : dx > DRAG_PX && dx > dy) { d.x = e.clientX; d.y = e.clientY; start(); }
    else if (dy > DRAG_PX) clearTimeout(d.hold); // 縦は、一覧を送る
  });
  // 長押しのあとは、指を縦に動かしても一覧を送らない
  tile.addEventListener('touchmove', (/** @type {any} */ e) => { if (d?.on) e.preventDefault(); }, { passive: false });
  tile.addEventListener('contextmenu', (/** @type {any} */ e) => e.preventDefault());
  tile.addEventListener('pointerup', (/** @type {any} */ e) => {
    if (!d || e.pointerId !== d.pointerId) return;
    const on = d.on, at = on ? dropAt(e.clientX, e.clientY) : undefined;
    end();
    if (at) { hide(); void v5().addMaterial(id, at.atUs); }
  });
  tile.addEventListener('pointercancel', end);
  tile.addEventListener('click', () => { if (!dragged) void preview(id); dragged = false; });
}

new MutationObserver(decorate).observe($('storeList'), { childList: true });
function tick() {
  requestAnimationFrame(tick);
  void nextThumb();
  decorate();
  // 編集の無い画面のタイムラインは、空（前の編集の長さや、部品の見本の長さを残さない）
  blank();
  if (shown) {
    if (!document.querySelector('#storeList .store-item[data-id="' + CSS.escape(shown.id) + '"]') || $('below').dataset.view === 'list') hide();
  }
}
let blanked = false;
function blank() {
  if (edit()) { blanked = false; return; }
  if (blanked) return;
  const w = /** @type {any} */ ($('timelineFrame').contentWindow);
  if (!w?.timelineApi) return;
  w.timelineApi.configure({ frameCount: 1, frameRate: { num: 30, den: 1 } });
  w.timelineApi.setCuts?.([]);
  blanked = true;
}
tick();
