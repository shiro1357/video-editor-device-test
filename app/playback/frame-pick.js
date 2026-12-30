// 映像のコマ選び。純粋な関数（DOM・Mediabunny に触らない）。時刻は整数マイクロ秒、区間は半開区間。
// - locate: タイムラインの時刻 t → どのクリップか、元動画の時刻はいくつか。隙間なら「黒」、最後（t ≥ durationUs）なら「終わり」。
// - pickFrame: 元動画の時刻 s を表示区間 [timestampUs, timestampUs + durationUs) に含むコマ（複数あれば timestamp が最大のもの）。
// - createFrameQueue: 取り出したコマを最大 max 枚まで溜め、使い終わったコマは必ず close する。
import { PlaybackError } from './errors.js';
import { timelineUsAtSource } from '../project/index.js';
import { shownSourceUsAt } from './shown-source.js';

/**
 * @param {import('./playlist.js').Playlist} playlist
 * @param {number} tUs
 * @returns {{kind: 'clip', clipIndex: number, sourceUs: number} | {kind: 'gap', nextClipIndex: number} | {kind: 'end'}}
 */
export function locate(playlist, tUs) {
  if (!Number.isSafeInteger(tUs) || tUs < 0) throw new PlaybackError('INPUT_INVALID', 'tUs は 0 以上の整数マイクロ秒');
  if (tUs >= playlist.durationUs) return { kind: 'end' };
  const cs = playlist.clips;
  // 二分探索: timelineStartUs ≤ t の最後のクリップ
  let lo = 0, hi = cs.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cs[mid].timelineStartUs <= tUs) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (found >= 0 && tUs < cs[found].timelineEndUs) {
    const c = cs[found];
    return { kind: 'clip', clipIndex: found, sourceUs: shownSourceUsAt(c, tUs, playlist.frameRate) };
  }
  return { kind: 'gap', nextClipIndex: found + 1 };
}

/**
 * クリップの元動画の時刻 → タイムラインの時刻。
 * @param {import('./playlist.js').PlaylistClip} clip @param {number} sourceUs
 */
export function timelineUsOfSource(clip, sourceUs) {
  // 逆再生は、元の範囲の中で裏返してから数える
  return timelineUsAtSource(clip, /** @type {any} */ (clip).reversed ? clip.sourceInUs + clip.sourceOutUs - sourceUs : sourceUs);
}

/**
 * @template {{timestampUs: number, durationUs: number}} F
 * @param {readonly F[]} frames 表示の順（timestamp の昇順）
 * @param {number} sourceUs
 * @returns {number} 見せるべきコマの添字。無ければ −1
 */
export function pickFrame(frames, sourceUs) {
  let best = -1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.timestampUs <= sourceUs && sourceUs < f.timestampUs + f.durationUs) {
      if (best < 0 || f.timestampUs >= frames[best].timestampUs) best = i;
    }
  }
  return best;
}

/**
 * コマの待ち行列。push したコマは、(1) 使い終わったとき（advance）、(2) clear したとき、(3) 溢れたときに、必ず close される。
 * @template {{timestampUs: number, durationUs: number, close: () => void}} F
 * @param {{max?: number}} [opt]
 */
export function createFrameQueue(opt = {}) {
  const max = opt.max ?? 8;
  if (!Number.isSafeInteger(max) || max < 1) throw new PlaybackError('INPUT_INVALID', 'max は 1 以上の整数');
  /** @type {F[]} */
  let frames = [];
  let closed = 0, dropped = 0;
  /** @param {F} f */
  const closeOne = f => { closed++; try { f.close(); } catch (_) { /* 二重 close などは無視（数は数えた） */ } };
  return {
    max,
    get length() { return frames.length; },
    isFull: () => frames.length >= max,
    /** 末尾に足す。溢れる（max を超える）なら足さずに close して false。 @param {F} f */
    push(f) {
      if (frames.length >= max) { dropped++; closeOne(f); return false; }
      frames.push(f);
      return true;
    },
    /**
     * 元動画の時刻 s で見せるコマを返す。s より前に表示が終わるコマは close して捨てる（そのうち見せていないものの数を skipped に足す）。
     * @param {number} sourceUs
     * @param {(f: F) => boolean} [wasShown]
     * @param {boolean} [keepLast] true なら、全部過ぎていても最後の 1 枚は閉じずに残す（クリップの最後のコマかもしれないので）
     * @returns {{frame: F|null, skipped: number}}
     */
    advance(sourceUs, wasShown = () => false, keepLast = false) {
      let skipped = 0;
      const i = pickFrame(frames, sourceUs);
      const keepFrom = i >= 0 ? i : frames.findIndex(f => f.timestampUs + f.durationUs > sourceUs);
      const cut = keepFrom >= 0 ? keepFrom : Math.max(0, frames.length - (keepLast ? 1 : 0));
      for (const f of frames.slice(0, cut)) { if (!wasShown(f)) skipped++; closeOne(f); }
      frames = frames.slice(cut);
      return { frame: i >= 0 ? frames[0] : null, skipped };
    },
    /** 先頭（まだ捨てていないうち最も早い）コマ。 */
    peek: () => frames[0] || null,
    /** 最後のコマ。 */
    last: () => frames[frames.length - 1] || null,
    /** 全部 close して空にする。 */
    clear() { for (const f of frames) closeOne(f); frames = []; },
    stats: () => ({ held: frames.length, closed, dropped })
  };
}
