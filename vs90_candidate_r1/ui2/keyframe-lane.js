// タイムラインの下の、キーフレームの行（VS-69）。選んだ場面・重ねた写真の、点がある項目ごとに 1 行。点（ひし形）を横に動かすと時刻が変わる（moveKeyframe）。
// 横の位置は、帯と同じ式（真ん中が再生位置）。押すと、その点へ再生位置が移る。クリップの外の時刻の点（長さ調整で隠れた分）は出さない。表示は textContent だけ。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { exceedsTap, frameToX, usToFramePos } from '../editor/strip-math.js';
import { PROPS, createPathOverlay, frameOfPoint, headOf, jumpTo, keyPoints, pointNear, setUi, targetOf, ui } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage.get();
const make = (/** @type {string} */ tag, /** @type {string} */ className) => { const e = document.createElement(tag); e.className = className; return e; };

const lane = make('div', 'kf-lane'), toggle = /** @type {HTMLButtonElement} */ (make('button', 'ui2-tool kf-toggle')), rows = make('div', 'kf-rows'), note = make('span', 'kf-note');
toggle.type = 'button'; toggle.id = 'kfToggle';
note.setAttribute('role', 'status');
const bar = make('div', 'kf-bar');
bar.append(toggle, note);
lane.append(bar, rows);
lane.hidden = true;

let open = true;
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
  setUi({ property: d.property });
  if (!d.moved) { jumpTo(d.frame); return; }
  if (d.to === d.frame) return;
  const toTimeUs = frameToUs(d.to, edit().session.frameRate) - t.clip.timelineStartUs;
  if ((t.clip.keyframes?.[d.property] || []).some((/** @type {any} */ p) => p.timeUs === toTimeUs)) { note.textContent = '動かす先に、別の点があります。'; return; }
  void /** @type {any} */ (window).__editorV5.apply('moveKeyframe', { clipId: d.clipId, property: d.property, timeUs: d.timeUs, toTimeUs });
}
rows.addEventListener('pointerdown', onDown);
rows.addEventListener('pointermove', onMove);
rows.addEventListener('pointerup', onUp);
rows.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pointerId) { drag = null; drawn = ''; } });

let drawn = '', builtFor = '';
/** 出ている点 @type {{el: HTMLElement, timeUs: number, property: string}[]} */
let points = [];
function draw() {
  const e = edit(), t = e && targetOf(), has = !!t && PROPS.some(([p]) => keyPoints(t.clip, p).length);
  if (lane.hidden === has) lane.hidden = !has;
  if (!t || !has) { drawn = builtFor = ''; points = []; drag = null; note.textContent = ''; return; }
  // 選んだものの帯のすぐ下に置く
  // 段の画面（tracks.js）があれば、その写真の段かメインの段のすぐ下
  const own = document.querySelector(t.kind === 'photo' ? '.tl-row:has(.photo-clip.selected)' : '.tl-row-main');
  const after = own || (t.kind === 'photo' ? $('photoRow') : document.querySelector('.strip-row'));
  if (after && after.nextSibling !== lane) after.after(lane);
  const list = PROPS.map(([p, name]) => ({ p, name, keys: keyPoints(t.clip, p).filter((/** @type {any} */ k) => k.timeUs >= 0 && k.timeUs < t.clip.timelineEndUs - t.clip.timelineStartUs) })).filter(r => keyPoints(t.clip, r.p).length);
  const built = JSON.stringify([open, t.clip.id, list.map(r => [r.p, r.keys.map((/** @type {any} */ k) => k.timeUs)])]);
  if (built !== builtFor && !drag) {
    builtFor = built;
    toggle.textContent = (open ? '▼' : '▶') + ' キーフレーム（' + list.length + ' 項目）';
    toggle.setAttribute('aria-expanded', String(open));
    rows.hidden = !open;
    points = [];
    rows.replaceChildren(...list.map(r => {
      const row = make('div', 'kf-row'), name = make('span', 'kf-row-name');
      row.dataset.property = r.p;
      name.textContent = r.name;
      row.append(make('i', 'kf-head'), name, ...r.keys.map((/** @type {any} */ k, /** @type {number} */ i) => {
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
