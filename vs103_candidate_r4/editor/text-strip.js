// 文字の帯（クリップの帯のすぐ下に 1 段）。BGM の帯も、同じ部品を words（言葉）と labelOf（箱に出す文）を替えて使う。
// 操作の受け取り方はクリップの帯（clip-strip.js）と同じ:
// - タップで選ぶ。横ドラッグはタイムラインへ送る（pointer-forward.js。吸着・慣性は作り直さない）。
// - 選んでいる文字だけ、端のつまみで時間、真ん中で全体を動かせる。動かしている間は見た目だけを変え、指を離したときに 1 回だけ onDrag を呼ぶ。中断なら元に戻す。
// - 重なっている文字は、同じ所をもう一度タップすると、次の文字を選ぶ。
import { createPointerForwarder } from './pointer-forward.js';
import { dragFrames, exceedsTap, frameToX, HANDLE_PX, usToFramePos, visibleClips } from './strip-math.js';

/** 押した所の文字（無ければ、指の幅の半分までの近くのもの）を、重なりの順に返す。 @param {readonly any[]} texts @param {{num: number, den: number}} rate @param {import('./strip-math.js').StripView} v @param {number} x */
export function hitTexts(texts, rate, v, x) {
  const away = (/** @type {any} */ t) => Math.max(frameToX(usToFramePos(t.timelineStartUs, rate), v) - x, x - frameToX(usToFramePos(t.timelineEndUs, rate), v));
  const on = texts.filter(t => away(t) < 0);
  if (on.length) return on;
  const near = texts.filter(t => away(t) <= HANDLE_PX / 2).sort((a, b) => away(a) - away(b));
  return near.slice(0, 1);
}
/** タップしたあとに選ぶ文字。同じ所をタップするたびに次へ、最後の次は「選ばない」。 @param {readonly any[]} hits @param {string|null} selectedId @returns {string|null} */
export function nextSelected(hits, selectedId) {
  const i = hits.findIndex(t => t.id === selectedId);
  return i + 1 < hits.length ? hits[i + 1].id : null;
}
/** つまみの左端。文字の外側に置く（真ん中は、短い文字でも指の幅ぶん、動かす所として残す）。 @param {number} x0 @param {number} x1 */
export function textHandles(x0, x1) {
  const mid = (x0 + x1) / 2, half = Math.max((x1 - x0) / 2, HANDLE_PX / 2);
  return { start: mid - half - HANDLE_PX, end: mid + half, bodyLeft: mid - half, bodyWidth: half * 2 };
}

/**
 * @param {{root: HTMLElement, send: (type: any, p: any) => void, getView: () => {pos: number, pxPerFrame: number},
 *   getModel: () => {texts: readonly any[], frameRate: {num: number, den: number}, selectedId: string|null}|null,
 *   plan: (t: {clipId: string, part: 'start'|'end'|'body', frames: number}) => any,
 *   onSelect: (id: string|null) => void, onDragStart: () => boolean, onPreview: (plan: any|null) => void,
 *   onDrag: (t: {clipId: string, part: 'start'|'end'|'body', frames: number, lane?: number}) => void,
 *   laneAt?: (dy: number, clientY: number) => number|null 真ん中を掴んで上下に動かしたときの行き先の段（変わらなければ null。新しい画面の段だけ）,
 *   words?: {name: string, empty: string, css: string}, labelOf?: (item: any) => string}} o
 */
