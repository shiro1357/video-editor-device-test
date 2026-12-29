// キーフレーム（VS-69）の共通の部分: 点の読み方、再生位置、点の打ち消し、曲線の欄、プレビューの通り道のつまみ。
// 編集は、editor/page.js の窓口（window.__editorV5）で COMMANDS_V5 の命令を 1 つ呼ぶだけ（1 回の操作が「元に戻す」1 回）。表示は textContent と SVG の要素だけ。
// 数値（曲線の既定値・つまみの大きさ・範囲）は、実験的な初期値。ループ（くり返し・往復）は、編集データに入れ場所が無いので作らない。
import { frameToUs } from '../edit-core/index.js';
import { sampleKeyframes } from '../project/index.js';

const edit = () => /** @type {any} */ (window).__editorPage.get();
const v5 = () => /** @type {any} */ (window).__editorV5;

export const PROPS = /** @type {const} */ ([['position', '位置'], ['scale', '大きさ'], ['rotation', '回転'], ['opacity', '不透明度']]);

/**
 * 「動かさない固定の値」の目印。不透明度と写真の回転は、値を直接変える命令が無いので、点 1 つで持つ（VS-65）。
 * この目印の付いた点が 1 つだけのときは、キーフレームではない（ひし形を出さない）。まっすぐと同じ曲線なので、点が 2 つ以上になっても動きは変わらない。
 */
export const STATIC_EASE = Object.freeze([0.123, 0.123, 0.877, 0.877]);
/** 進み方の名前と ease（undefined はまっすぐ）。 */
export const EASES = /** @type {const} */ ([['linear', 'まっすぐ', undefined], ['in', 'だんだん速く', [0.42, 0, 1, 1]], ['out', 'だんだん遅く', [0, 0, 0.58, 1]], ['inout', 'なめらか', [0.42, 0, 0.58, 1]], ['hold', '止めて切替', 'hold']]);

const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
/** @param {any} clip @param {string} property @returns {any[]} */
const all = (clip, property) => clip.keyframes?.[property] || [];
/** キーフレームとして扱う点（固定の値の 1 点は除く）。 @param {any} clip @param {string} property */
export const keyPoints = (clip, property) => { const p = all(clip, property); return p.length === 1 && same(p[0].ease, STATIC_EASE) ? [] : p; };
/** 進み方の名前。自由に変えた曲線は 'free'。 @param {any} ease */
export const easeName = ease => (same(ease, STATIC_EASE) ? 'linear' : EASES.find(([, , v]) => same(v, ease))?.[0] || 'free');

/** 右の欄とタイムラインの行が扱うもの: 選んでいる場面か、重ねた写真。 @returns {{kind: 'scene'|'photo', clip: any, name: string}|null} */
export function targetOf() {
  const e = edit();
  if (!e) return null;
  const s = e.session, scene = s.selected(), photo = s.selectedPhoto();
  if (scene) return { kind: 'scene', clip: scene, name: '場面 ' + (s.clips.indexOf(scene) + 1) };
  return photo ? { kind: 'photo', clip: photo.clip, name: '写真 ' + (s.photos.indexOf(photo) + 1) } : null;
}

/** 再生位置の、クリップの中の時刻。halfUs は 1 コマの半分（この中の点は「再生位置の点」）。 @param {any} clip */
export function headOf(clip) {
  const e = edit(), s = e.session, rate = s.frameRate;
  const localUs = frameToUs(s.clampFrame(e.bridge.getFrame()), rate) - clip.timelineStartUs;
  return { localUs, inside: localUs >= 0 && localUs < clip.timelineEndUs - clip.timelineStartUs, halfUs: Math.floor(frameToUs(1, rate) / 2) };
}
/** @param {readonly any[]} points @param {{localUs: number, halfUs: number}} head */
export const pointNear = (points, head) => points.find(p => Math.abs(p.timeUs - head.localUs) <= head.halfUs);

