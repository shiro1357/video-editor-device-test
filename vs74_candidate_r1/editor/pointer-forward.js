// 帯で受けたポインターを、同一オリジンの iframe の中のタイムライン（canvas #t）へ PointerEvent として送り直す。
// 吸着・慣性・ズームは作り直さない（全部タイムライン側が行う）。ここで決めるのは「タップか、横ドラッグか」だけ。
// - 押した瞬間に down を送る（慣性がその場で止まる。直接触ったときと同じ）。
// - タップの範囲（TAP_SLOP_PX）を超えるまでの move は溜めておき、超えたら元の時刻のまま順に送る。だから止まるコマは直接ドラッグしたときと同じになる。
//   超えないまま離したらタップ: 溜めた move は捨てる（タイムラインの位置は動かない）。
// - 2 本目の指が来たら、どちらもタップではない。
// - pointerId はずらして送る。同じ番号だと、ブラウザーによっては canvas の setPointerCapture が成功して、帯からポインターを奪うおそれがあるため
//   （失敗してもタイムライン本体は try で囲んであるので動く）。
import { exceedsTap } from './strip-math.js';

export const FORWARD_ID_OFFSET = 1000000;

/**
 * @param {{send: (type: 'pointerdown'|'pointermove'|'pointerup'|'pointercancel', p: {pointerId: number, x: number, y: number, timeStamp: number, pointerType: string}) => void,
 *   onTap: (x: number, y: number) => void}} o
 */
export function createPointerForwarder(o) {
  /** @type {Map<number, {x: number, y: number, moved: boolean, held: any[]}>} */
  const active = new Map();
  /** @param {any} e */
  const point = e => ({ pointerId: e.pointerId + FORWARD_ID_OFFSET, x: e.clientX, y: e.clientY, timeStamp: e.timeStamp, pointerType: e.pointerType || '' });
  /** @param {{moved: boolean, held: any[]}} a */
  const release = a => { a.moved = true; for (const p of a.held.splice(0)) o.send('pointermove', p); };
  return {
    /** @param {any} e */
    down(e) {
      if (active.has(e.pointerId)) return;
      for (const a of active.values()) if (!a.moved) release(a);
      active.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: active.size > 0, held: [] });
      o.send('pointerdown', point(e));
    },
    /** @param {any} e */
    move(e) {
      const a = active.get(e.pointerId);
      if (!a) return;
      if (a.moved) { o.send('pointermove', point(e)); return; }
      a.held.push(point(e));
      if (exceedsTap(e.clientX - a.x, e.clientY - a.y)) release(a);
    },
    /** @param {any} e */
    up(e) {
      const a = active.get(e.pointerId);
      if (!a) return;
      active.delete(e.pointerId);
      o.send('pointerup', point(e));
      if (!a.moved) o.onTap(a.x, a.y);
    },
    /** @param {any} e */
    cancel(e) {
      if (!active.delete(e.pointerId)) return;
      o.send('pointercancel', point(e));
    },
    /** 全部やめる（片付け）。 */
    cancelAll() {
      for (const [id, a] of [...active]) { active.delete(id); o.send('pointercancel', { pointerId: id + FORWARD_ID_OFFSET, x: a.x, y: a.y, timeStamp: performance.now(), pointerType: '' }); }
    },
    count: () => active.size
  };
}
