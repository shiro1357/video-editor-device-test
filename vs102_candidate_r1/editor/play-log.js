// 再生の控え: このページの、近い再生 20 回分の数字だけを端末（localStorage）に置く。開き直しても、直前のページの様子が記録に残るようにするため。
// 入れるのは、数・終わり方の名前・操作の回数だけ。ファイル名・編集の中身・文字・クリップの位置・再生した位置は入れない。
// 書くのは、このページで 1 回でも再生したあと。再生せずに開き直しただけなら、前の控えをそのまま残す。
export const PLAY_LOG_KEY = 'editor.playLog/1';
export const PLAY_LOG_MAX = 20;

/** 再生 1 回の記録（engine の stats.runs の 1 つ）から、位置を除いた数だけを写す。 @param {any} r */
const slim = r => ({
  playedMs: Number.isSafeInteger(r.endUs) && Number.isSafeInteger(r.startUs) ? Math.round((r.endUs - r.startUs) / 1000) : null,
  junctionCount: Array.isArray(r.junctions) ? r.junctions.length : null, endedBy: r.endedBy, outputSampleRate: r.outputSampleRate, audio: r.audio, peak: r.peak,
  contextRebuilds: r.contextRebuilds, readersUnclosed: r.readersUnclosed, framesDrawn: r.framesDrawn, framesSkipped: r.framesSkipped, blackDraws: r.blackDraws
});

/** @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void}} getStorage */
export function createPlayLog(getStorage) {
  /** @type {any} */ let previous = null;
  try { const v = JSON.parse(getStorage().getItem(PLAY_LOG_KEY) || 'null'); if (v && typeof v === 'object' && Array.isArray(v.runs)) previous = v; } catch (_) { previous = null; }
  /** このページで、もう閉じた編集の分 @type {{runs: any[], operations: Record<string, number>}} */
  let past = { runs: [], operations: {} };
  /** @param {readonly any[]} runs @param {Record<string, number>} operations */
  const joined = (runs, operations) => {
    const sum = { ...past.operations };
    for (const [k, n] of Object.entries(operations || {})) sum[k] = (sum[k] || 0) + n;
    return { runs: [...past.runs, ...runs.slice(-PLAY_LOG_MAX).map(slim)].slice(-PLAY_LOG_MAX), operations: sum };
  };
  return {
    /** 直前のページの控え（無ければ null） */
    previous: () => previous,
    /** 今の編集の、ここまでの再生を控える。ended: この編集はもう終わり（次の編集の分を、この後ろに足す）。 @param {readonly any[]} runs @param {Record<string, number>} operations @param {boolean} [ended] */
    keep(runs, operations, ended = false) {
      const all = joined(runs, operations);
      if (ended) past = all;
      if (!all.runs.length) return;
      try { getStorage().setItem(PLAY_LOG_KEY, JSON.stringify(all)); } catch (_) { /* 控えられなくても、編集と再生は続ける */ }
    }
  };
}
