// タイムラインの下の、キーフレームの行（VS-69）。選んだ場面・重ねた写真の、点がある項目ごとに 1 行。点（ひし形）を横に動かすと時刻が変わる（moveKeyframe）。
// 横の位置は、帯と同じ式（真ん中が再生位置）。押すと、その点へ再生位置が移り、右に「カーブ」の欄が開く。点と点の間には進み方の形が出て、押すと、その間のカーブを直せる（VS-98）。クリップの外の時刻の点（長さ調整で隠れた分）は出さない。表示は textContent だけ。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { exceedsTap, frameToX, usToFramePos } from '../editor/strip-math.js';
import { PROPS, createPathOverlay, frameOfPoint, headOf, jumpTo, keyPoints, pointNear, segmentOf, setUi, svg, targetOf, ui } from './keyframes.js';
import { curvePath } from './curve-math.js';
import { showSide } from './shell.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage.get();
const make = (/** @type {string} */ tag, /** @type {string} */ className) => { const e = document.createElement(tag); e.className = className; return e; };

const lane = make('div', 'kf-lane'), toggle = /** @type {HTMLButtonElement} */ (make('button', 'btn kf-toggle')), rows = make('div', 'kf-rows'), note = make('span', 'kf-note');
toggle.type = 'button'; toggle.id = 'kfToggle';
note.setAttribute('role', 'status');
lane.append(rows);
lane.hidden = true;
// 開閉のボタンと知らせは、タイムラインの上の段の右端に置く（行を 1 段使わない）
toggle.hidden = true;
$('ui2KeyBtn').before(note);
$('ui2KeyBtn').after(toggle);

let open = true, revealed = 0;
toggle.addEventListener('click', () => { open = !open; drawn = ''; });

/** 指で動かしている点 @type {{pointerId: number, el: HTMLElement, clipId: string, property: string, timeUs: number, frame: number, to: number, x: number, y: number, moved: boolean, pxPerFrame: number}|null} */
let drag = null;
/** @param {any} e */
function onDown(e) {
  const el = e.target.closest('.kf-point'), t = targetOf();
  if (!el || !t || drag) return;
  e.preventDefault();
  const timeUs = Number(el.dataset.time), frame = frameOfPoint(t.clip, timeUs);
  drag = { pointerId: e.pointerId, el, clipId: t.clip.id, property: el.dataset.property, timeUs, frame, to: frame, x: e.clientX, y: e.clientY, moved: false, pxPerFrame: edit().bridge.view().pxPerFrame };
  el.setPointerCapture(e.pointerId);
  note.textContent = '';
}
/** @param {any} e */
function onMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const dx = e.clientX - drag.x, t = targetOf();
  if (!drag.moved && !exceedsTap(dx, e.clientY - drag.y)) return;
  drag.moved = true;
  if (!t || t.clip.id !== drag.clipId) return;
  const rate = edit().session.frameRate, first = frameAtOrAfter(t.clip.timelineStartUs, rate), last = frameAtOrAfter(t.clip.timelineEndUs, rate) - 1;
  drag.to = Math.max(first, Math.min(last, drag.frame + Math.round(dx / drag.pxPerFrame)));
}
/** @param {any} e */
function onUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag, t = targetOf();
  drag = null; drawn = '';
  if (!t || t.clip.id !== d.clipId) return;
  setUi({ property: d.property, clipId: d.clipId, timeUs: d.timeUs });
  if (!d.moved) { jumpTo(d.frame); setUi({ tools: true }); showSide('curve', true); return; }
  if (d.to === d.frame) return;
  const toTimeUs = frameToUs(d.to, edit().session.frameRate) - t.clip.timelineStartUs;
  if ((t.clip.keyframes?.[d.property] || []).some((/** @type {any} */ p) => p.timeUs === toTimeUs)) { note.textContent = '動かす先に、別の点があります。'; return; }
  void /** @type {any} */ (window).__editorV5.apply('moveKeyframe', { clipId: d.clipId, property: d.property, timeUs: d.timeUs, toTimeUs }).then((/** @type {any} */ r) => { if (r.ok) setUi({ clipId: d.clipId, timeUs: toTimeUs }); });
}
rows.addEventListener('pointerdown', onDown);
rows.addEventListener('pointermove', onMove);
rows.addEventListener('pointerup', onUp);
rows.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pointerId) { drag = null; drawn = ''; } });

