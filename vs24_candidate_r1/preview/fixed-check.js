// 「決まった場所を確認」: 決まったコマ番号へ、1つずつ結果を待ってからシークし、分類の一覧と一致の数をまとめる。
// - 動画の長さに無い番号は飛ばす（out-of-range として残す）。
// - 判定できない結果・エラー・中断が出たら、そこで止めて残りを行わない（自動でやり直さない）。
// - シークを省略した場所（読み込み直後のコマ 0 など）は一致に数えてよいが、「省略」と分かるように残す。

/** 確認するコマ番号（この順番）。 */
export const FIXED_CHECK_FRAMES = Object.freeze([0, 1, 2, 59, 60, 61, 116, 191, 225, 299, 300, 301, 305, 381, 0]);

/**
 * @typedef {import('./controller.js').SeekResult} SeekResult
 * @typedef {{position: number, frameIndex: number, status: 'done'|'out-of-range'|'not-run', result?: SeekResult}} FixedCheckItem
 * @typedef {{
 *   items: FixedCheckItem[],
 *   planned: number, inRange: number, run: number, matched: number, matchedSkipped: number,
 *   classes: Record<string, number>,
 *   stopped: null | {reason: 'undetermined'|'error'|'interrupted'|'cancelled'|'superseded'|'user-stop', atPosition: number},
 *   completed: boolean
 * }} FixedCheckSummary
 */

/**
 * @param {{seekToFrame: (k: number) => Promise<SeekResult>, timeline: {lastFrameIndex: number}}} controller
 * @param {{frames?: readonly number[], shouldStop?: () => boolean, onProgress?: (s: FixedCheckSummary) => void}} [opts]
 * @returns {Promise<FixedCheckSummary>}
 */
export async function runFixedCheck(controller, opts = {}) {
  const frames = opts.frames || FIXED_CHECK_FRAMES;
  /** @type {FixedCheckSummary} */
  const s = { items: frames.map((k, i) => ({ position: i + 1, frameIndex: k, status: k > controller.timeline.lastFrameIndex ? 'out-of-range' : 'not-run' })), planned: frames.length, inRange: 0, run: 0, matched: 0, matchedSkipped: 0, classes: {}, stopped: null, completed: false };
  s.inRange = s.items.filter(it => it.status !== 'out-of-range').length;
  const progress = () => { if (opts.onProgress) { try { opts.onProgress(s); } catch (_) { /* 表示側の失敗で止めない */ } } };
  progress();
  for (const it of s.items) {
    if (it.status === 'out-of-range') continue;
    if (opts.shouldStop && opts.shouldStop()) { s.stopped = { reason: 'user-stop', atPosition: it.position }; break; }
    const r = await controller.seekToFrame(it.frameIndex);
    it.result = r;
    it.status = 'done';
    s.run++;
    const c = r.classification || r.outcome;
    s.classes[c] = (s.classes[c] || 0) + 1;
    if (r.classification === 'exact') { s.matched++; if (r.outcome === 'skipped') s.matchedSkipped++; }
    progress();
    /** @type {any} */
    let reason = null;
    if (r.outcome === 'interrupted') reason = 'interrupted';
    else if (r.outcome === 'cancelled') reason = 'cancelled';
    else if (r.outcome === 'superseded') reason = 'superseded';
    else if (r.outcome === 'error') reason = 'error';
    else if (r.classification === 'undetermined' || r.classification === null) reason = 'undetermined';
    if (reason) { s.stopped = { reason, atPosition: it.position }; break; }
  }
  s.completed = !s.stopped;
  progress();
  return s;
}