export function createTextStrip(o) {
  const { root } = o, doc = root.ownerDocument, words = o.words || { name: '文字', empty: '文字の帯', css: 'text' };
  const labelOf = o.labelOf || ((/** @type {any} */ t) => t.clip.text.replace(/\n/g, ' '));
  /** @param {string} cls @param {string} [label] */
  const el = (cls, label) => { const d = doc.createElement('div'); d.className = cls; if (label) d.setAttribute('aria-label', label); return d; };
  const layer = el(words.css + '-layer'), body = el(words.css + '-body', words.name + 'を動かす'), head = el('text-playhead'), empty = el(words.css + '-empty');
  const start = el('strip-handle ' + words.css + '-handle-start', words.name + 'の始まりを変える'), end = el('strip-handle ' + words.css + '-handle-end', words.name + 'の終わりを変える');
  empty.textContent = words.empty;
  body.hidden = start.hidden = end.hidden = true;
  root.replaceChildren(empty, layer, body, start, end, head);
  /** @type {Map<string, {box: HTMLElement, label: HTMLElement}>} */ const pool = new Map();
  let width = 0, lastKey = '';
  /** @type {any} */ let lastModel = null;
  /** @type {{pointerId: number, clipId: string, part: 'start'|'end'|'body', startX: number, startY: number, pxPerFrame: number, frames: number, plan: any, moving: boolean}|null} */ let drag = null;

  /** @param {number} x ページの座標 */
  const tap = x => {
    const m = o.getModel();
    if (m) o.onSelect(nextSelected(hitTexts(m.texts, m.frameRate, { ...o.getView(), width }, x - root.getBoundingClientRect().left), m.selectedId));
  };
  const forwarder = createPointerForwarder({ send: o.send, onTap: tap });
  /** @param {Element} target @param {number} id */
  const capture = (target, id) => { try { target.setPointerCapture(id); } catch (_) { /* 取れなくても、document の受け取りで動く */ } };
  const other = (/** @type {any} */ e) => e.pointerType === 'mouse' && e.button !== 0;

  /** @param {any} e */
  function onDown(e) {
    if (drag || !o.getModel() || other(e)) return;
    e.preventDefault();
    capture(root, e.pointerId);
    forwarder.down(e);
  }
  /** @param {'start'|'end'|'body'} part @param {HTMLElement} target */
  const onGrab = (part, target) => (/** @type {any} */ e) => {
    const m = o.getModel();
    // 選びを外した直後は、つまみが次の描き直しまで残っている。ここで受けると押した操作が消えるので、帯の側（root）へ通す
    if (!m || m.selectedId === null) return;
    e.stopPropagation(); e.preventDefault();
    if (drag || forwarder.count() > 0 || other(e)) return;
    if (part !== 'body' && !o.onDragStart()) return;
    capture(target, e.pointerId);
    drag = { pointerId: e.pointerId, clipId: m.selectedId, part, startX: e.clientX, startY: e.clientY, pxPerFrame: o.getView().pxPerFrame, frames: 0, plan: null, moving: part !== 'body' };
    if (drag.moving) update(0);
  };
  /** 指の移動 → コマ数。root.snapFrames（新しい画面の吸い付き。VS-75）があれば通す。無ければ今までどおり。 @param {number} dx */
  const framesFor = dx => {
    const d = /** @type {any} */ (drag), n = dragFrames(dx, d.pxPerFrame), snap = /** @type {any} */ (root).snapFrames;
    return snap ? snap({ clipId: d.clipId, part: d.part, rawFrames: dx / d.pxPerFrame, frames: n, pxPerFrame: d.pxPerFrame }) : n;
  };
  /** @param {number} frames */
  function update(frames) {
    if (!drag) return;
    drag.frames = frames;
    drag.plan = o.plan({ clipId: drag.clipId, part: drag.part, frames });
    lastKey = '';
    o.onPreview(drag.plan);
  }
  function finish() { const moving = !!drag && drag.moving; drag = null; lastKey = ''; if (moving) o.onPreview(null); }

  /** @param {any} e */
  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) { forwarder.move(e); return; }
    if (!drag.moving) { // 真ん中: タップの範囲を超えたら、動かし始める
      if (!exceedsTap(e.clientX - drag.startX, e.clientY - drag.startY)) return;
      if (!o.onDragStart()) { finish(); return; }
      drag.moving = true; drag.pxPerFrame = o.getView().pxPerFrame;
    }
    if (drag.part === 'body' && o.laneAt) o.laneAt(e.clientY - drag.startY, e.clientY);
    const n = framesFor(e.clientX - drag.startX);
    if (n !== drag.frames || !drag.plan) update(n);
  }
  /** @param {any} e */
  function onUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) { forwarder.up(e); return; }
    const d = drag, n = d.moving ? framesFor(e.clientX - d.startX) : 0;
    const lane = d.moving && d.part === 'body' && o.laneAt ? o.laneAt(e.clientY - d.startY, e.clientY) : null;
    finish();
    if (!d.moving) tap(d.startX); else if (n !== 0 || lane !== null) o.onDrag({ clipId: d.clipId, part: d.part, frames: n, ...(lane !== null ? { lane } : {}) });
  }
  /** @param {any} e */
  function onCancel(e) { if (drag && e.pointerId === drag.pointerId) finish(); else forwarder.cancel(e); }
  /** @type {[EventTarget, string, any, boolean?][]} */
  const listeners = [[root, 'pointerdown', onDown], [start, 'pointerdown', onGrab('start', start)], [end, 'pointerdown', onGrab('end', end)], [body, 'pointerdown', onGrab('body', body)],
    [doc, 'pointermove', onMove], [doc, 'pointerup', onUp], [doc, 'pointercancel', onCancel], [doc, 'lostpointercapture', onCancel, true]];
  for (const [t, name, fn, cap] of listeners) t.addEventListener(name, fn, cap);

  /** 描く。変わっていなければ何もしない。 */
  function render() {
    const m = o.getModel(), v = m ? { ...o.getView(), width } : null, key = v ? v.pos + '/' + v.pxPerFrame + '/' + width : 'none';
    if (key === lastKey && m === lastModel) return;
    lastKey = key; lastModel = m;
    const used = new Set();
    /** @type {any} */ let sel = null;
    if (m && v && width > 0) {
      const texts = drag && drag.plan ? m.texts.map(t => (t.id === /** @type {any} */ (drag).clipId ? { ...t, timelineStartUs: /** @type {any} */ (drag).plan.startUs, timelineEndUs: /** @type {any} */ (drag).plan.endUs } : t)) : m.texts;
      const lanes = [...new Set(m.texts.map(t => t.zOrder))].sort((a, b) => a - b);
      for (const r of visibleClips(texts, m.frameRate, v)) {
        const t = r.clip;
        used.add(t.id);
        let n = pool.get(t.id);
        if (!n) { n = { box: el(words.css + '-clip'), label: el(words.css + '-label') }; n.box.dataset.id = t.id; n.box.append(n.label); layer.append(n.box); pool.set(t.id, n); }
        n.box.style.transform = 'translateX(' + r.drawX0 + 'px)';
        n.box.style.width = (r.drawX1 - r.drawX0) + 'px';
        n.box.style.top = 4 + Math.min(3, lanes.indexOf(t.zOrder)) * 4 + 'px'; // 別の段の文字は、少し下げて重なりが分かるようにする
        // 1 つの段に違う種類が並ぶとき（新しい画面の段）は、物ごとの色の名前（t.css）を使う
        const css = t.css || words.css;
        if (n.box.className.split(' ')[0] !== css + '-clip') { n.box.className = css + '-clip'; n.label.className = css + '-label'; }
        n.box.classList.toggle('selected', t.id === m.selectedId);
        n.label.style.transform = 'translateX(' + Math.max(0, (/** @type {any} */ (root).labelInset || 0) - r.drawX0) + 'px)';
        const label = labelOf(t);
        if (n.label.textContent !== label) n.label.textContent = label;
        if (t.id === m.selectedId) sel = r;
      }
    }
    for (const [id, n] of pool) if (!used.has(id)) { n.box.remove(); pool.delete(id); }
    empty.hidden = !!m && m.texts.length > 0;
    const h = sel ? textHandles(sel.x0, sel.x1) : null;
    for (const [e, left, part] of /** @type {[HTMLElement, number, string][]} */ ([[start, h ? h.start : 0, 'start'], [end, h ? h.end : 0, 'end']])) {
      const show = !!h && left > (/** @type {any} */ (root).labelInset || 0) - HANDLE_PX && left < width;
      if (show) e.style.transform = 'translateX(' + left + 'px)';
      if (!(drag && drag.part === part)) e.hidden = !show; // つまんでいる間は隠さない（指が離れたことになるため）
    }
    if (h) { body.style.transform = 'translateX(' + h.bodyLeft + 'px)'; body.style.width = h.bodyWidth + 'px'; }
    if (!(drag && drag.part === 'body')) body.hidden = !h;
  }

  return {
    render,
    /** @param {number} w */
    setWidth(w) { if (w !== width) { width = w; lastKey = ''; } },
    isDragging: () => drag !== null && drag.moving,
    dispose() {
      if (drag) finish();
      forwarder.cancelAll();
      for (const [t, name, fn, cap] of listeners) t.removeEventListener(name, fn, cap);
      pool.clear();
      root.replaceChildren();
    }
  };
}
