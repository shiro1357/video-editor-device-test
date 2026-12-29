// 右の欄の「速度」に、速度カーブ（1 つの場面の中で速さを変える。VS-89）を足す: 見本 4 つと、点を指で動かせるグラフ。
// 横は場面の始まり〜終わり（元の動画の時刻で数えるので、点を動かしてもほかの点は横に動かない）、縦は速さ（0.1〜10 倍。1 倍が真ん中）。
// 編集は setSpeedCurve を 1 回呼ぶだけ（1 回の操作が「元に戻す」1 回。指で動かす間は絵だけ変え、離したときに 1 回）。表示は textContent と SVG の要素だけ。
// 見本の値・グラフの大きさは「実験的な初期値」。
import { contentUsAt, speedValue } from '../project/speed.js';
import { CURVE_LIMITS, curveLength, curvePercent } from '../project/speed-curve.js';
import { speedText } from '../editor/speed-panel.js';
import { frameToUs } from '../edit-core/index.js';
import { dragKnob, knob, place, svg } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const page = () => /** @type {any} */ (window).__editorPage;
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};

/** 点: x は場面の始まり 0〜終わり 1、percent は速さ。 @typedef {{x: number, percent: number}} Dot */
/** @type {readonly [string, string, readonly [number, number][]][]} */
const PRESETS = [
  ['up', 'だんだん速く', [[0, 50], [1, 200]]],
  ['down', 'だんだん遅く', [[0, 200], [1, 50]]],
  ['slow', '真ん中だけゆっくり', [[0, 100], [0.3, 100], [0.45, 30], [0.55, 30], [0.7, 100], [1, 100]]],
  ['hill', '山なり', [[0, 60], [0.5, 250], [1, 60]]]
];
const W = 200, H = 140, LOW = Math.log(CURVE_LIMITS.minPercent), HIGH = Math.log(CURVE_LIMITS.maxPercent);
const Y = (/** @type {number} */ percent) => (HIGH - Math.log(percent)) / (HIGH - LOW) * H;
/** 高さ → 速さ（%）。1 倍の近くは 100 に合わせる。 @param {number} y */
const percentAt = y => { const v = Math.exp(HIGH - Math.max(0, Math.min(H, y)) / H * (HIGH - LOW)); return Math.abs(Math.log(v / 100)) < 0.07 ? 100 : Math.max(CURVE_LIMITS.minPercent, Math.min(CURVE_LIMITS.maxPercent, v >= 100 ? Math.round(v / 10) * 10 : Math.round(v))); };

/** 選んでいる動画の場面。 */
const selected = () => { const c = page().get()?.session.selected(); return c && c.kind === 'video' ? c : null; };
/** @param {any} c @param {number} x */
const sourceOf = (c, x) => { const s = Math.round(x * (c.sourceOutUs - c.sourceInUs)); return c.reversed ? c.sourceOutUs - s : c.sourceInUs + s; };
/** @param {any} c @param {readonly Dot[]} dots 点の並び（編集データの形。元の時刻の順） */
const pointsOf = (c, dots) => dots.map(d => ({ sourceUs: sourceOf(c, d.x), percent: d.percent })).sort((a, b) => a.sourceUs - b.sourceUs);
/** 今の場面の点。使う範囲の外にある点（長さを縮めたあとなど）は出さず、端にその場所の速さの点を置く。 @param {any} c @returns {Dot[]} */
function dotsOf(c) {
  const { sourceInUs: a, sourceOutUs: b, speedCurve: curve } = c, constant = Math.max(CURVE_LIMITS.minPercent, Math.min(CURVE_LIMITS.maxPercent, Math.round(speedValue(c) * 100)));
  const at = (/** @type {number} */ s) => (curve ? Math.round(curvePercent(curve, s)) : constant);
  const list = [{ x: 0, percent: at(a) }, ...(curve || []).filter((/** @type {any} */ p) => p.sourceUs > a && p.sourceUs < b).map((/** @type {any} */ p) => ({ x: (p.sourceUs - a) / (b - a), percent: p.percent })), { x: 1, percent: at(b) }];
  return c.reversed ? list.map(d => ({ x: 1 - d.x, percent: d.percent })).reverse() : list;
}