/** 再生位置の値（点があれば点から、無ければ transform から）。position・scale は {x, y}、ほかは {value}。 @param {any} clip @param {string} property @param {number} localUs */
export function valueAt(clip, property, localUs) {
  const p = all(clip, property), t = clip.transform;
  if (p.length) return sampleKeyframes(p, localUs);
  if (property === 'position') return { x: t.positionX, y: t.positionY };
  if (property === 'scale') return { x: t.scaleX, y: t.scaleY };
  return { value: property === 'rotation' ? t.rotationDeg : t.opacity };
}

/** 再生位置に点を打つ／消す。 @param {any} clip @param {string} property @returns {[string, any]|null} */
export function toggleCommand(clip, property) {
  const head = headOf(clip);
  if (!head.inside) return null;
  const real = pointNear(keyPoints(clip, property), head);
  if (real) return ['deleteKeyframe', { clipId: clip.id, property, timeUs: real.timeUs }];
  const at = pointNear(all(clip, property), head), timeUs = at ? at.timeUs : head.localUs;
  return ['addKeyframe', { clipId: clip.id, property, timeUs, ...valueAt(clip, property, timeUs), ease: null }];
}
/** 点のある項目の値を変える: 再生位置の点を書き換える（無ければ打つ）。 @param {any} clip @param {string} property @param {Record<string, number>} patch */
export function writeCommand(clip, property, patch) {
  const head = headOf(clip);
  if (!head.inside) return null;
  const near = pointNear(keyPoints(clip, property), head), timeUs = near ? near.timeUs : head.localUs;
  return /** @type {[string, any]} */ (['addKeyframe', { clipId: clip.id, property, timeUs, ...valueAt(clip, property, timeUs), ...patch }]);
}

/**
 * 再生位置をはさむ 2 つの点（進み方と通り道は、前の点が持つ）。点が 2 つ未満なら null。最後の点の上・後ろでは、最後の区間。
 * @param {any} clip @param {string} property
 */
export function segmentOf(clip, property) {
  const p = keyPoints(clip, property);
  if (p.length < 2) return null;
  const head = headOf(clip);
  let i = 0;
  while (i < p.length - 2 && p[i + 1].timeUs <= head.localUs + head.halfUs) i++;
  return { a: p[i], b: p[i + 1], index: i };
}

/** 今見ている項目と、プレビューに通り道を出すか。右の欄とタイムラインの行で共有する。 */
export const ui = { property: 'position', path: false, version: 0 };
/** @param {Partial<typeof ui>} change */
export const setUi = change => { Object.assign(ui, change); ui.version++; };

/** 再生位置を動かす（指で 1 コマ送ったのと同じ道で、絵と時刻も変わる）。 @param {number} frame */
export function jumpTo(frame) {
  const e = edit();
  if (!e || e.bridge.isTouching()) return;
  e.bridge.halt();
  e.bridge.flush();
  const to = e.session.clampFrame(frame);
  if (e.bridge.getFrame() === to || e.session.frameCount < 2) return;
  const d = /** @type {any} */ (document.getElementById('timelineFrame')).contentDocument;
  e.bridge.follow(to > 0 ? to - 1 : 1);
  d.getElementById(to > 0 ? 'fw' : 'bk').click();
}
/** 点の時刻のコマ番号。 @param {any} clip @param {number} timeUs */
export function frameOfPoint(clip, timeUs) {
  const r = edit().session.frameRate;
  return Math.round((clip.timelineStartUs + timeUs) * r.num / (r.den * 1e6));
}

const svg = (/** @type {string} */ tag, /** @type {Record<string, string|number>} */ attrs, /** @type {Element[]} */ ...children) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
};
/** 指でつまめる点（見える丸と、44px の当たり）。 */
const knob = (/** @type {string} */ name) => svg('g', { class: 'kf-knob', 'data-knob': name }, svg('circle', { class: 'kf-hit', r: 22 }), svg('circle', { class: 'kf-dot', r: 7 }));
const place = (/** @type {Element} */ el, /** @type {number} */ x, /** @type {number} */ y) => el.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
/**
 * つまみを指で動かす。動かしている間は move、離したら done（1 回）。途中でやめられたら cancel。
 * @param {Element} el @param {{move: (e: PointerEvent) => void, done: () => void, cancel: () => void}} o
 */