let drawn = '', builtFor = '';
/** 出ている点 @type {{el: HTMLElement, timeUs: number, property: string}[]} */
let points = [];
/** 出ている「点と点の間」 @type {{el: HTMLElement, a: number, b: number, property: string}[]} */
let segs = [];
/** 点と点の間のボタン。再生位置は動かさない。 @param {any} clip @param {string} property @param {string} name @param {any} a @param {any} b */
function segButton(clip, property, name, a, b) {
  const el = /** @type {HTMLButtonElement} */ (make('button', 'kf-seg'));
  el.type = 'button';
  el.dataset.property = property; el.dataset.time = String(a.timeUs);
  el.setAttribute('aria-label', name + 'のカーブを開く');
  el.append(svg('svg', { viewBox: '0 0 100 44', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('path', { d: curvePath(a.ease, u => u * 100, v => 34 - v * 24) })));
  el.addEventListener('click', () => { setUi({ property, clipId: clip.id, timeUs: a.timeUs, tools: true }); showSide('curve', true); });
  segs.push({ el, a: a.timeUs, b: b.timeUs, property });
  return el;
}
function draw() {
  if (revealed !== ui.reveal) { revealed = ui.reveal; open = true; drawn = ''; }
  const e = edit(), t = e && targetOf(), has = !!t && PROPS.some(([p]) => keyPoints(t.clip, p).length);
  // 行は、キーフレームを直している間（「キーフレーム」を押してから「完了」まで）だけ出す
  const show = has && ui.tools;
  if (lane.hidden === show) lane.hidden = !show;
  if (toggle.hidden === show) toggle.hidden = !show;
  if (!t || !ui.tools) note.textContent = '';
  if (!t || !show) { drawn = builtFor = ''; points = []; segs = []; drag = null; return; }
  // 選んだものの帯のすぐ下に置く
  // 段の画面（tracks.js）があれば、その写真の段かメインの段のすぐ下
  const own = document.querySelector(t.kind !== 'scene' ? '.tl-row:has(.photo-clip.selected)' : '.tl-row-main');
  const after = own || (t.kind !== 'scene' ? $('photoRow') : document.querySelector('.strip-row'));
  if (after && after.nextSibling !== lane) after.after(lane);
  const list = PROPS.map(([p, name]) => ({ p, name, keys: keyPoints(t.clip, p).filter((/** @type {any} */ k) => k.timeUs >= 0 && k.timeUs < t.clip.timelineEndUs - t.clip.timelineStartUs) })).filter(r => keyPoints(t.clip, r.p).length);
  const built = JSON.stringify([open, t.clip.id, list.map(r => [r.p, r.keys.map((/** @type {any} */ k) => k.timeUs), keyPoints(t.clip, r.p).map((/** @type {any} */ k) => [k.timeUs, k.ease])])]);
  if (built !== builtFor && !drag) {
    builtFor = built;
    toggle.textContent = open ? '▼' : '▶';
    toggle.setAttribute('aria-label', 'キーフレームの行（' + list.length + ' 項目）を' + (open ? '閉じる' : '開く'));
    toggle.setAttribute('aria-expanded', String(open));
    rows.hidden = !open;
    points = []; segs = [];
    const len = t.clip.timelineEndUs - t.clip.timelineStartUs;
    rows.replaceChildren(...list.map(r => {
      const row = make('div', 'kf-row'), name = make('span', 'kf-row-name');
      row.dataset.property = r.p;
      name.textContent = r.name;
      const every = keyPoints(t.clip, r.p), between = every.slice(0, -1).flatMap((/** @type {any} */ a, /** @type {number} */ i) => (every[i + 1].timeUs > 0 && a.timeUs < len ? [segButton(t.clip, r.p, r.name, a, every[i + 1])] : []));
      row.append(...between, make('i', 'kf-head'), name, ...r.keys.map((/** @type {any} */ k, /** @type {number} */ i) => {
        const el = /** @type {HTMLButtonElement} */ (make('button', 'kf-point'));
        el.type = 'button';
        el.dataset.property = r.p; el.dataset.time = String(k.timeUs);
        el.setAttribute('aria-label', r.name + ' の点 ' + (i + 1));
        points.push({ el, timeUs: k.timeUs, property: r.p });
        return el;
      }));
      return row;
    }));
  }
  if (!open) return;
  const view = e.bridge.view(), width = rows.clientWidth, head = headOf(t.clip), rate = e.session.frameRate;
  const x = (/** @type {number} */ us) => frameToX(usToFramePos(t.clip.timelineStartUs + us, rate), { pos: view.pos, pxPerFrame: view.pxPerFrame, width });
  for (const s of segs) {
    // 点の行と同じ所にそろえる（クリップの外の点とは、外まで線を引いて、行の端で切る）
    const from = x(s.a), to = x(s.b), mine = s.property === ui.property ? segmentOf(t.clip, s.property) : null;
    s.el.style.transform = 'translateX(' + from + 'px)'; s.el.style.width = Math.max(0, to - from) + 'px';
    s.el.classList.toggle('on', !!mine && mine.a.timeUs === s.a);
  }
  for (const p of points) {
    const frame = drag && drag.moved && drag.el === p.el ? drag.to : usToFramePos(t.clip.timelineStartUs + p.timeUs, rate);
    p.el.style.transform = 'translateX(' + (frameToX(frame, { pos: view.pos, pxPerFrame: view.pxPerFrame, width }) - 22) + 'px)';
    p.el.classList.toggle('at-head', pointNear([p], head) !== undefined);
    p.el.classList.toggle('current', p.property === ui.property);
  }
}
const overlay = createPathOverlay();
function tick() { requestAnimationFrame(tick); draw(); overlay.draw(); }
tick();
