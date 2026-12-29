// 記録（JSON、形式名 vs02c-editor/8）を作る。純粋な関数。許可リスト方式: ここに書いた項目だけを写す。
// ファイル名・SHA-256・保存庫の id・クリップの位置・編集データの全文・入力した文字の文・エラーの文章は入れない。
import { buildPlaybackReport } from '../playback-check/report.js';
import { CHOICES as EXPORT_CHOICES } from '../export/settings.js';
import { summarize } from '../playback/stats.js';
import { CHOICES, RESULTS } from './cloud-log.js';
import { PLAY_LOG_MAX } from './play-log.js';
import { OPERATIONS } from './session.js';
import { OPEN_HOWS, SAVE_FAILURES } from './storage-log.js';

export const REPORT_FORMAT = 'vs02c-editor/9';
export const PRIVACY_NOTE = '動画と音のファイル名・SHA-256・保存庫の id・編集データの全文・入力した文字の文は記録していない。Google ドライブの許可・クライアント ID・ファイルの ID と名前・メールも記録していない。メモリーは測っていない。';

/** @param {unknown} v */
const int = v => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
/** @param {unknown} v */
const code = v => (typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(v) ? v : null);
/** code → 回数 だけを写す。 @param {any} o */
const codeCounts = o => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => code(k) && int(v) !== null));

/** 保存・開き直し・取り込みの記録（storage-log.js の中身）から、決めた項目だけを写す。 @param {any} s */
function storageReport(s) {
  const ms = (/** @type {any} */ a) => summarize(Array.isArray(a) ? a.filter((/** @type {any} */ x) => typeof x === 'number') : []);
  return {
    saves: int(s.saves), saveMs: ms(s.saveMs), conflicts: int(s.conflicts),
    saveFailures: Object.fromEntries(SAVE_FAILURES.map(k => [k, int(s.saveFailures && s.saveFailures[k]) ?? 0])),
    opens: (Array.isArray(s.opens) ? s.opens : []).map((/** @type {any} */ o) => ({ how: OPEN_HOWS.includes(o.how) || o.how === 'cloud' ? o.how : null, ok: o.ok === true, code: code(o.code), ms: int(o.ms), relinked: int(o.relinked) })),
    fileExports: int(s.fileExports), fileReads: int(s.fileReads), fileReadFailures: codeCounts(s.fileReadFailures),
    imports: int(s.imports), importMs: ms(s.importMs), importFailures: codeCounts(s.importFailures),
    persist: s.persist ? { supported: s.persist.supported === true, granted: typeof s.persist.granted === 'boolean' ? s.persist.granted : null } : null
  };
}

/** クラウド保存の記録（cloud-log.js の中身）。結果は、決めた名前だけを写す。 @param {any} s */
function cloudReport(s) {
  const results = (/** @type {any} */ r) => Object.fromEntries([...RESULTS, 'other'].filter(k => r && int(r[k]) !== null).map(k => [k, r[k]]));
  const op = (/** @type {string} */ k) => { const x = (s.ops && s.ops[k]) || {}, r = results(x.results); return { count: Object.values(r).reduce((a, b) => a + b, 0), results: r, ms: summarize(Array.isArray(x.ms) ? x.ms.filter((/** @type {any} */ v) => typeof v === 'number') : []) }; };
  return {
    used: s.used === true, scriptLoads: op('script'), logins: op('login'), sends: op('send'), confirms: op('confirm'), lists: op('list'), loads: op('load'),
    conflicts: int(s.conflicts), choices: Object.fromEntries(CHOICES.filter(k => s.choices && s.choices[k]).map(k => [k, results(s.choices[k])])),
    overwrittenOthers: { copies: int(s.copies), missing: int(s.missing) }
  };
}