function dragKnob(el, o) {
  let id = /** @type {number|null} */ (null), moved = false;
  el.addEventListener('pointerdown', (/** @type {any} */ e) => {
    if (id !== null) return;
    e.preventDefault(); e.stopPropagation(); // 下の「映像を指で動かす」に渡さない
    id = e.pointerId; moved = false;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (/** @type {any} */ e) => { if (e.pointerId === id) { moved = true; o.move(e); } });
  el.addEventListener('pointerup', (/** @type {any} */ e) => { if (e.pointerId !== id) return; id = null; if (moved) o.done(); });
  el.addEventListener('pointercancel', (/** @type {any} */ e) => { if (e.pointerId !== id) return; id = null; o.cancel(); });
}

/**
 * 自由な曲線の欄: 2 つのつまみ (x1, y1)・(x2, y2) を持つ 3 次ベジェ。指を離したときに onCommit を 1 回。
 * @param {(ease: number[]) => void} onCommit
 */
export function createCurveBox(onCommit) {
  const W = 200, LOW = -0.5, HIGH = 1.5;
  const X = (/** @type {number} */ x) => x * W, Y = (/** @type {number} */ y) => (HIGH - y) / (HIGH - LOW) * W;
  const path = svg('path', { class: 'kf-curve' }), lines = [svg('line', { class: 'kf-arm' }), svg('line', { class: 'kf-arm' })], knobs = [knob('c1'), knob('c2')];
  const el = /** @type {SVGSVGElement} */ (svg('svg', { class: 'kf-curve-box', viewBox: '-30 -30 260 260', role: 'group', 'aria-label': '進み方の曲線' },
    svg('rect', { class: 'kf-unit', x: 0, y: Y(1), width: W, height: Y(0) - Y(1) }), ...lines, path, ...knobs));
  let ease = [0, 0, 1, 1], shown = ease;
  function paint() {
    const [x1, y1, x2, y2] = shown;
    path.setAttribute('d', 'M ' + X(0) + ' ' + Y(0) + ' C ' + X(x1) + ' ' + Y(y1) + ' ' + X(x2) + ' ' + Y(y2) + ' ' + X(1) + ' ' + Y(1));
    [[0, 0, x1, y1], [1, 1, x2, y2]].forEach(([ax, ay, x, y], i) => {
      for (const [k, v] of [['x1', X(ax)], ['y1', Y(ay)], ['x2', X(x)], ['y2', Y(y)]]) lines[i].setAttribute(/** @type {string} */ (k), String(v));
      place(knobs[i], X(x), Y(y));
    });
  }
  const round = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100;
  knobs.forEach((k, i) => dragKnob(k, {
    move: e => {
      const m = el.getScreenCTM();
      if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      shown = shown.slice();
      shown[i * 2] = round(p.x / W, 0, 1); shown[i * 2 + 1] = round(HIGH - p.y / W * (HIGH - LOW), LOW, HIGH);
      paint();
    },
    done: () => onCommit(shown),
    cancel: () => { shown = ease; paint(); }
  }));
  paint();
  return { el, /** @param {number[]} v */ set(v) { ease = shown = v; paint(); } };
}

// ---- プレビューの上の、通り道のつまみ ----
/**
 * 位置の通り道（path）を曲げるつまみを、プレビューの上に出す。ui.path がオンで、位置の点が 2 つ以上あるときだけ。
 * つまみ 1 は前の点からのずれ、つまみ 2 は次の点からのずれ（画面の画素）。指を離したときに setKeyframeCurve を 1 回。
 */
export function createPathOverlay() {
  const box = /** @type {HTMLElement} */ (document.getElementById('screenBox')), canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('screen'));
  const curve = svg('path', { class: 'kf-curve' }), arms = [svg('line', { class: 'kf-arm' }), svg('line', { class: 'kf-arm' })];
  const ends = [svg('rect', { class: 'kf-end', width: 10, height: 10 }), svg('rect', { class: 'kf-end', width: 10, height: 10 })], knobs = [knob('p1'), knob('p2')];
  const el = svg('svg', { class: 'kf-path', 'aria-label': '通り道' }, curve, ...arms, ...ends, ...knobs);
  el.style.display = 'none';
  box.append(el);
  /** 今出しているもの @type {{clipId: string, a: any, b: any, h: {x1: number, y1: number, x2: number, y2: number}, k: number, cx: number, cy: number}|null} */
  let shown = null;
  /** 指で動かしている間の値 @type {typeof shown} */
  let held = null;
  function paint() {
    const s = /** @type {NonNullable<typeof shown>} */ (held || shown);
    const P = (/** @type {number} */ x, /** @type {number} */ y) => [s.cx + x * s.k, s.cy + y * s.k];
    const a = P(s.a.x, s.a.y), b = P(s.b.x, s.b.y), c1 = P(s.a.x + s.h.x1, s.a.y + s.h.y1), c2 = P(s.b.x + s.h.x2, s.b.y + s.h.y2);
    curve.setAttribute('d', 'M ' + a + ' C ' + c1 + ' ' + c2 + ' ' + b);
    [[a, c1], [b, c2]].forEach(([from, to], i) => {
      for (const [n, v] of [['x1', from[0]], ['y1', from[1]], ['x2', to[0]], ['y2', to[1]]]) arms[i].setAttribute(/** @type {string} */ (n), String(v));
      ends[i].setAttribute('x', String(from[0] - 5)); ends[i].setAttribute('y', String(from[1] - 5));
      place(knobs[i], to[0], to[1]);
    });
  }
  knobs.forEach((k, i) => dragKnob(k, {
    move: e => {
      if (!shown) return;
      const s = held || { ...shown, h: { ...shown.h } }, r = box.getBoundingClientRect(), end = i ? s.b : s.a;
      const x = Math.round((e.clientX - r.left - s.cx) / s.k - end.x), y = Math.round((e.clientY - r.top - s.cy) / s.k - end.y);
      if (i) { s.h.x2 = x; s.h.y2 = y; } else { s.h.x1 = x; s.h.y1 = y; }
      held = s;
      paint();
    },
    done: () => {
      const s = held;
      held = null;
      if (s) void v5().apply('setKeyframeCurve', { clipId: s.clipId, property: 'position', timeUs: s.a.timeUs, path: s.h });
    },
    cancel: () => { held = null; if (shown) paint(); }
  }));
  let key = '';
  return {
    draw() {
      const e = edit(), t = ui.path ? targetOf() : null, seg = t && segmentOf(t.clip, 'position');
      if (!e || !t || !seg || /** @type {any} */ (window).__editorPage.isPlaying()) { shown = held = null; key = ''; if (el.style.display !== 'none') el.style.display = 'none'; return; }
      // canvas は「収める」で表示し、画面はその canvas の中央に収める（playback/draw-scene.js）
      const size = e.session.size, w = box.clientWidth, hh = box.clientHeight;
      const k = Math.min(w / canvas.width, hh / canvas.height) * Math.min(canvas.width / size.width, canvas.height / size.height);
      const { a, b } = seg, h = a.path || { x1: (b.x - a.x) / 3 || 100, y1: (b.y - a.y) / 3 || -100, x2: (a.x - b.x) / 3 || -100, y2: (a.y - b.y) / 3 || -100 };
      const next = JSON.stringify([t.clip.id, a, b, k, w, hh]);
      if (next !== key) { key = next; held = null; shown = { clipId: t.clip.id, a, b, h: { x1: h.x1, y1: h.y1, x2: h.x2, y2: h.y2 }, k, cx: w / 2, cy: hh / 2 }; paint(); }
      if (el.style.display !== '') el.style.display = '';
    }
  };
}
