// 複数選択（VS-81。承認した見本の multiDown・boxStart）。左下の「複数選択」を押している間（短く押すと固定）は、帯の上をタップ・なぞって選ぶ。
// 今の帯の部品は変えない: 選んでいる間は、帯の上に透明な受け皿を重ねて指を受け取り、当たりは編集データと段の位置から計算する。
// 離したあと 2 つ以上が残っていれば、選んだ物をつかんで横に引くと、まとめて動く（クリップの端への吸い付きも効く）。編集は COMMANDS_V5 の命令 1 つ（「元に戻す」1 回）。
// 数値（端の 70px・送る速さ）は、実験的な初期値。表示は textContent だけ。
import { frameToUs } from '../edit-core/index.js';
import { compoundsOf } from '../project/index.js';
import { usToFramePos, xToFrame, frameToX, exceedsTap } from '../editor/strip-math.js';
import { jumpTo } from './keyframes.js';
import { boxHits, hitAt, snapDelta, toggled } from './multi-math.js';
import { blockedReason } from './dry-run.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
const make = (/** @type {string} */ tag, /** @type {string} */ className, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  e.className = className;
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const TAP_MS = 350, EDGE_PX = 70, EDGE_Y_PX = 36, SPEED_X = 420, SPEED_Y = 260;

/** 選んでいる ID */
let ids = /** @type {string[]} */ ([]);
let held = false, locked = false, owner = /** @type {any} */ (null);
const on = () => held || locked;

const button = /** @type {HTMLButtonElement} */ ($('ui2Multi'));
const layer = make('div', 'ms-layer'), marks = make('div', 'ms-marks'), rect = make('div', 'ms-rect');
layer.id = 'msLayer'; marks.id = 'msMarks'; marks.setAttribute('aria-hidden', 'true'); rect.hidden = true;
layer.hidden = true;
const bands = make('div', 'ms-marks ms-bands');
bands.setAttribute('aria-hidden', 'true'); bands.hidden = true;
document.body.append(bands, marks, layer, rect);
const chip = make('span', 'ms-chip');
chip.id = 'msChip'; chip.hidden = true;
const count = make('span', ''), clearBtn = make('button', 'btn', '解除');
clearBtn.type = 'button'; clearBtn.id = 'msClear';
chip.append(count, clearBtn);
/** @type {HTMLElement} */ (document.querySelector('.ui2-tl-top')).prepend(chip);
const body = /** @type {HTMLElement} */ (document.querySelector('.ui2-tl-body'));

/** 今の編集のコンパウンド（まとまり）。 */
function groups() {
  const s = edit()?.session;
  return s ? compoundsOf(s.project.sequences.find((/** @type {any} */ x) => x.id === s.project.activeSequenceId)) : [];
}
/** まとまりの物を 1 つでも含めば、全部を足す。 @param {string[]} list */
const expand = list => [...new Set([...list, ...groups().filter(g => g.clipIds.some(id => list.includes(id))).flatMap(g => g.clipIds)])];
/** タップした物の入り切り（まとまりは、まとめて）。 @param {string[]} list @param {string} id */
function toggle(list, id) {
  const g = groups().find(x => x.clipIds.includes(id));
  if (!g) return toggled(list, id);
  return list.includes(id) ? list.filter(x => !g.clipIds.includes(x)) : expand([...list, id]);
}
// 指やマウスが押されている間は、1 つの選びをまとまりの選びに替えない（帯を引いている途中を崩さない）
const pointers = new Set();
document.addEventListener('pointerdown', ev => pointers.add(ev.pointerId), true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, ev => pointers.delete(/** @type {PointerEvent} */ (ev).pointerId), true);

function clear() { ids = []; locked = false; held = false; }
clearBtn.addEventListener('click', clear);

/** 今の段と、そこに出ている物（画面の y つき）。ロックした段は選べない。 */
function rows() {
  const e = edit();
  if (!e) return [];
  const s = e.session, q = s.project.sequences.find((/** @type {any} */ x) => x.id === s.project.activeSequenceId);
  const tracks = [...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])];
  return [...document.querySelectorAll('.ui2-tl-body .tl-row[data-tracks]')].map(el => {
    const row = /** @type {HTMLElement} */ (el), ids = String(row.dataset.tracks).split(' '), b = row.getBoundingClientRect();
    const items = tracks.filter((/** @type {any} */ t) => ids.includes(t.id) && !t.locked).flatMap((/** @type {any} */ t) => {
      const sound = q.audioTracks.includes(t);
      return t.clips.filter((/** @type {any} */ c) => c.timelineStartUs < s.durationUs || !sound)
        .map((/** @type {any} */ c) => ({ id: c.id, startUs: c.timelineStartUs, endUs: sound ? Math.min(c.timelineEndUs, s.durationUs) : c.timelineEndUs }));
    }).sort((/** @type {any} */ a, /** @type {any} */ b) => a.startUs - b.startUs);
    return { top: b.top, bottom: b.bottom, items };
  });
}
/** 帯の横の位置（タイムラインの目盛りと同じ式）。 */
function view() {
  const r = $('strip').getBoundingClientRect(), e = edit(), rate = e.session.frameRate, v = { ...e.bridge.view(), width: r.width };
  const usPerFrame = 1e6 * rate.den / rate.num;
  return { left: r.left, width: r.width, usPerPx: usPerFrame / v.pxPerFrame, usAt: (/** @type {number} */ x) => xToFrame(x - r.left, v) * usPerFrame, xOf: (/** @type {number} */ us) => r.left + frameToX(usToFramePos(us, rate), v) };
}
/** 受け皿と印を置く範囲: 帯の横幅で、目盛りの下から欄の下まで。 */
function area() {
  const s = $('strip').getBoundingClientRect(), b = body.getBoundingClientRect(), f = $('timelineFrame').getBoundingClientRect();
  const top = Math.max(f.bottom, b.top);
  const head = $('strip').labelInset || 0; // 帯の左の端は、段の見出しの下にある。見出しのボタンには重ねない
  return { left: s.left + head, top, width: Math.max(0, s.width - head), height: Math.max(0, b.bottom - top) };
}
const place = (/** @type {HTMLElement} */ el, /** @type {{left: number, top: number, width: number, height: number}} */ r) => {
  const css = 'left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
  if (el.dataset.at !== css) { el.dataset.at = css; el.style.cssText = css; }
};

