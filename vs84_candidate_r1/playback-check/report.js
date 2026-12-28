// 記録（JSON、形式名 vs02b-playback-check/1）を作る。純粋な関数（DOM に触らない）。
// 許可リスト方式: ここに書いた項目だけを写す。ファイル名・パス・SHA-256・保存庫の id・動画の中身は入れない。
// メモリーは測らない（Safari では測れない。推測で書かない）。
/** 音の出口を作り直した理由（engine.js の contextRebuilds）: 「音が出ないとき」を押した・画面が隠れて戻った・音の中断のあと・音の出口の時刻が進まなかったあと・resume() が返らなかったあと */
export const REBUILD_REASONS = Object.freeze(['BUTTON', 'HIDDEN', 'INTERRUPTED', 'CLOCK_STOPPED', 'RESUME_TIMEOUT']);
export const REPORT_FORMAT = 'vs02b-playback-check/1';
export const DEVICES = Object.freeze(['ipad-10', 'ipad-a16', 'windows', 'other']);
export const JUNCTION_JUDGMENTS = Object.freeze(['smooth', 'dropout', 'overlap', 'unknown']);
export const SYNC_JUDGMENTS = Object.freeze(['in-sync', 'audio-early', 'audio-late', 'unknown']);
export const PRIVACY_NOTE = '動画のファイル名・パス・SHA-256・保存庫の id・動画の中身は記録していない。端末名は利用者が選んだ値。メモリーは測っていない。';

