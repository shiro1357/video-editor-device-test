// 確認用ページの記録（JSON）。上限 2,000 件（超えたら古いものから捨て、捨てた数を残す）。
// 動画の中身・ファイル名・パス・URL・指紋（SHA-256）は入れない。

import { RECORD_LIMIT } from './constants.js';
import { PREVIEW_VERSION } from './version.js';
import { PARSER_ID, PARSER_VERSION, MEDIA_INDEX_BUILDER_VERSION } from '../media-index/build-video-index.js';
import { COMPILER_VERSION } from '../render-plan/compile-render-plan.js';

/** 記録の形の版。 */
export const RECORD_FORMAT = 'vs01c-preview-check/1';

/**
 * シークの結果から、記録に残す項目だけを取り出す。
 * @param {import('./controller.js').SeekResult} r
 */
export function seekEntry(r) {
  return {
    type: 'seek',
    kind: r.kind,
    requestId: r.requestId,
    requestedProjectTimeUs: r.requestedProjectTimeUs,
    clamped: r.clamped,
    requestedFrameIndex: r.frameIndex,
    frameProjectTimeUs: r.frameProjectTimeUs,
    mappedSourceTimeUs: r.mappedSourceTimeUs,
    expectedSourceFrameIndex: r.expectedSourceFrameIndex,
    expectedSourcePtsUs: r.expectedSourcePtsUs,
    videoTargetTimeSec: r.videoTargetTimeSec,
    mediaTimeSec: r.mediaTimeSec,
    matchedFrameIndex: r.matchedFrameIndex,
    matchedSourceFrameIndex: r.matchedSourceFrameIndex,
    nearestSourceFrameIndex: r.nearestSourceFrameIndex,
    nearestPtsUs: r.nearestPtsUs,
    diffUs: r.diffUs,
    toleranceUs: r.toleranceUs,
    classification: r.classification,
    outcome: r.outcome,
    skipped: r.skipped,
    interrupted: r.interrupted,
    elapsedMs: round3(r.elapsedMs),
    seekedSeen: r.seekedSeen,
    seekedAtMs: r.seekedAtMs === null ? null : round3(r.seekedAtMs),
    firstFrameAtMs: r.firstFrameAtMs === null ? null : round3(r.firstFrameAtMs),
    presentedFrames: r.presentedFrames,
    candidates: r.candidates,
    staleIgnored: r.staleIgnored,
    notNewIgnored: r.notNewIgnored,
    ...(r.note ? { note: r.note } : {})
  };
}

/** @param {number} v */
function round3(v) { return Math.round(v * 1000) / 1000; }

/**
 * @param {{limit?: number, now?: () => number}} [opts]
 */
export function createRecordLog(opts = {}) {
  const limit = opts.limit || RECORD_LIMIT;
  const now = opts.now || (() => 0);
  /** @type {any[]} */
  let entries = [];
  let dropped = 0, seq = 0;
  return {
    /** @param {Record<string, unknown>} entry */
    add(entry) {
      entries.push(Object.assign({ n: ++seq, atMs: round3(now()) }, entry));
      if (entries.length > limit) { const k = entries.length - limit; entries = entries.slice(k); dropped += k; }
    },
    list: () => entries.slice(),
    dropped: () => dropped,
    clear() { entries = []; dropped = 0; },
    limit
  };
}

/**
 * 保存・コピーする JSON の中身を作る。
 * @param {{
 *   device: string|null,
 *   browser: {userAgent?: string, platform?: string, language?: string, devicePixelRatio?: number, rvfc?: boolean},
 *   media: Record<string, unknown>|null,
 *   log: ReturnType<typeof createRecordLog>,
 *   fixedCheck?: any,
 *   resources?: Record<string, number>,
 *   createdAt?: string
 * }} input
 */
export function buildReport(input) {
  const fc = input.fixedCheck ? {
    planned: input.fixedCheck.planned, inRange: input.fixedCheck.inRange, run: input.fixedCheck.run,
    matched: input.fixedCheck.matched, matchedSkipped: input.fixedCheck.matchedSkipped,
    classes: input.fixedCheck.classes, stopped: input.fixedCheck.stopped, completed: input.fixedCheck.completed,
    items: input.fixedCheck.items.map((/** @type {any} */ it) => ({ position: it.position, frameIndex: it.frameIndex, status: it.status, ...(it.result ? { requestId: it.result.requestId, classification: it.result.classification, outcome: it.result.outcome, skipped: it.result.skipped } : {}) }))
  } : null;
  return {
    format: RECORD_FORMAT,
    createdAt: input.createdAt || null,
    device: input.device,
    browser: input.browser,
    versions: {
      preview: PREVIEW_VERSION,
      renderPlanCompiler: COMPILER_VERSION,
      mediaIndexParserId: PARSER_ID,
      mediaIndexParserVersion: PARSER_VERSION,
      mediaIndexBuilder: MEDIA_INDEX_BUILDER_VERSION
    },
    audio: 'omitted（音は常に muted。このページでは音声を扱わない）',
    colorAccuracy: 'not-verified（このページでは色の正確さを確かめていない）',
    media: input.media,
    fixedCheck: fc,
    resources: input.resources || null,
    recordLimit: input.log.limit,
    droppedEntries: input.log.dropped(),
    entries: input.log.list()
  };
}