const box = make('div', { id: 'speedCurve' }), choices = make('div', { class: 'kf-choices' }), tools = make('div', { class: 'kf-choices' }), text = make('p', { class: 'cv-text', id: 'curveText' });
const line = svg('path', { class: 'kf-curve' }), head = svg('line', { class: 'cv-head', y1: 0, y2: H }), dotsBox = svg('g', {});
const graph = /** @type {SVGSVGElement} */ (svg('svg', { class: 'kf-curve-box', id: 'curveGraph', viewBox: '-38 -24 268 188', role: 'group', 'aria-label': '速度カーブ。横は場面の始まりから終わり、縦は速さ' },
  svg('rect', { class: 'kf-unit', x: 0, y: 0, width: W, height: H }),
  ...[25, 50, 200, 400].map(p => svg('line', { class: 'cv-grid', x1: 0, x2: W, y1: Y(p), y2: Y(p) })), svg('line', { class: 'cv-grid one', x1: 0, x2: W, y1: Y(100), y2: Y(100) }),
  ...[[1000, '10倍'], [100, '1倍'], [10, '0.1倍']].map(([p, t]) => { const e = svg('text', { class: 'cv-axis', x: -11, y: Y(Number(p)) + 4, 'text-anchor': 'end' }); e.textContent = String(t); return e; }),
  head, line, dotsBox));
const button = (/** @type {any} */ parent, /** @type {string} */ id, /** @type {string} */ label, /** @type {() => void} */ run) => { const b = make('button', { type: 'button', class: 'btn', id }, label); b.addEventListener('click', run); parent.append(b); return b; };
for (const [id, label, dots] of PRESETS) button(choices, 'curve-' + id, label, () => send(dots.map(([x, percent]) => ({ x, percent }))));
const addBtn = button(tools, 'curveAdd', '点を足す', addDot), removeBtn = button(tools, 'curveRemove', '点を消す', removeDot), noneBtn = button(tools, 'curveNone', 'カーブをやめる', () => send(null));
box.append(make('div', { class: 'cv-title' }, '速度カーブ（途中で速さを変える）'), choices, graph, text, tools);
$('speedPanel').append(box);

/** 今出している点と、選んでいる点の番号 @type {Dot[]} */ let dots = [];
let chosen = -1, drawn = '', holding = false;

/** @param {Dot[]|null} next null はカーブをやめる（1 倍に戻る） */
function send(next) {
  const c = selected();
  if (!c || !page().idle()) { drawn = ''; return; }
  void /** @type {any} */ (window).__editorV5.apply('setSpeedCurve', { clipId: c.id, points: next && pointsOf(c, next), gapPolicy: $('rippleBox').checked ? 'ripple' : 'keep' }).then(() => { drawn = ''; });
}
/** 再生位置の x（場面の外なら null）。 @param {any} c */
function headX(c) {
  const e = page().get(), t = frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate);
  return t < c.timelineStartUs || t >= c.timelineEndUs ? null : contentUsAt(c, t) / (c.sourceOutUs - c.sourceInUs);
}
/** 点を足す: 再生位置（近くに点があれば、いちばん広い間の真ん中）に、今の線の上の速さで。 */
function addDot() {
  const c = selected();
  if (!c || dots.length >= CURVE_LIMITS.maxPoints) return;
  let x = headX(c);
  if (x === null || dots.some(d => Math.abs(d.x - Number(x)) < 0.04)) {
    let i = 1;
    for (let k = 2; k < dots.length; k++) if (dots[k].x - dots[k - 1].x > dots[i].x - dots[i - 1].x) i = k;
    x = (dots[i].x + dots[i - 1].x) / 2;
  }
  const added = { x, percent: Math.round(curvePercent(pointsOf(c, dots), sourceOf(c, x))) }, next = [...dots, added].sort((a, b) => a.x - b.x);
  chosen = next.indexOf(added);
  send(next);
}
/** 選んだ点を消す（両端の点は消せない）。 */
function removeDot() {
  if (chosen <= 0 || chosen >= dots.length - 1) return;
  const next = dots.filter((_, i) => i !== chosen);
  chosen = -1;
  send(next);
}