/** @param {unknown} v */
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** @param {unknown} v */
const int = v => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
/** @param {unknown} v */
const bool = v => (typeof v === 'boolean' ? v : null);
/** @param {unknown} v @param {readonly string[]} allowed */
const oneOf = (v, allowed) => (typeof v === 'string' && allowed.includes(v) ? v : null);
/** 短い記号の文字列だけ（code・codec・状態の名前）。 @param {unknown} v */
const token = v => (typeof v === 'string' && /^[A-Za-z0-9._:+\-/ ]{1,64}$/.test(v) ? v : null);
/** 説明の文（パス・URL・ファイル名らしいものを伏せる）。 @param {unknown} v */
function text(v) {
  if (typeof v !== 'string') return null;
  let t = v;
  t = t.replace(/[A-Za-z]:\\[^\s"'<>|]*/g, '[path]');
  t = t.replace(/(?<![\w.:])\/(?:Users|home|private|var|tmp|Volumes|storage|mnt|root)\/[^\s"'<>|]*/g, '[path]');
  t = t.replace(/(?:blob:)?https?:\/\/[^\s"'<>]*|blob:[^\s"'<>]*/g, '[url]');
  t = t.replace(/[^\s\\/"'<>|:*?]+\.(?:mp4|mov|m4v|mkv|webm|aac|m4a|json|wav)\b/gi, '[file]');
  t = t.replace(/\b[0-9a-f]{64}\b/gi, '[hash]');
  t = t.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]');
  return t.length > 300 ? t.slice(0, 300) + '…' : t;
}
/** @param {any} s */
const summary = s => (s && typeof s === 'object' ? { count: int(s.count), median: num(s.median), p95: num(s.p95), max: num(s.max), min: num(s.min) } : null);
/** @param {unknown} a @param {(x: any) => any} f @param {number} [max] */
const list = (a, f, max = 500) => (Array.isArray(a) ? a.slice(0, max).map(f) : []);

/**
 * @param {{device: unknown, userAgent: unknown, pageVersion: string, createdAt: string,
 *   clips: any[], stats: any, visibility: any[], judgments: {junctions: any[], sync: unknown}, resourcesAfterDestroy?: any, notes?: any[]}} input
 *   clips: [{sourceIndex, sourceInUs, sourceOutUs, timelineStartUs, timelineEndUs}]（sourceKey は渡さない・写さない）
 */
export function buildPlaybackReport(input) {
  const st = input.stats || {};
  const ac = st.audioContext || null;
  return {
    format: REPORT_FORMAT,
    page: { name: 'playback-check', version: token(input.pageVersion) },
    device: oneOf(input.device, DEVICES),
    browser: { userAgent: text(input.userAgent) },
    createdAt: text(input.createdAt),
    audioContext: ac ? {
      requestedSampleRate: int(ac.requestedSampleRate), requestedRateAccepted: bool(ac.requestedRateAccepted), sampleRate: num(ac.sampleRate),
      baseLatency: num(ac.baseLatency), outputLatency: num(ac.outputLatency), audioSession: oneOf(ac.audioSession, ['playback', 'unavailable', 'failed'])
    } : null,
    clips: list(input.clips, (c, i) => ({
      index: i, sourceIndex: int(c.sourceIndex), sourceInUs: int(c.sourceInUs), sourceOutUs: int(c.sourceOutUs),
      timelineStartUs: int(c.timelineStartUs), timelineEndUs: int(c.timelineEndUs),
      durationUs: int(c.timelineEndUs) !== null && int(c.timelineStartUs) !== null ? c.timelineEndUs - c.timelineStartUs : null
    })),
    sources: list(st.sources, s => ({
      index: int(s.index), sizeBytes: int(s.sizeBytes),
      video: s.video ? { codec: token(s.video.codec), displayWidth: int(s.video.displayWidth), displayHeight: int(s.video.displayHeight), rotation: int(s.video.rotation), durationSec: num(s.video.durationSec) } : null,
      audio: s.audio ? { codec: token(s.audio.codec), channels: int(s.audio.channels), sampleRate: num(s.audio.sampleRate) } : null,
      hasAudio: !!s.audio
    })),
    runs: list(st.runs, r => ({
      startUs: int(r.startUs), endUs: int(r.endUs), endedBy: token(r.endedBy), startedAtMs: num(r.startedAtMs), endedAtMs: num(r.endedAtMs),
      outputSampleRate: num(r.outputSampleRate),
      junctions: list(r.junctions, j => ({
        index: int(j.index), intendedGapSamples: int(j.intendedGapSamples), audioGapSamples: int(j.audioGapSamples), audioOverlapSamples: int(j.audioOverlapSamples),
        passed: bool(j.passed), videoPrepared: bool(j.videoPrepared), firstFrameDelayMs: num(j.firstFrameDelayMs)
      })),
      audio: r.audio ? { chunks: int(r.audio.chunks), lateSamples: int(r.audio.lateSamples), sourceGapSamples: int(r.audio.sourceGapSamples), silentClips: int(r.audio.silentClips),
        scheduledSamples: int(r.audio.scheduledSamples), readersOpened: int(r.audio.readersOpened), readersMax: int(r.audio.readersMax), prepMs: summary(r.audio.prepMs), skippedClips: int(r.audio.skippedClips), rebuilds: int(r.audio.rebuilds), failedLanes: int(r.audio.failedLanes) } : null,
      peak: num(r.peak), contextRebuilds: list(r.contextRebuilds, c => oneOf(c, REBUILD_REASONS), 20),
      framesDrawn: int(r.framesDrawn), framesSkipped: int(r.framesSkipped), blackDraws: int(r.blackDraws), driftMs: summary(r.driftMs)
    })),
    seeks: list(st.seeks, s => ({ toUs: int(s.toUs), firstFrameMs: num(s.firstFrameMs), drawn: bool(s.drawn), whilePlaying: bool(s.whilePlaying) })),
    pauses: int(st.pauses), resumes: int(st.resumes),
    contextStates: list(st.contextStates, s => ({ state: token(s.state), atMs: num(s.atMs) })),
    contextRebuilds: list(st.contextRebuilds, s => ({ code: oneOf(s.code, REBUILD_REASONS), atMs: num(s.atMs) })),
    visibility: list(input.visibility, v => ({ state: oneOf(v.state, ['hidden', 'visible']), atMs: num(v.atMs) })),
    clockBasis: st.clockBasis ? { outputTimestamp: int(st.clockBasis.outputTimestamp), currentTime: int(st.clockBasis.currentTime) } : null,
    errors: list(st.errors, e => ({ code: token(e.code), message: text(e.message), atMs: num(e.atMs) })),
    judgments: {
      junctions: list(input.judgments && input.judgments.junctions, j => ({ index: int(j.index), value: oneOf(j.value, JUNCTION_JUDGMENTS) })),
      sync: oneOf(input.judgments && input.judgments.sync, SYNC_JUDGMENTS)
    },
    resourcesAfterDestroy: input.resourcesAfterDestroy ? {
      audioNodes: int(input.resourcesAfterDestroy.audioNodes), framesHeld: int(input.resourcesAfterDestroy.framesHeld), readers: int(input.resourcesAfterDestroy.readers),
      inputs: int(input.resourcesAfterDestroy.inputs), raf: int(input.resourcesAfterDestroy.raf), timers: int(input.resourcesAfterDestroy.timers), audioContext: token(input.resourcesAfterDestroy.audioContext)
    } : null,
    notes: list(input.notes, n => ({ code: token(n.code), message: text(n.message), atMs: num(n.atMs) }), 200),
    privacy: PRIVACY_NOTE
  };
}

/** 5 秒ずつ 3 クリップ（0–5・10–15・20–25 秒）の区間（P-26 と同じ並び）。 */
export const SAME_SOURCE_PIECES_US = Object.freeze([[0, 5000000], [10000000, 15000000], [20000000, 25000000]].map(a => Object.freeze(a)));

/**
 * 入力の秒（文字列）→ 整数マイクロ秒。不正なら null。
 * @param {unknown} s
 */
export function secondsToUs(s) {
  if (typeof s !== 'string' || !/^\s*\d+(?:\.\d{1,6})?\s*$/.test(s)) return null;
  const [a, b = ''] = s.trim().split('.');
  const us = Number(a) * 1000000 + Number((b + '000000').slice(0, 6));
  return Number.isSafeInteger(us) ? us : null;
}

/** 表示用: マイクロ秒 → 「12.345 秒」。 @param {number} us */
export const usText = us => (us / 1e6).toFixed(3) + ' 秒';