/** 前のページの再生の控え（play-log.js の中身。端末に残っていたもの）から、決めた数字だけを写す。時刻・クリップの位置は無い。 @param {any} s */
function previousReport(s) {
  const list = (Array.isArray(s.runs) ? s.runs : []).filter((/** @type {any} */ r) => r && typeof r === 'object').slice(-PLAY_LOG_MAX);
  const { runs } = buildPlaybackReport(/** @type {any} */ ({ stats: { runs: list } }));
  return {
    operations: operationCounts(s.operations),
    runs: runs.map((/** @type {any} */ r, /** @type {number} */ i) => ({ playedMs: int(list[i].playedMs), junctions: int(list[i].junctionCount), endedBy: word(r.endedBy), outputSampleRate: r.outputSampleRate, audio: r.audio, peak: r.peak, contextRebuilds: r.contextRebuilds, readersUnclosed: int(list[i].readersUnclosed), framesDrawn: r.framesDrawn, framesSkipped: r.framesSkipped, blackDraws: r.blackDraws }))
  };
}
/** @param {any} o */
const operationCounts = o => Object.fromEntries(OPERATIONS.map(k => [k, int(o && o[k]) ?? 0]));

const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const rate = (/** @type {any} */ r) => (r ? { num: int(r.num), den: int(r.den) } : null);
/** 短い決まった形の言葉だけ（コーデックの名前など）。 @param {unknown} v */
const word = v => (typeof v === 'string' && /^[a-z0-9][a-z0-9.-]{0,31}$/i.test(v) ? v : null);

/** 書き出しで選べる値（app/export/settings.js）のどれかだけ。 @param {string} k @param {unknown} v */
const pick = (k, v) => (/** @type {any} */ (EXPORT_CHOICES)[k].includes(v) ? v : null);
/** 選んだ設定。決まった値だけ。 @param {any} o */
const settingsReport = o => (o ? Object.fromEntries(Object.keys(EXPORT_CHOICES).map(k => [k, pick(k, o[k])])) : null);

/** 書き出し 1 回の結果（app/export の結果）から、決めた項目だけを写す。確認ページでも使う。 @param {any} r */
export function exportRunReport(r) {
  const s = r.stats || {}, v = s.verify, w = r.wakeLock || {};
  return {
    ok: r.ok === true, code: code(r.code), cause: word(r.cause),
    durationUs: int(s.durationUs), frameCount: int(s.frameCount), width: int(s.width), height: int(s.height), frameRate: rate(s.frameRate), clips: int(s.clips),
    container: pick('container', s.container), audioChannels: pick('channels', s.audioChannels), audioSampleRate: pick('sampleRate', s.audioSampleRate),
    videoCodec: word(s.videoCodec), videoBitrate: int(s.videoBitrate), hardware: word(s.hardware), audioCodec: word(s.audioCodec), audioBitrate: int(s.audioBitrate),
    target: ['opfs', 'memory'].includes(s.target) ? s.target : null, bytes: int(s.bytes), elapsedMs: int(s.elapsedMs),
    realtime: int(s.elapsedMs) && int(s.durationUs) ? num(s.durationUs / 1000 / s.elapsedMs) : null, maxQueue: int(s.maxQueue), clampedSamples: int(s.clamped),
    verify: v ? {
      ok: v.ok === true, problems: (Array.isArray(v.problems) ? v.problems : []).map(code).filter(Boolean), decoded: int(v.decoded), probes: int(v.probes),
      video: v.video ? { codec: word(v.video.codec), width: int(v.video.width), height: int(v.video.height), frames: int(v.video.frames), durationSec: num(v.video.durationSec) } : null,
      audio: v.audio ? { codec: word(v.audio.codec), channels: int(v.audio.channels), sampleRate: int(v.audio.sampleRate), durationSec: num(v.audio.durationSec) } : null
    } : null,
    wakeLock: { supported: w.supported === true, acquired: int(w.acquired), released: int(w.released) }, hiddenCount: int(r.hiddenCount)
  };
}
/** 動画の書き出しの記録（export-log.js の中身）。 @param {any} s */
function exportReport(s) {
  const runs = Array.isArray(s.runs) ? s.runs : [];
  return {
    count: int(s.total), succeeded: runs.filter((/** @type {any} */ r) => r.ok === true).length, downloads: int(s.downloads), deletes: int(s.deletes),
    runs: runs.map((/** @type {any} */ r) => ({ ...exportRunReport(r), colorConfirmed: r.colorConfirmed === true, savedBefore: r.saved === true, settings: settingsReport(r.settings) }))
  };
}

