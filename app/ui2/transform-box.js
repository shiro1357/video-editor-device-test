// プレビューの上の、選んでいる場面・重ねた写真・重ねた動画の枠。中を指で動かすと位置、角の点で大きさ（縦横の比はそのまま）、端の真ん中の点でその向きの大きさが変わる。中心には十字。
// 画面の絵をタップすると、その場所のいちばん手前の場面・写真・動画を選ぶ。
// 位置か大きさに点（キーフレーム）があれば、再生位置の点を書き換える（無ければ打つ）。指を離したときに命令を 1 回（「元に戻す」1 回）。
// 動かしている間は、engine の見本（setOverlayPreview の override）で絵も動かす。数値（範囲・点の大きさ）は実験的な初期値。
import { layerState } from '../gpu/animation.js';
import { mapper, pictureSize } from './mask-math.js';
import { headOf, keyPoints, svg, targetOf, valueAt, writeCommand } from './keyframes.js';
import { frameToUs } from '../edit-core/index.js';
import { cornersOnScreen, movedPosition, scaledBy, stretchedBy } from './transform-math.js';
import { exceedsTap } from '../editor/strip-math.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const box = /** @type {HTMLElement} */ ($('screenBox')), canvas = /** @type {HTMLCanvasElement} */ ($('screen'));

const outline = svg('polygon', { class: 'tb-outline' });
const handles = [0, 1, 2, 3].map(i => svg('g', { class: 'tb-handle', 'data-corner': i }, svg('circle', { class: 'tb-hit', r: 22 }), svg('rect', { class: 'tb-dot', x: -8, y: -8, width: 16, height: 16 })));
/** 端の真ん中の点（上・右・下・左） */
const sides = (/** @type {const} */ (['y', 'x', 'y', 'x'])).map((axis, i) => svg('g', { class: 'tb-handle tb-side', 'data-side': i, 'data-axis': axis }, svg('circle', { class: 'tb-hit', r: 22 }), svg('rect', { class: 'tb-dot', x: -6, y: -6, width: 12, height: 12 })));
const cross = svg('path', { class: 'tb-cross', d: 'M -14 0 H 14 M 0 -14 V 14' });
const el = svg('svg', { class: 'tb-box', 'aria-label': '選んでいる素材の枠。中を動かすと位置、角を動かすと大きさ、端の真ん中を動かすと縦か横の大きさが変わります' }, outline, cross, ...sides, ...handles);
el.style.display = 'none';
box.append(el);

/** 今出している枠 @type {any} */
let shown = null;
/** 指で動かしている間 @type {any} */
let drag = null;

const trackLocked = (/** @type {any} */ seq, /** @type {string} */ id) => Object.values(seq).some((/** @type {any} */ list) => Array.isArray(list) && list.some((/** @type {any} */ t) => t?.locked && t.clips?.some((/** @type {any} */ c) => c.id === id)));

/** 画面の絵に触れる状態か（再生中、ペンのマスク・追いかけの指定中、素材のプレビュー中、書き出し画面では触れない）。 */
function usable() {
  const e = edit(), page = /** @type {any} */ (window).__editorPage;
  if (!e || page.isPlaying() || !page.idle()) return null;
  return document.body.classList.contains('ex2-open') || box.querySelector('#mkStage:not([hidden]):not(.mk-look), #mlPreview:not([hidden])') ? null : e;
}
const sequenceOf = (/** @type {any} */ s) => s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.activeSequenceId);
/** 編集の画面の 1 画素が、枠の中の何画素か。絵は canvas に収めて、canvas は枠の中央に収める。 @param {{width: number, height: number}} size */
const zoomOf = size => Math.min(box.clientWidth / canvas.width, box.clientHeight / canvas.height) * Math.min(canvas.width / size.width, canvas.height / size.height);
const fitOf = (/** @type {any} */ seq, /** @type {boolean} */ scene) => /** @type {'contain'|'cover'} */ (scene && seq.fit === 'cover' ? 'cover' : 'contain');