// ---- なぞる・動かす ----
/** @type {null|{id: number, kind: 'box'|'move', x: number, y: number, cx: number, cy: number, us: number, contentY: number, moved: boolean, hit: string|null, base: string[], deltaUs: number}} */
let drag = null;
let loopId = 0;

/** @param {any} ev @param {'box'|'move'} kind @param {string|null} hit */
function start(ev, kind, hit) {
  const v = view();
  drag = { id: ev.pointerId, kind, x: ev.clientX, y: ev.clientY, cx: ev.clientX, cy: ev.clientY, us: v.usAt(ev.clientX), contentY: ev.clientY + body.scrollTop, moved: false, hit, base: ids.slice(), deltaUs: 0 };
  let last = performance.now();
  const step = (/** @type {number} */ now) => {
    if (!drag || !edit()) return;
    const d = Math.max(0, Math.min(40, now - last)) / 1000;
    last = now;
    if (drag.moved) {
      const a = area(), near = (/** @type {number} */ dist, /** @type {number} */ zone) => Math.max(0, Math.min(1, (zone - dist) / zone));
      const hx = near(a.left + a.width - drag.cx, EDGE_PX) - near(drag.cx - a.left, EDGE_PX);
      const vy = near(a.top + a.height - drag.cy, EDGE_Y_PX) - near(drag.cy - a.top, EDGE_Y_PX);
      if (hx) { const e = edit(), px = e.bridge.view().pxPerFrame; jumpTo(e.session.clampFrame(e.bridge.getFrame()) + Math.sign(hx) * Math.max(1, Math.round(Math.abs(hx) * SPEED_X * d / px))); }
      if (vy && drag.kind === 'box') body.scrollTop += vy * SPEED_Y * d;
      update();
    }
    loopId = requestAnimationFrame(step);
  };
  loopId = requestAnimationFrame(step);
}
/** なぞった所から、選びか移動量を作り直す。 */
function update() {
  if (!drag) return;
  const v = view();
  if (drag.kind === 'box') {
    const y0 = drag.contentY - body.scrollTop, hits = boxHits(rows(), { us0: drag.us, us1: v.usAt(drag.cx), y0, y1: drag.cy });
    ids = expand([...drag.base, ...hits]);
    const a = area(), x0 = v.xOf(drag.us), l = Math.max(a.left, Math.min(x0, drag.cx)), r = Math.min(a.left + a.width, Math.max(x0, drag.cx));
    const t = Math.max(a.top, Math.min(y0, drag.cy)), b = Math.min(a.top + a.height, Math.max(y0, drag.cy));
    rect.hidden = false;
    rect.style.cssText = 'left:' + l + 'px;top:' + t + 'px;width:' + Math.max(0, r - l) + 'px;height:' + Math.max(0, b - t) + 'px';
    return;
  }
  const e = edit(), s = e.session, all = rows().flatMap(r => r.items), sel = all.filter(i => ids.includes(i.id));
  if (!sel.length) return;
  const first = Math.min(...sel.map(i => i.startUs));
  const q = s.project.sequences.find((/** @type {any} */ x) => x.id === s.project.activeSequenceId);
  const targets = [0, frameToUs(s.clampFrame(e.bridge.getFrame()), s.frameRate), ...(q.markers || []).map((/** @type {any} */ m) => m.timeUs), ...all.filter(i => !ids.includes(i.id)).flatMap(i => [i.startUs, i.endUs])];
  const raw = v.usAt(drag.cx) - drag.us;
  const snap = $('tlSnapBtn')?.getAttribute('aria-pressed') !== 'false' ? snapDelta(sel.flatMap(i => [i.startUs, i.endUs]), targets, raw, v.usPerPx) : { deltaUs: raw, snapped: false };
  // 吸い付かないときは、コマの位置にそろえる。0 より前には行かない
  const frame = Math.round(usToFramePos(first + snap.deltaUs, s.frameRate));
  drag.deltaUs = Math.max(0, snap.snapped ? first + snap.deltaUs : frameToUs(Math.max(0, frame), s.frameRate)) - first;
}
function stop() {
  cancelAnimationFrame(loopId);
  rect.hidden = true;
  drag = null;
}
/** 選んだ物をまとめて動かす。場面がほかの場面に重なるときは、近い境目へ並べ直す。 @param {number} deltaUs */
async function moveBy(deltaUs) {
  const first = Math.min(...rows().flatMap(r => r.items).filter(i => ids.includes(i.id)).map(i => i.startUs));
  const picked = ids.slice(), why = await blockedReason('moveSelection', { clipIds: picked, deltaUs });
  if (why) { w.__editorTracks.say(why); return; }
  const r = await w.__editorV5.apply('moveSelection', { clipIds: picked, deltaUs });
  if (!r.ok && r.code === 'OVERLAP') await w.__editorV5.apply('moveToHead', { clipIds: picked, atUs: first + deltaUs });
}
/** @param {any} ev */
function move(ev) {
  if (!drag || ev.pointerId !== drag.id) return;
  drag.cx = ev.clientX; drag.cy = ev.clientY;
  if (!drag.moved && !exceedsTap(drag.cx - drag.x, drag.cy - drag.y)) return;
  drag.moved = true;
  update();
}
/** @param {any} ev */
function up(ev) {
  if (!drag || ev.pointerId !== drag.id) return;
  const d = drag, cancelled = ev.type !== 'pointerup';
  if (!cancelled && d.moved) { drag.cx = ev.clientX; drag.cy = ev.clientY; update(); }
  const delta = d.deltaUs;
  stop();
  if (cancelled) { if (d.kind === 'box') ids = d.base; return; }
  if (d.kind === 'box' && !d.moved && d.hit) ids = toggle(ids, d.hit);
  if (d.kind === 'move' && d.moved && delta !== 0) void moveBy(delta);
  if (d.kind === 'move' && !d.moved && on() && d.hit) ids = toggle(ids, d.hit);
}
document.addEventListener('pointermove', move);
document.addEventListener('pointerup', up);
document.addEventListener('pointercancel', up);