/**
 * @param {{pageVersion: string, timelineApiVersion: unknown, userAgent: unknown, createdAt: string, counts: {operations: any, refusals: any}, openFailures: any,
 *   previousPage?: any, storage?: any, videoExport?: any, cloud?: any, frameRate: any, materials: {count: number, unknownColor: number}|null, queue: any, stats: any, resourcesAfterClose: any, textCount?: number|null, bgmCount?: number|null, imageCount?: number|null}} i textCount: 文字の数（文は受け取らない）。bgmCount: BGM の数。imageCount: 画像の場面の数
 */
export function buildEditorReport(i) {
  // 再生の記録は、再生の確認ページの許可リストをそのまま使う（文章の message は写さず code だけにする）
  const p = buildPlaybackReport({ device: null, userAgent: i.userAgent, pageVersion: i.pageVersion, createdAt: i.createdAt, clips: [], stats: i.stats || {}, visibility: [], judgments: { junctions: [], sync: null }, resourcesAfterDestroy: i.resourcesAfterClose });
  const fr = i.frameRate, q = i.queue || {};
  return {
    format: REPORT_FORMAT,
    page: { name: 'editor', version: p.page.version, timelineApiVersion: typeof i.timelineApiVersion === 'string' && /^timeline-api\/\d+$/.test(i.timelineApiVersion) ? i.timelineApiVersion : null },
    browser: p.browser,
    createdAt: p.createdAt,
    frameRate: fr ? {
      used: { num: int(fr.used && fr.used.num), den: int(fr.used && fr.used.den) },
      reason: ['first-clip-uniform', 'first-clip-not-uniform-fallback-30', 'restored'].includes(fr.reason) ? fr.reason : null,
      fallbackMaterials: int(fr.fallbackMaterials)
    } : null,
    materials: i.materials ? { count: int(i.materials.count), unknownColor: int(i.materials.unknownColor) } : null,
    operations: operationCounts(i.counts && i.counts.operations),
    texts: int(i.textCount),
    bgms: int(i.bgmCount),
    // 画像の場面の数と、写真を絵にする時間。足した回数は operations.imageAdd、断った理由は refusals
    images: { count: int(i.imageCount), decodeMs: summarize(Array.isArray(i.stats && i.stats.stillDecodeMs) ? i.stats.stillDecodeMs : []) },
    refusals: codeCounts(i.counts && i.counts.refusals),
    openFailures: codeCounts(i.openFailures),
    seeks: {
      requested: int(q.requested), replaced: int(q.replaced), skipped: int(q.skipped), done: int(q.seeks), failures: int(q.failures), maxInFlight: int(q.maxInFlight),
      ms: summarize(Array.isArray(q.seekMs) ? q.seekMs : []), playlistChanges: int(q.playlists), playlistMs: summarize(Array.isArray(q.playlistMs) ? q.playlistMs : [])
    },
    playback: { audioContext: p.audioContext, runs: p.runs.map((/** @type {any} */ r, /** @type {number} */ n) => ({ ...r, readersUnclosed: int(/** @type {any} */ (i.stats).runs[n].readersUnclosed) })), pauses: p.pauses, resumes: p.resumes, contextStates: p.contextStates, clockBasis: p.clockBasis, contextRebuilds: p.contextRebuilds, errors: p.errors.map((/** @type {any} */ e) => ({ code: e.code, atMs: e.atMs })) },
    previousPage: i.previousPage ? previousReport(i.previousPage) : null,
    storage: i.storage ? storageReport(i.storage) : null,
    export: i.videoExport ? exportReport(i.videoExport) : null,
    cloud: i.cloud ? cloudReport(i.cloud) : null,
    resourcesAfterClose: p.resourcesAfterDestroy,
    privacy: PRIVACY_NOTE
  };
}
