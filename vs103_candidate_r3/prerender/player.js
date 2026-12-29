// 再生のとき、作っておいた映像を区間の中だけで見せる係（VS-100）。再生 1 つ（engine）に 1 つ。描くのは video-engine.js。
// - 今の再生リストから作った印が、映像を作ったときの印と同じときだけ使う。違えば、いつも null（本物を描く）。
// - 区間の少し前から読み始める。まだ 1 コマも読めていなければ null（読めるまで本物を描く）。読めなくなったら、以後は使わない（自動でやり直さない）。
// - コマは番号で選ぶ: 編集のコマ k には、映像の k − 始まり 番目。時刻の真ん中で探すので、丸めで隣のコマにならない。
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';
import { createClipReader } from '../playback/video-engine.js';
import { rangeUs, signatureOf } from './signature.js';

/** 手元に溜めるコマの上限（実験的な初期値） */
export const PRERENDER_QUEUE_MAX = 4;

/** @typedef {{range: {startFrame: number, endFrame: number}, signature: string, video: import('../playback/video-engine.js').VideoSource, close: () => void}} Part 作った映像 1 本 */

export function createPrerenderPlayer() {
  /** @type {Part|null} */ let part = null;
  let broken = false;
  /** @type {ReturnType<typeof createClipReader>|null} */ let reader = null;
  /** 今見せているコマ @type {any} */ let last = null;
  /** 印を比べた再生リスト（編集のたびに新しくなる）と答え @type {any} */ let checkedFor = null;
  let same = false;
  const drop = () => { const r = reader; reader = null; last = null; return r ? r.dispose() : Promise.resolve(); };
  /** @param {any} playlist */
  const fits = playlist => { if (checkedFor !== playlist) { checkedFor = playlist; same = !!part && signatureOf(playlist, part.range) === part.signature; } return same; };

  return {
    /** 使う映像を替える（前のものは閉じる）。null で、使わない。 @param {Part|null} next */
    use(next) {
      const old = part;
      void drop().then(() => { if (old) old.close(); });
      part = next; broken = false; checkedFor = null; same = false;
    },
    /** 今の再生リストで使えるか。 @param {any} playlist */
    usable: playlist => !!part && !broken && fits(playlist),
    /** 読めなくなったか */
    isBroken: () => broken,
    /**
     * 再生中の 1 コマ分。null なら本物を描く。frame: 新しく描くコマ（同じなら null。描いた絵のまま）。endUs: 区間の終わり
     * @param {number} tUs @param {any} playlist @param {number} leadUs 読み始める早さ
     * @returns {{frame: any, endUs: number}|null}
     */
    tick(tUs, playlist, leadUs) {
      if (!part || broken) return null;
      if (!fits(playlist)) { void drop(); return null; }
      const { startUs, endUs } = rangeUs(playlist, part.range), rate = playlist.frameRate;
      if (tUs < startUs - leadUs || tUs >= endUs) { void drop(); return null; }
      const k = Math.min(part.range.endFrame - 1, usToFrame(Math.max(tUs, startUs), rate)) - part.range.startFrame, at = Math.floor((frameToUs(k, rate) + frameToUs(k + 1, rate)) / 2);
      if (!reader) {
        const lengthUs = frameToUs(part.range.endFrame - part.range.startFrame, rate);
        reader = createClipReader(part.video, /** @type {any} */ ({ clipId: 'prerender', sourceKey: 'prerender', sourceInUs: 0, sourceOutUs: lengthUs, timelineStartUs: startUs, timelineEndUs: startUs + lengthUs }), frameToUs(k, rate), PRERENDER_QUEUE_MAX);
        reader.kick();
      }
      if (reader.error) { broken = true; void drop(); return null; }
      if (tUs < startUs) return null;
      const { frame } = reader.advance(at, f => f === last);
      reader.kick();
      if (!frame) return last ? { frame: null, endUs } : null;
      const changed = frame !== last;
      last = frame;
      return { frame: changed ? frame : null, endUs };
    },
    /** 再生を止めるとき: 読み手を閉じる（映像は持ったまま）。 */
    stop: drop,
    held: () => ({ frames: reader ? reader.queue.length : 0, readers: reader ? 1 : 0, inputs: part ? 1 : 0 }),
    async dispose() { const p = part; part = null; checkedFor = null; same = false; await drop(); if (p) p.close(); }
  };
}