/** 今、枠を出せるなら、その材料。 */
function read() {
  const e = usable();
  if (!e) return null;
  const t = targetOf();
  if (!t) return null;
  const s = e.session, head = headOf(t.clip), seq = sequenceOf(s);
  const asset = s.project.assets.find((/** @type {any} */ a) => a.id === t.clip.assetId);
  if (!head.inside || !asset || trackLocked(seq, t.clip.id)) return null;
  const size = s.size, w = box.clientWidth, h = box.clientHeight;
  const k = zoomOf(size);
  if (!(k > 0)) return null;
  return { e, t, size, w, h, k, us: frameToUs(s.clampFrame(e.bridge.getFrame()), s.frameRate), picture: pictureSize(asset), fit: fitOf(seq, t.kind === 'scene'), localUs: head.localUs };
}
/** 枠を描く。clip は、見せたい形（動かしている間は、見本の値を入れたもの）。 @param {any} v @param {any} clip */
function paint(v, clip) {
  const points = cornersOnScreen(mapper(clip, v.picture, v.size, v.fit, v.us), clip.look?.crop, v);
  outline.setAttribute('points', points.map(p => p.x + ',' + p.y).join(' '));
  // 角が画面の外に出ても、つまめるように、画面の内側に寄せる
  const at = (/** @type {Element} */ node, /** @type {{x: number, y: number}} */ p) => node.setAttribute('transform', 'translate(' + Math.max(10, Math.min(v.w - 10, p.x)) + ' ' + Math.max(10, Math.min(v.h - 10, p.y)) + ')');
  points.forEach((p, i) => at(handles[i], p));
  // 端の真ん中の点。辺が短いときは、角や中と重ならないように出さない
  points.forEach((p, i) => {
    const q = points[(i + 1) % 4];
    sides[i].style.display = Math.hypot(q.x - p.x, q.y - p.y) < 70 ? 'none' : '';
    at(sides[i], { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
  cross.setAttribute('transform', 'translate(' + (points[0].x + points[2].x) / 2 + ' ' + (points[0].y + points[2].y) / 2 + ')');
}
/** 指の位置（プレビューの拡大の分を戻した、枠の中の画素）。 @param {any} ev */
function local(ev) {
  const r = box.getBoundingClientRect(), z = r.width / box.offsetWidth || 1;
  return { x: (ev.clientX - r.left) / z - box.clientLeft, y: (ev.clientY - r.top) / z - box.clientTop };
}
const preview = (/** @type {any} */ e, /** @type {any} */ value) => { e.engine.setOverlayPreview(value); };

/** 動かしている値を入れた、見本のクリップ。 @param {any} d */
function withValues(d) {
  const { position, scale, ...keyframes } = d.v.t.clip.keyframes || {};
  return { ...d.v.t.clip, keyframes, transform: { ...d.v.t.clip.transform, ...d.override } };
}

el.addEventListener('pointerdown', (/** @type {any} */ ev) => {
  const v = shown, handle = ev.target.closest('.tb-handle');
  if (!v || drag || !(handle || ev.target === outline) || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  ev.preventDefault(); ev.stopPropagation(); // 下の「写真・文字を指で動かす」に渡さない
  if (!v.e.bridge.halt()) return;
  const clip = v.t.clip, position = /** @type {any} */ (valueAt(clip, 'position', v.localUs)), scale = /** @type {any} */ (valueAt(clip, 'scale', v.localUs));
  const state = layerState(clip, v.us, v.size), start = local(ev);
  drag = {
    id: ev.pointerId, v, start, mode: handle ? 'scale' : 'position', axis: /** @type {'x'|'y'|null} */ (handle?.dataset.axis || null), rotation: state.rotationDeg, position, scale, moved: false,
    /** 拡大の中心（アンカー）の、枠の中の位置 */
    center: { x: v.w / 2 + state.positionX * v.k, y: v.h / 2 + state.positionY * v.k },
    override: { positionX: position.x, positionY: position.y, scaleX: scale.x, scaleY: scale.y }
  };
  try { el.setPointerCapture(ev.pointerId); } catch (_) { /* 取れなくても続ける */ }
});
el.addEventListener('pointermove', (/** @type {any} */ ev) => {
  const d = drag;
  if (!d || ev.pointerId !== d.id) return;
  const p = local(ev);
  if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < 4) return;
  d.moved = true;
  if (d.mode === 'position') {
    const next = movedPosition(d.position, (p.x - d.start.x) / d.v.k, (p.y - d.start.y) / d.v.k, d.v.size);
    d.override = { ...d.override, positionX: next.x, positionY: next.y };
  } else if (d.axis) {
    const value = stretchedBy(d.scale[d.axis], d.start, p, d.center, d.axis, d.rotation);
    d.override = { ...d.override, [d.axis === 'x' ? 'scaleX' : 'scaleY']: value };
  } else {
    const next = scaledBy(d.scale, d.start, p, d.center);
    d.override = { ...d.override, scaleX: next.x, scaleY: next.y };
  }
  paint(d.v, withValues(d));
  preview(d.v.e, { clipId: d.v.t.clip.id, override: d.override });
});
/** @param {any} ev @param {boolean} ok */
async function end(ev, ok) {
  const d = drag;
  if (!d || ev.pointerId !== d.id) return;
  drag = null;
  if (!d.moved) return;
  const { t, e } = d.v, o = d.override;
  const property = d.mode, values = property === 'position' ? { x: o.positionX, y: o.positionY } : { x: o.scaleX, y: o.scaleY };
  const same = property === 'position' ? values.x === d.position.x && values.y === d.position.y : values.x === d.scale.x && values.y === d.scale.y;
  if (!ok || same || edit() !== e) { preview(e, null); return; }
  const made = keyPoints(t.clip, property).length ? writeCommand(t.clip, property, values)
    : [t.kind === 'scene' ? 'setSceneLook' : 'setOverlayClip', { clipId: t.clip.id, transform: property === 'position' ? { positionX: values.x, positionY: values.y } : { scaleX: values.x, scaleY: values.y } }];
  const r = made && await /** @type {any} */ (window).__editorV5.apply(made[0], made[1]);
  if (!r || !r.ok) preview(e, null);
}
el.addEventListener('pointerup', (/** @type {any} */ ev) => void end(ev, true));
el.addEventListener('pointercancel', (/** @type {any} */ ev) => void end(ev, false));
el.addEventListener('lostpointercapture', (/** @type {any} */ ev) => void end(ev, false));

// ---- 画面の絵をタップして選ぶ ----
/** 触り始めた所 @type {{id: number, x: number, y: number}|null} */
let tap = null;
/** 枠の中の点にある、いちばん手前の場面・写真・動画のクリップの ID（無ければ null）。 @param {any} e @param {{x: number, y: number}} p */
function clipAtPoint(e, p) {
  const s = e.session, seq = sequenceOf(s), size = s.size, k = zoomOf(size), us = frameToUs(s.clampFrame(e.bridge.getFrame()), s.frameRate);
  const x = (p.x - box.clientWidth / 2) / k + size.width / 2, y = (p.y - box.clientHeight / 2) / k + size.height / 2;
  if (!(k > 0) || x < 0 || y < 0 || x > size.width || y > size.height) return null;
  const now = (/** @type {any} */ c) => c.timelineStartUs <= us && us < c.timelineEndUs, list = e.engine.getPlaylist();
  if (!list) return null;
  const clips = seq.videoTracks.flatMap((/** @type {any} */ t) => t.clips);
  // 重ねた物（手前から）→ 場面（混ざる時間は、後ろの場面が先）
  const order = [...(list.overlays || []).filter(now).map((/** @type {any} */ o) => ({ id: o.clipId, scene: false })).reverse(), ...list.clips.filter(now).map((/** @type {any} */ c) => ({ id: c.clipId, scene: true })).reverse()];
  for (const { id, scene } of order) {
    const clip = clips.find((/** @type {any} */ c) => c.id === id), asset = clip && s.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
    if (!asset || layerState(clip, us, size).opacity === 0) continue;
    const q = mapper(clip, pictureSize(asset), size, fitOf(seq, scene), us).toSource(x, y), crop = clip.look?.crop;
    if (q.u >= (crop?.left || 0) && q.u <= 1 - (crop?.right || 0) && q.v >= (crop?.top || 0) && q.v <= 1 - (crop?.bottom || 0)) return id;
  }
  return null;
}
box.addEventListener('pointerdown', (/** @type {any} */ ev) => {
  const onPicture = ev.target === canvas || (el.contains(ev.target) && !ev.target.closest('.tb-handle'));
  tap = ev.isPrimary && onPicture && (ev.pointerType !== 'mouse' || ev.button === 0) ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY } : null;
}, true);
box.addEventListener('pointercancel', () => { tap = null; }, true);
box.addEventListener('pointerup', (/** @type {any} */ ev) => {
  const from = tap;
  tap = null;
  if (!from || ev.pointerId !== from.id || exceedsTap(ev.clientX - from.x, ev.clientY - from.y)) return;
  const e = usable(), id = e && clipAtPoint(e, local(ev));
  if (!id || targetOf()?.clip.id === id || !e.bridge.halt()) return;
  /** @type {any} */ (window).__ui2Tracks?.select(id);
}, true);

function draw() {
  requestAnimationFrame(draw);
  if (drag) {
    if (edit() === drag.v.e) return;
    drag = null;
  }
  shown = read();
  const display = shown ? '' : 'none';
  if (el.style.display !== display) el.style.display = display;
  box.classList.toggle('tb-on', !!shown); // 枠を出している間は、指の動きを画面の移動（スクロール）に取られない
  if (shown) paint(shown, shown.t.clip);
}
draw();