layer.addEventListener('pointerdown', (/** @type {any} */ ev) => {
  if (drag || !edit() || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  ev.preventDefault();
  try { layer.setPointerCapture(ev.pointerId); } catch (_) { /* 取れなくても、document の受け取りで動く */ }
  const hit = hitAt(rows(), view().usAt(ev.clientX), ev.clientY);
  // 固定しているときは、選んだ物をつかむと移動。押している間は、いつもなぞって選ぶ
  start(ev, locked && !held && hit && ids.includes(hit) ? 'move' : 'box', hit);
});
// 選びを残したまま離したあと: 選んだ物をつかむと移動、ほかの所のタップで解除（横に送るのは今までどおり）
body.addEventListener('pointerdown', (/** @type {any} */ ev) => {
  if (on() || !ids.length || drag || !edit() || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  if (!ev.target.closest('.strip, .tl-join')) return;
  const hit = hitAt(rows(), view().usAt(ev.clientX), ev.clientY);
  if (hit && ids.includes(hit)) { ev.preventDefault(); ev.stopPropagation(); start(ev, 'move', hit); return; }
  const x = ev.clientX, y = ev.clientY, pointer = ev.pointerId;
  const done = (/** @type {any} */ e) => {
    if (e.pointerId !== pointer) return;
    document.removeEventListener('pointerup', done); document.removeEventListener('pointercancel', done);
    if (e.type === 'pointerup' && !exceedsTap(e.clientX - x, e.clientY - y)) clear();
  };
  document.addEventListener('pointerup', done); document.addEventListener('pointercancel', done);
}, true);

// ---- ボタン ----
let downAt = 0, used = false, wasLocked = false, pressed = /** @type {number|null} */ (null);
/** 選びを始める: 今 1 つ選んでいれば、それを引き継ぐ。 */
function begin() {
  const e = edit(), s = e.session;
  const one = s.selectedId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || s.selectedPhotoId || w.__ui2Tracks?.videoSel();
  if (!ids.length && one) ids = expand([one]);
  w.__ui2Tracks?.setVideoSel(null);
  return w.__editorTracks.select('scene', null);
}
/** 選びを終える: 1 つだけなら、いつもの選び方にする。 */
function end() {
  held = locked = false;
  if (ids.length !== 1) return;
  const id = ids[0];
  ids = [];
  w.__ui2Tracks?.select(id);
}
button.addEventListener('pointerdown', ev => {
  if (pressed !== null || !edit() || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  ev.preventDefault();
  if (!begin()) return;
  pressed = ev.pointerId; downAt = performance.now(); used = false; wasLocked = locked; held = true;
  try { button.setPointerCapture(ev.pointerId); } catch (_) { /* なくても動く */ }
});
/** @param {PointerEvent} ev */
function release(ev) {
  if (ev.pointerId !== pressed) return;
  pressed = null;
  const tap = ev.type === 'pointerup' && !used && performance.now() - downAt < TAP_MS;
  held = false;
  if (tap && !wasLocked) { locked = true; w.__editorTracks.say('複数選択: 帯をタップかなぞって選びます（もう一度ボタンを押すと終わり）。'); return; }
  end();
}
button.addEventListener('pointerup', release);
button.addEventListener('pointercancel', release);
button.addEventListener('contextmenu', ev => ev.preventDefault());
layer.addEventListener('pointerdown', () => { used = true; });
button.addEventListener('click', ev => { // キーボード
  if (ev.detail !== 0 || !edit()) return;
  if (locked) end(); else if (begin()) locked = true;
});

// ---- 削除 ----
const remove = $('ui2MultiDelete'), single = $('deleteBtn');
remove.addEventListener('click', async () => {
  if (!ids.length) return;
  const picked = ids.slice(), r = await w.__editorV5.apply('deleteSelection', { clipIds: picked, gapPolicy: $('rippleBox').checked ? 'ripple' : 'keep' });
  if (!r.ok) return;
  clear();
  w.__editorTracks.say(picked.length + ' 個を削除しました。');
});
document.addEventListener('keydown', ev => {
  if ((ev.key !== 'Delete' && ev.key !== 'Backspace') || !ids.length || /** @type {any} */ (ev.target).closest?.('input, textarea')) return;
  ev.preventDefault();
  remove.click();
});

w.__multi = {
  ids: () => ids.slice(),
  /** 貼った・複製した物を選び直す。 @param {string[]} next */
  set(next) { ids = expand(next); },
  clear
};

// ---- 毎フレーム ----
function draw() {
  const e = edit();
  if (owner !== e) { owner = e; clear(); stop(); }
  const s = e && e.session, list = e ? rows() : [];
  if (s && ids.length) {
    const q = s.project.sequences.find((/** @type {any} */ x) => x.id === s.project.activeSequenceId);
    const known = new Set([...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])].flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ c) => c.id)));
    if (ids.some(id => !known.has(id))) ids = ids.filter(id => known.has(id));
    // ほかの物を選んだら（帯の外からでも）、まとめての選びは終わり
    if (!on() && (s.selectedId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || s.selectedPhotoId || w.__ui2Tracks?.videoSel())) ids = [];
  }
  // コンパウンドの物を 1 つ選んだら、まとまり全部の選びにする
  const one = s && (s.selectedId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || s.selectedPhotoId || w.__ui2Tracks?.videoSel());
  if (one && !on() && !drag && !pointers.size && edit() && !w.__editorPage.isPlaying() && groups().some(g => g.clipIds.includes(one))) {
    w.__ui2Tracks?.setVideoSel(null);
    if (w.__editorTracks.select('scene', null)) ids = expand([one]);
  }
  drawCompounds(list);
  if (button.disabled !== !(s && s.clips.length)) button.disabled = !(s && s.clips.length);
  const lit = String(on());
  if (button.getAttribute('aria-pressed') !== lit) button.setAttribute('aria-pressed', lit);
  if (layer.hidden !== !on()) layer.hidden = !on();
  const show = !!s && (ids.length > 0 || on());
  if (chip.hidden !== !show) chip.hidden = !show;
  const whole = groups().some(g => g.clipIds.length === ids.length && g.clipIds.every(id => ids.includes(id)));
  const text = whole ? 'コンパウンド（' + ids.length + ' 個）' : ids.length + ' 個を選択中';
  if (count.textContent !== text) count.textContent = text;
  const many = ids.length > 0;
  if (single.hidden !== many) single.hidden = many;
  if (remove.hidden !== !many) remove.hidden = !many;
  if (!show) { marks.hidden = true; return; }
  const a = area(), v = view(), delta = drag && drag.kind === 'move' && drag.moved ? drag.deltaUs : 0;
  if (on()) place(layer, a);
  marks.hidden = false;
  place(marks, a);
  const boxes = list.flatMap(r => r.items.filter(i => ids.includes(i.id)).map(i => ({ id: i.id, x: v.xOf(i.startUs + delta) - a.left, w: v.xOf(i.endUs + delta) - v.xOf(i.startUs + delta), y: r.top - a.top + 2, h: r.bottom - r.top - 4 })));
  while (marks.children.length > boxes.length) marks.lastChild.remove();
  while (marks.children.length < boxes.length) marks.append(make('i', 'ms-mark'));
  boxes.forEach((b, i) => {
    const el = marks.children[i];
    el.dataset.id = b.id;
    el.style.cssText = 'left:' + b.x + 'px;top:' + b.y + 'px;width:' + b.w + 'px;height:' + b.h + 'px';
  });
}
/** まとまりの物の上の端に、細い印を出す（選んでいなくても分かるように）。 @param {ReturnType<typeof rows>} list */
function drawCompounds(list) {
  const members = new Set(groups().flatMap(g => g.clipIds));
  if (!members.size) { bands.hidden = true; return; }
  const a = area(), v = view();
  bands.hidden = false;
  place(bands, a);
  const boxes = list.flatMap(r => r.items.filter(i => members.has(i.id)).map(i => ({ id: i.id, x: v.xOf(i.startUs) - a.left, w: v.xOf(i.endUs) - v.xOf(i.startUs), y: r.top - a.top + 2 })));
  while (bands.children.length > boxes.length) bands.lastChild.remove();
  while (bands.children.length < boxes.length) bands.append(make('i', 'ms-band'));
  boxes.forEach((b, i) => {
    const el = bands.children[i];
    el.dataset.id = b.id;
    el.style.cssText = 'left:' + b.x + 'px;top:' + b.y + 'px;width:' + Math.max(0, b.w) + 'px';
  });
}
function tick() {
  requestAnimationFrame(tick);
  const f = /** @type {any} */ ($('timelineFrame')).contentWindow;
  if (f?.requestAnimationFrame && edit()) f.requestAnimationFrame(() => requestAnimationFrame(draw)); else draw();
}
tick();
