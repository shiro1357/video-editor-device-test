// プロジェクトの時刻（整数マイクロ秒）と、時刻表（Media Index）のコマと、video 要素の時刻（秒）の対応。
// - 依頼の時刻 → Sequence のコマ番号（app/render-plan の関数）→ 動画のコマ → video に入れる時刻（コマの真ん中）
// - rVFC の mediaTime → 時刻表の最も近いコマ → 分類（exact / previous / next / other / out-of-tolerance / undetermined）
// DOM を使わない（Node とブラウザーの両方で動く）。

import { createFrameLookup } from '../media-index/lookup.js';
import { projectTimeUsToFrameIndex, frameIndexToProjectTimeUs, findSourceFrameAtProjectTime, mapProjectTimeToSourceTime } from '../render-plan/time-mapping.js';

/**
 * @typedef {'exact'|'previous'|'next'|'other'|'out-of-tolerance'|'undetermined'} FrameClassification
 * @typedef {{
 *   requestedProjectTimeUs: number,
 *   clamped: null|'before-start'|'after-end',
 *   effectiveProjectTimeUs: number,
 *   frameIndex: number,
 *   frameProjectTimeUs: number,
 *   mappedSourceTimeUs: number,
 *   sourceFrameIndex: number,
 *   sourceFrameStartUs: number,
 *   sourceFrameEndUs: number,
 *   videoTargetTimeUs: number,
 *   videoTargetTimeSec: number
 * }} ResolvedTarget
 *   frameIndex は Sequence のコマ番号。sourceFrameIndex は時刻表の表示順の番号（この段階のクリップ1つ・等速では同じ）。
 *   videoTargetTimeUs はコマの始まりと終わりの中間（0.5 µs になることがある）。
 * @typedef {{
 *   mediaTimeSec: number,
 *   mediaTimeUs: number,
 *   nearestIndex: number,
 *   nearestPtsUs: number,
 *   diffUs: number,
 *   toleranceUs: number,
 *   matchedIndex: number|null
 * }} MediaTimeMatch
 *   matchedIndex は差が許容範囲（1 ms と、そのコマの長さの4分の1の小さい方）以内のときだけ入る。
 */

/** @param {unknown} v @returns {v is number} */
const isInt = v => typeof v === 'number' && Number.isSafeInteger(v);

/**
 * 1 µs 単位にした mediaTime（秒）。
 * @param {number} sec
 */
export function secondsToUs(sec) { return Math.round(sec * 1e6); }

/**
 * 許容範囲（µs）: 1 ms と、そのコマの長さの4分の1（切り捨て）の小さい方。
 * @param {number} frameDurationUs
 */
export function toleranceForFrame(frameDurationUs) { return Math.min(1000, Math.floor(frameDurationUs / 4)); }

/**
 * 実際に出たコマ（時刻表の番号）と、頼んだコマの番号から分類する。
 * @param {MediaTimeMatch|null} match null は通知が無い（rVFC が無い・時間切れ）
 * @param {number} expectedIndex
 * @returns {FrameClassification}
 */
export function classifyMatch(match, expectedIndex) {
  if (!match) return 'undetermined';
  if (match.matchedIndex === null) return 'out-of-tolerance';
  const d = match.matchedIndex - expectedIndex;
  if (d === 0) return 'exact';
  if (d === -1) return 'previous';
  if (d === 1) return 'next';
  return 'other';
}

/**
 * 再生計画と時刻表から、プレビュー用の対応表を作る。
 * この段階では「クリップ1つ・プロジェクトの 0 から始まる・動画の 0 から始まる・等速」だけを扱う（createSingleClipProject の形）。
 * それ以外の形では UNSUPPORTED_LAYOUT のエラーを投げる（推測で広げない）。
 * @param {{plan: any, index: any}} input
 */