/** 線・点・文を描く。 @param {any} c */
function paint(c) {
  const curve = pointsOf(c, dots), step = 100;
  line.setAttribute('d', Array.from({ length: step + 1 }, (_, i) => (i ? 'L ' : 'M ') + (i / step * W) + ' ' + Y(curvePercent(curve, sourceOf(c, i / step))).toFixed(2)).join(' '));
  [...dotsBox.children].forEach((k, i) => { place(k, dots[i].x * W, Y(dots[i].percent)); k.classList.toggle('on', i === chosen); });
  const lengthUs = curveLength(curve, c.sourceInUs, c.sourceOutUs), on = !!c.speedCurve || holding;
  text.textContent = (chosen >= 0 && dots[chosen] ? '選んだ点: ' + speedText(dots[chosen].percent / 100) + '。' : '') +
    (on ? '平均 ' + speedText((c.sourceOutUs - c.sourceInUs) / lengthUs) + '・長さ ' + (lengthUs / 1e6).toFixed(1) + ' 秒' : '見本を選ぶか、点を上下に動かすと、途中で速さが変わります。');
  removeBtn.disabled = off || chosen <= 0 || chosen >= dots.length - 1;
}
/** 点の数に合わせて、つまみを作り直す。 */
const rebuild = () => dotsBox.replaceChildren(...dots.map((_, i) => knob('s' + i)));
/** 指の場所（グラフの中の座標）。 @param {PointerEvent} e */
const pointOf = e => { const m = graph.getScreenCTM(); return m && new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); };
/** 指で動かす前の点 @type {Dot[]} */ let before = [];
// 点が近いと 44px の当たりが重なるので、指にいちばん近い点をつかむ（dragKnob より先に決める）
dotsBox.addEventListener('pointerdown', (/** @type {any} */ e) => {
  const c = selected(), p = pointOf(e);
  if (!c || !p || holding) return;
  const far = dots.map(d => Math.hypot(d.x * W - p.x, Y(d.percent) - p.y));
  before = dots; chosen = far.indexOf(Math.min(...far));
  paint(c);
});
dragKnob(dotsBox, {
  move: e => {
    const c = selected(), p = pointOf(e), i = chosen;
    if (!c || !p || !dots[i]) return;
    holding = true;
    const end = i === 0 || i === dots.length - 1, gap = end ? 0 : Math.min(0.01, (dots[i + 1].x - dots[i - 1].x) / 3);
    // 両端の点は上下だけ。中の点は、となりの点を追いこさない
    const x = end ? dots[i].x : Math.max(dots[i - 1].x + gap, Math.min(dots[i + 1].x - gap, p.x / W));
    dots = dots.map((d, n) => (n === i ? { x, percent: percentAt(p.y) } : d));
    paint(c);
  },
  done: () => { holding = false; send(dots); },
  cancel: () => { holding = false; dots = before; drawn = ''; }
});

let off = false, shownId = '';
function draw() {
  requestAnimationFrame(draw);
  if ($('speedPanel').hidden) { drawn = ''; holding = false; return; }
  const c = selected();
  if (!c) return;
  const x = headX(c), at = ((x || 0) * W).toFixed(1);
  if (head.getAttribute('x1') !== at || (x === null) !== (head.style.display === 'none')) { head.style.display = x === null ? 'none' : ''; head.setAttribute('x1', at); head.setAttribute('x2', at); }
  if (holding) return;
  const key = [c.id, c.sourceInUs, c.sourceOutUs, c.timelineStartUs, c.timelineEndUs, !!c.reversed, JSON.stringify(c.speedCurve || null), !page().idle()].join('|');
  if (key === drawn) return;
  drawn = key;
  off = !page().idle();
  const count = dots.length;
  dots = dotsOf(c);
  if (shownId !== c.id || (chosen >= dots.length)) chosen = -1;
  shownId = c.id;
  if (count !== dots.length || dotsBox.childElementCount !== dots.length) rebuild();
  graph.classList.toggle('cv-off', off);
  for (const b of box.querySelectorAll('button')) b.disabled = off;
  addBtn.disabled = off || dots.length >= CURVE_LIMITS.maxPoints;
  noneBtn.disabled = off || !c.speedCurve;
  paint(c);
}
draw();
