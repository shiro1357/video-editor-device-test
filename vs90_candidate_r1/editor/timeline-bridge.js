// タイムライン（iframe の中の timelineApi）とのつなぎ。窓口と、canvas #t への PointerEvent だけを使う（中身の変数には触らない）。
// - 触っている間（isInteracting）は setFrame・setCuts が断られるので、控えておいて、止まってから入れる（flush）。
// - 編集の前に慣性が残っていれば、その場で止める（halt。指で触って止めるのと同じ操作を送る）。
import { FORWARD_ID_OFFSET } from './pointer-forward.js';

const HALT_POINTER_ID = FORWARD_ID_OFFSET - 1;

/**
 * @param {{win: any, onUserFrame: (frame: number) => void, onSettled: (frame: number) => void, onTouch: () => void}} o win: iframe の window
 */
export function createTimelineBridge(o) {
  const { win } = o;
  const api = win.timelineApi;
  const canvas = win.document.getElementById('t');
  /** iframe の時刻の始まりとの差（イベントの時刻を合わせる） */
  const timeShift = performance.timeOrigin - win.performance.timeOrigin;
  /** いま canvas に触っているポインター（直接・送り直しの両方） */
  const touching = new Set();
  /** @type {number|null} */
  let pendingFrame = null;
  /** @type {number[]|null} */
  let pendingCuts = null;
  /** @type {number|null} */
  let pendingPx = null;

  const onDown = (/** @type {any} */ e) => { touching.add(e.pointerId); if (e.pointerId !== HALT_POINTER_ID) { pendingFrame = null; o.onTouch(); } };
  const onEnd = (/** @type {any} */ e) => { touching.delete(e.pointerId); };
  canvas.addEventListener('pointerdown', onDown);
  const ENDS = ['pointerup', 'pointercancel', 'lostpointercapture'];
  for (const t of ENDS) canvas.addEventListener(t, onEnd);
  api.setListener({
    onFrame: (/** @type {any} */ e) => { if (e.source !== 'settle') pendingFrame = null; else if (pendingFrame !== null) return; /* 編集のために止めている途中 */ o.onUserFrame(e.frame); },
    onSettled: () => { flush(); o.onSettled(api.getFrame()); }
  });

  function flush() {
    if ((pendingFrame === null && pendingCuts === null && pendingPx === null) || api.isInteracting()) return;
    if (pendingPx !== null && api.setView({ pxPerFrame: pendingPx }) === true) pendingPx = null;
    if (pendingCuts !== null && api.setCuts(pendingCuts) === true) pendingCuts = null;
    if (pendingFrame !== null && api.setFrame(pendingFrame) === true) pendingFrame = null;
  }

  /** canvas へ PointerEvent を送る。座標はこのページの CSS px、時刻はこのページの時計。 @param {string} type @param {any} p */
  function send(type, p) {
    const r = win.frameElement.getBoundingClientRect();
    const ev = new win.PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, pointerId: p.pointerId, pointerType: p.pointerType, isPrimary: false,
      clientX: p.x - r.left - win.frameElement.clientLeft, clientY: p.y - r.top - win.frameElement.clientTop, button: 0, buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0
    });
    // 元のイベントの時刻をそのまま使う（速さの計算を、直接触ったときと同じにする）。上書きできなければ、送った時刻のまま
    try { Object.defineProperty(ev, 'timeStamp', { value: p.timeStamp + timeShift }); } catch (_) { /* 送った時刻で動く */ }
    canvas.dispatchEvent(ev);
  }

  return {
    send, flush, canvas,
    /** @param {{frameCount: number, frameRate: {num: number, den: number}, cuts: number[], frame: number}} c */
    configure(c) {
      api.configure({ frameCount: c.frameCount, frameRate: { num: c.frameRate.num, den: c.frameRate.den } });
      pendingCuts = c.cuts.slice(); pendingFrame = c.frame;
      flush();
    },
    /** 拡大率を戻す（編集を開いたとき）。触っている間は控えておいて、止まってから入れる。 @param {number} pxPerFrame */
    setView(pxPerFrame) { pendingPx = pxPerFrame; flush(); },
    /** 再生中の追従。触っている間は反映しない。 @param {number} frame */
    follow(frame) { flush(); return api.getFrame() === frame || api.setFrame(frame) === true; },
    /** 今のコマ（編集のあと、まだタイムラインに入れられていない位置があれば、その値）。 */
    getFrame: () => (pendingFrame === null ? api.getFrame() : pendingFrame),
    /** 慣性・停止の動きを止める。指が触れている間は止められない（false）。 */
    halt() {
      if (touching.size > 0) return false;
      if (api.isInteracting()) {
        const r = win.frameElement.getBoundingClientRect(), p = { pointerId: HALT_POINTER_ID, x: r.left, y: r.top, timeStamp: performance.now(), pointerType: '' };
        send('pointerdown', p); send('pointercancel', p);
      }
      return true;
    },
    isInteracting: () => api.isInteracting() || touching.size > 0,
    isTouching: () => touching.size > 0,
    /** 帯が毎フレーム読む値。left・width はこのページの座標での canvas の位置。 */
    view() { return { pos: api.getPosition(), pxPerFrame: api.getView().pxPerFrame }; },
    canvasBox() {
      const f = win.frameElement.getBoundingClientRect(), c = canvas.getBoundingClientRect();
      return { left: f.left + win.frameElement.clientLeft + c.left, width: c.width };
    },
    version: api.version,
    dispose() {
      api.setListener(null);
      canvas.removeEventListener('pointerdown', onDown);
      for (const t of ENDS) canvas.removeEventListener(t, onEnd);
      pendingFrame = null; pendingCuts = null; pendingPx = null;
      if (!api.isInteracting()) api.setCuts([]);
    }
  };
}
