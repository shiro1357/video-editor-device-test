// クリップの帯（タイムラインのすぐ下に置く HTML 要素）。計算は strip-math.js・trim-plan.js、タイムラインへの送り直しは pointer-forward.js。
// - 再生ヘッドは中央固定で、帯が左右に動く。位置と拡大率は、描くたびに getView()（getPosition・getView）から読む。
// - 見えている範囲のクリップだけを要素にする。文字は textContent だけ。
// - 絵と波形（visuals。strip-visuals.js）は、箱の後ろの canvas に、同じ render() の中で描く。無ければ今までどおり無地。
// - つまみのドラッグ中は見た目だけを変え、指を離したときに 1 回だけ onTrim を呼ぶ。中断なら元に戻す。
import { dragFrames, handleLefts, HANDLE_PX, hitClip, visibleClips } from './strip-math.js';
import { previewTrim } from './trim-plan.js';
import { createPointerForwarder } from './pointer-forward.js';

/** 秒の表示。 @param {number} us */
export const secondsText = us => (us / 1e6).toFixed(2) + ' 秒';

/** クリップの間の隙間（先頭の隙間も）。 @param {readonly any[]} clips */
export function gapsOf(clips) {
  const out = [];
  let end = 0;
  for (const c of clips) { if (c.timelineStartUs > end) out.push({ id: 'gap-' + end, timelineStartUs: end, timelineEndUs: c.timelineStartUs }); end = Math.max(end, c.timelineEndUs); }
  return out;
}

/** 前後の場面が混ざる区間。 @param {readonly any[]} clips */
export const crossesOf = clips => clips.filter(c => c.crossfadeInUs > 0).map(c => ({ id: 'cross-' + c.id, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineStartUs + c.crossfadeInUs }));

/**
 * @param {{root: HTMLElement, send: (type: any, p: any) => void,
 *   getView: () => {pos: number, pxPerFrame: number},
 *   getModel: () => {clips: readonly any[], frameRate: {num: number, den: number}, selectedId: string|null}|null,
 *   planTrim: (t: {clipId: string, edge: 'start'|'end', frames: number}) => any,
 *   onTap: (clipId: string|null) => void, onTrimStart: () => boolean, onTrimPreview: (plan: any|null) => void,
 *   onTrim: (t: {clipId: string, edge: 'start'|'end', frames: number}) => void,
 *   visuals?: {attach: (s: {root: HTMLElement, layer: HTMLElement, redraw: () => void}) => void, isOn: () => boolean, draw: (clips: readonly any[], boxes: readonly any[], width: number) => void}}} o
 */