export function createFrameTimeline(input) {
  const { plan, index } = input;
  const layers = plan.videoLayers.filter((/** @type {any} */ l) => l.clips.length > 0);
  if (layers.length !== 1 || layers[0].clips.length !== 1) throw layoutError('映像クリップが1つではない');
  const clip = layers[0].clips[0];
  if (clip.timelineStartUs !== 0 || clip.sourceInUs !== 0 || clip.timelineEndUs - clip.timelineStartUs !== clip.sourceOutUs - clip.sourceInUs) {
    throw layoutError('クリップが 0 から始まる等速の形ではない');
  }
  if (clip.assetId !== index.assetId || clip.streamId !== index.streamId) throw layoutError('クリップと時刻表の素材が違う');
  const lookup = createFrameLookup(index);
  const disp = lookup.displayOrder();
  const starts = disp.map(s => s.normalizedPtsUs);
  const durations = disp.map(s => s.normalizedDurationUs);
  const frameRate = { num: plan.sequence.frameRate.num, den: plan.sequence.frameRate.den };
  const durationUs = plan.durationUs;
  if (!isInt(durationUs) || durationUs <= 0) throw layoutError('長さが正でない');
  // 最後のコマ番号は durationUs − 1 を含むコマ（仕様 §4.1 の ceil の式は使わない。基準動画で1コマ多くなるため）
  const lastFrameIndex = projectTimeUsToFrameIndex(durationUs - 1, frameRate);

  /**
   * 外からの依頼（プロジェクトの時刻）を、コマと video に入れる時刻に直す。範囲外は先頭か最後のコマに直し、直したことを返す。
   * @param {number} projectTimeUs 整数マイクロ秒
   * @returns {ResolvedTarget}
   */
  function resolve(projectTimeUs) {
    if (!isInt(projectTimeUs)) throw new RangeError('プロジェクトの時刻は整数マイクロ秒（安全な整数）');
    /** @type {ResolvedTarget['clamped']} */
    let clamped = null;
    let k;
    if (projectTimeUs < 0) { clamped = 'before-start'; k = 0; }
    else if (projectTimeUs >= durationUs) { clamped = 'after-end'; k = lastFrameIndex; }
    else k = Math.min(projectTimeUsToFrameIndex(projectTimeUs, frameRate), lastFrameIndex);
    const frameProjectTimeUs = frameIndexToProjectTimeUs(k, frameRate);
    const hit = findSourceFrameAtProjectTime(clip, lookup, frameProjectTimeUs);
    if (hit.status !== 'frame') throw layoutError('コマ ' + k + ' に対応する動画のコマが無い（' + hit.status + '）');
    const st = mapProjectTimeToSourceTime(clip, frameProjectTimeUs);
    const mid = (hit.frameStartUs + hit.frameEndUs) / 2;
    return {
      requestedProjectTimeUs: projectTimeUs,
      clamped,
      effectiveProjectTimeUs: clamped === 'before-start' ? 0 : clamped === 'after-end' ? frameProjectTimeUs : projectTimeUs,
      frameIndex: k,
      frameProjectTimeUs,
      mappedSourceTimeUs: st.inClip ? st.floorUs : hit.frameStartUs,
      sourceFrameIndex: hit.sample.displayOrderIndex,
      sourceFrameStartUs: hit.frameStartUs,
      sourceFrameEndUs: hit.frameEndUs,
      videoTargetTimeUs: mid,
      videoTargetTimeSec: mid / 1e6
    };
  }

  /**
   * rVFC の mediaTime（秒）を時刻表の最も近いコマと比べる。原点が違っても補正しない（差をそのまま返す）。
   * @param {number} mediaTimeSec
   * @returns {MediaTimeMatch}
   */
  function matchMediaTime(mediaTimeSec) {
    const us = secondsToUs(mediaTimeSec);
    // 始まりが us 以下で最大のコマと、その次のコマの近い方
    let lo = 0, hi = starts.length - 1, k = -1;
    while (lo <= hi) { const m = (lo + hi) >>> 1; if (starts[m] <= us) { k = m; lo = m + 1; } else hi = m - 1; }
    let near;
    if (k < 0) near = 0;
    else if (k === starts.length - 1) near = k;
    else near = (us - starts[k] <= starts[k + 1] - us) ? k : k + 1;
    const diffUs = us - starts[near];
    const toleranceUs = toleranceForFrame(durations[near]);
    return { mediaTimeSec, mediaTimeUs: us, nearestIndex: near, nearestPtsUs: starts[near], diffUs, toleranceUs, matchedIndex: Math.abs(diffUs) <= toleranceUs ? near : null };
  }

  /**
   * 時刻表の表示順の番号 → Sequence のコマ番号（この段階の形では、動画の時刻 = プロジェクトの時刻）。
   * @param {number} sourceIndex
   */
  function sourceIndexToFrameIndex(sourceIndex) {
    return Math.min(projectTimeUsToFrameIndex(starts[sourceIndex], frameRate), lastFrameIndex);
  }

  return Object.freeze({
    frameRate, durationUs, lastFrameIndex, frameCount: lastFrameIndex + 1, sourceFrameCount: starts.length,
    resolve,
    /** @param {number} k Sequence のコマ番号 */
    frameIndexToProjectTimeUs: (/** @type {number} */ k) => frameIndexToProjectTimeUs(k, frameRate),
    matchMediaTime,
    sourceIndexToFrameIndex,
    /** @param {number} i */
    sourceFrameStartUs: (/** @type {number} */ i) => starts[i]
  });
}

/** @param {string} msg */
function layoutError(msg) {
  const e = new Error('この段階では扱わない形: ' + msg);
  /** @type {any} */ (e).code = 'UNSUPPORTED_LAYOUT';
  return e;
}
