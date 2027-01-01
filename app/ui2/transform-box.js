// プレビューの上の、選んでいる場面・重ねた写真・重ねた動画の枠。中を指で動かすと位置、角の点を指で動かすと大きさ（縦横の比はそのまま）が変わる。
// 位置か大きさに点（キーフレーム）があれば、再生位置の点を書き換える（無ければ打つ）。指を離したときに命令を 1 回（「元に戻す」1 回）。
// 動かしている間は、engine の見本（setOverlayPreview の override）で絵も動かす。数値（範囲・点の大きさ）は実験的な初期値。
import { layerState } from '../gpu/animation.js';
import { mapper, pictureSize } from './mask-math.js';
import { headOf, keyPoints, svg, targetOf, valueAt, writeCommand } from './keyframes.js';
import { frameToUs } from '../edit-core/index.js';
import { cornersOnScreen, movedPosition, scaledBy } from './transform-math.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const box = /** @type {HTMLElement} */ ($('screenBox')), canvas = /** @type {HTMLCanvasElement} */ ($('screen'));

const outline = svg('polygon', { class: 'tb-outline' });
const handles = [0, 1, 2, 3].map(i => svg('g', { class: 'tb-handle', 'data-corner': i }, svg('circle', { class: 'tb-hit', r: 22 }), svg('rect', { class: 'tb-dot', x: -8, y: -8, width: 16, height: 16 })));
const el = svg('svg', { class: 'tb-box', 'aria-label': '選んでいる素材の枠。中を動かすと位置、角を動かすと大きさが変わります' }, outline, ...handles);
el.style.display = 'none';
box.append(el);

/** 今出している枠 @type {any} */
let shown = null;
/** 指で動かしている間 @type {any} */
let drag = null;

const trackLocked = (/** @type {any} */ seq, /** @type {string} */ id) => Object.values(seq).some((/** @type {any} */ list) => Array.isArray(list) && list.some((/** @type {any} */ t) => t?.locked && t.clips?.some((/** @type {any} */ c) => c.id === id)));

/** 今、枠を出せるなら、その材料。 */
function read() {
  const e = edit();
  if (!e || /** @type {any} */ (window).__editorPage.isPlaying() || !/** @type {any} */ (window).__editorPage.idle()) return null;
  // ペンのマスク・追いかけの指定中、素材のプレビュー中、書き出し画面では出さない
  if (document.body.classList.contains('ex2-open') || box.querySelector('#mkStage:not([hidden]):not(.mk-look), #mlPreview:not([hidden])')) return null;
  const t = targetOf();
  if (!t) return null;
  const s = e.session, head = headOf(t.clip), seq = s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.activeSequenceId);
  const asset = s.project.assets.find((/** @type {any} */ a) => a.id === t.clip.assetId);
  if (!head.inside || !asset || trackLocked(seq, t.clip.id)) return null;
  const size = s.size, w = box.clientWidth, h = box.clientHeight;
  const k = Math.min(w / canvas.width, h / canvas.height) * Math.min(canvas.width / size.width, canvas.height / size.height);
  if (!(k > 0)) return null;
  return { e, t, size, w, h, k, us: frameToUs(s.clampFrame(e.bridge.getFrame()), s.frameRate), picture: pictureSize(asset), fit: /** @type {'contain'|'cover'} */ (t.kind === 'scene' && seq.fit === 'cover' ? 'cover' : 'contain'), localUs: head.localUs };
}
/** 枠を描く。clip は、見せたい形（動かしている間は、見本の値を入れたもの）。 @param {any} v @param {any} clip */
function paint(v, clip) {
  const points = cornersOnScreen(mapper(clip, v.picture, v.size, v.fit, v.us), clip.look?.crop, v);
  outline.setAttribute('points', points.map(p => p.x + ',' + p.y).join(' '));
  // 角が画面の外に出ても、つまめるように、画面の内側に寄せる
  points.forEach((p, i) => handles[i].setAttribute('transform', 'translate(' + Math.max(10, Math.min(v.w - 10, p.x)) + ' ' + Math.max(10, Math.min(v.h - 10, p.y)) + ')'));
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
    id: ev.pointerId, v, start, mode: handle ? 'scale' : 'position', position, scale, moved: false,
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