export function createClipStrip(o) {
  const { root } = o;
  const doc = root.ownerDocument;
  /** @param {string} cls */
  const el = cls => { const d = doc.createElement('div'); d.className = cls; return d; };
  const layer = el('strip-layer'), head = el('strip-playhead');
  const handles = { start: el('strip-handle strip-handle-start'), end: el('strip-handle strip-handle-end') };
  handles.start.setAttribute('aria-label', '始まりの位置を変える'); handles.end.setAttribute('aria-label', '終わりの位置を変える');
  handles.start.hidden = true; handles.end.hidden = true;
  root.replaceChildren(layer, handles.start, handles.end, head);

  /** @type {Map<string, {box: HTMLElement, label: HTMLElement}>} */
  const pool = new Map();
  let width = 0, lastKey = '';
  /** @type {any} */ let lastModel = null;
  if (o.visuals) o.visuals.attach({ root, layer, redraw: () => { lastKey = ''; } });
  /** @type {{pointerId: number, clipId: string, edge: 'start'|'end', startX: number, pxPerFrame: number, frames: number, plan: any}|null} */
  let trim = null;

  const forwarder = createPointerForwarder({
    send: o.send,
    onTap(x) {
      const m = o.getModel();
      if (!m) return;
      const c = hitClip(m.clips, m.frameRate, { ...o.getView(), width }, x - root.getBoundingClientRect().left);
      o.onTap(c ? c.id : null);
    }
  });

  /** @param {Element} target @param {number} id */
  const capture = (target, id) => { try { target.setPointerCapture(id); } catch (_) { /* 取れなくても、document の受け取りで動く */ } };

  /** @param {any} e */
  function onDown(e) {
    if (trim || !o.getModel() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    capture(root, e.pointerId);
    forwarder.down(e);
  }
  /** @param {'start'|'end'} edge */
  const onHandleDown = edge => (/** @type {any} */ e) => {
    e.stopPropagation(); e.preventDefault();
    const m = o.getModel();
    if (trim || !m || m.selectedId === null || forwarder.count() > 0 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!o.onTrimStart()) return;
    capture(handles[edge], e.pointerId);
    trim = { pointerId: e.pointerId, clipId: m.selectedId, edge, startX: e.clientX, pxPerFrame: o.getView().pxPerFrame, frames: 0, plan: null };
    updateTrim(0);
  };
  /** つまみの移動 → コマ数。root.snapFrames（新しい画面の吸い付き。VS-75）があれば通す。無ければ今までどおり。 @param {number} dx */
  const framesFor = dx => {
    const n = dragFrames(dx, /** @type {any} */ (trim).pxPerFrame), snap = /** @type {any} */ (root).snapFrames;
    return snap && trim ? snap({ clipId: trim.clipId, part: trim.edge, rawFrames: dx / trim.pxPerFrame, frames: n, pxPerFrame: trim.pxPerFrame }) : n;
  };
  /** @param {number} frames */
  function updateTrim(frames) {
    if (!trim) return;
    trim.frames = frames;
    trim.plan = o.planTrim({ clipId: trim.clipId, edge: trim.edge, frames });
    o.onTrimPreview(trim.plan);
    lastKey = '';
  }
  function endTrim() { trim = null; lastKey = ''; o.onTrimPreview(null); }

  /** @param {any} e */
  function onMove(e) {
    if (trim && e.pointerId === trim.pointerId) { const n = framesFor(e.clientX - trim.startX); if (n !== trim.frames) updateTrim(n); return; }
    forwarder.move(e);
  }
  /** @param {any} e */
  function onUp(e) {
    if (trim && e.pointerId === trim.pointerId) {
      const n = framesFor(e.clientX - trim.startX), t = { clipId: trim.clipId, edge: trim.edge, frames: n };
      endTrim();
      if (n !== 0) o.onTrim(t);
      return;
    }
    forwarder.up(e);
  }
  /** @param {any} e */
  function onCancel(e) {
    if (trim && e.pointerId === trim.pointerId) { endTrim(); return; }
    forwarder.cancel(e);
  }
  const hs = onHandleDown('start'), he = onHandleDown('end');
  root.addEventListener('pointerdown', onDown);
  handles.start.addEventListener('pointerdown', hs);
  handles.end.addEventListener('pointerdown', he);
  doc.addEventListener('pointermove', onMove);
  doc.addEventListener('pointerup', onUp);
  doc.addEventListener('pointercancel', onCancel);
  doc.addEventListener('lostpointercapture', onCancel, true); // 離した・中断した後なら、もう登録が無いので何も起きない

  /** @param {HTMLElement} e @param {string} v */
  const setText = (e, v) => { if (e.textContent !== v) e.textContent = v; };

  /** 描く。変わっていなければ何もしない。 */
  function render() {
    const m = o.getModel();
    const v = m ? { ...o.getView(), width } : null;
    const key = v ? v.pos + '/' + v.pxPerFrame + '/' + width : 'none';
    if (key === lastKey && m === lastModel) return;
    lastKey = key; lastModel = m;
    const used = new Set();
    let selectedBox = null;
    /** @type {readonly any[]} */ let shown = [];
    if (m && v && width > 0) {
      const clips = trim && trim.plan ? previewTrim(m.clips, { clipId: trim.clipId, edge: trim.edge, deltaUs: trim.plan.deltaUs, gapPolicy: trim.plan.gapPolicy, frameRate: m.frameRate }) : m.clips;
      /** @param {any} r @param {boolean} isGap */
      const place = (r, isGap) => {
        const id = r.clip.id;
        used.add(id);
        let n = pool.get(id);
        if (!n) { n = { box: el(isGap ? 'strip-gap' : 'strip-clip'), label: el('strip-label') }; n.box.append(n.label); layer.append(n.box); pool.set(id, n); }
        const w = r.drawX1 - r.drawX0;
        n.box.style.transform = 'translateX(' + r.drawX0 + 'px)';
        n.box.style.width = w + 'px';
        if (!isGap) {
          n.box.classList.toggle('odd', r.index % 2 === 1);
          n.box.classList.toggle('selected', id === m.selectedId);
          n.box.dataset.index = String(r.index);
        }
        // root.labelInset（新しい画面）: 帯の左端がこの幅だけ段の見出しの下にあるので、名前はその右に出す
        const hidden = /** @type {any} */ (root).labelInset || 0, inset = Math.max(0, hidden - r.drawX0), room = Math.min(r.drawX1, width) - Math.max(r.drawX0, hidden);
        n.label.style.transform = 'translateX(' + inset + 'px)';
        const len = secondsText(r.clip.timelineEndUs - r.clip.timelineStartUs);
        // root.labelOf（新しい画面。VS-75）があれば、番号のあとに名前を足す
        const name = !isGap && /** @type {any} */ (root).labelOf ? /** @type {any} */ (root).labelOf(r.clip) : '';
        setText(n.label, isGap ? (room >= 48 ? '隙間' : '') : room >= 96 ? (r.index + 1) + '・' + (name ? name + '・' : '') + len : room >= 22 ? String(r.index + 1) : '');
        if (id === m.selectedId) selectedBox = r;
      };
      for (const r of visibleClips(gapsOf(clips), m.frameRate, v)) place(r, true);
      for (const r of visibleClips(clips, m.frameRate, v)) place(r, false);
      // 前後の場面が混ざる部分の印（場面の箱の上に重ねる。押すと後ろの場面）
      for (const r of visibleClips(crossesOf(clips), m.frameRate, v)) {
        const id = r.clip.id;
        used.add(id);
        let n = pool.get(id);
        if (!n) { n = { box: el('strip-cross'), label: el('strip-label') }; layer.append(n.box); pool.set(id, n); }
        n.box.style.transform = 'translateX(' + r.drawX0 + 'px)';
        n.box.style.width = (r.drawX1 - r.drawX0) + 'px';
      }
      shown = clips;
    }
    for (const [id, n] of pool) if (!used.has(id)) { n.box.remove(); pool.delete(id); }
    /** @type {any} */
    const s = selectedBox;
    const lefts = s ? handleLefts(s.x0, s.x1) : null;
    for (const edge of /** @type {('start'|'end')[]} */ (['start', 'end'])) {
      const h = handles[edge], left = lefts ? lefts[edge] : 0;
      const show = !!lefts && left > (/** @type {any} */ (root).labelInset || 0) - HANDLE_PX && left < width;
      if (show) h.style.transform = 'translateX(' + left + 'px)';
      if (h.hidden === show && !(trim && trim.edge === edge && !show)) h.hidden = !show;
    }
    if (o.visuals && o.visuals.isOn() && width > 0) o.visuals.draw(m ? m.clips : [], m && v ? visibleClips(shown, m.frameRate, v, width / 2) : [], width); // 近くのクリップの絵は、先に作っておく
  }

  return {
    render,
    /** 帯の幅が変わったとき。 @param {number} w */
    setWidth(w) { if (w !== width) { width = w; lastKey = ''; } },
    /** 長さ調整の途中なら、やめて元の見た目に戻す。 */
    cancelTrim() { if (trim) endTrim(); },
    isTrimming: () => trim !== null,
    dispose() {
      if (trim) endTrim();
      forwarder.cancelAll();
      root.removeEventListener('pointerdown', onDown);
      handles.start.removeEventListener('pointerdown', hs);
      handles.end.removeEventListener('pointerdown', he);
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', onUp);
      doc.removeEventListener('pointercancel', onCancel);
      doc.removeEventListener('lostpointercapture', onCancel, true);
      pool.clear();
      root.replaceChildren();
    }
  };
}
