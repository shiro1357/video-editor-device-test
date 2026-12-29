// 試験ページの記録（JSON）を作る。形式名 vs01e1-media-store-probe/1。
// 入れるものは、ここで1項目ずつ選んで写す（許可リスト）。ファイル名・パス・SHA-256 の全体・動画の中身は、入れようとしても入らない。
// 文字列は、決まった語（種類・端末名など）・UUID・ISO の日時・ブラウザー情報だけを通す。数字は有限の数だけを通す。

import { MEDIA_STORE_VERSION } from './version.js';
import { DEFAULT_CHUNK_BYTES, SPACE_MARGIN_BYTES } from './constants.js';

export const PROBE_RECORD_FORMAT = 'vs01e1-media-store-probe/1';
export const PROBE_PAGE_VERSION = 'app-media-store-probe/0.1.0';
export const RECORD_LIMIT = 2000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const WORD_RE = /^[A-Za-z0-9_-]{1,48}$/; // 点を含めない（ファイル名の形を通さない）
/** エラー名（QuotaExceededError など）。 */
const ERRNAME_RE = /^[A-Z][A-Za-z]{2,40}(Error|Exception)$/;
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const DEVICES = ['windows-pc', 'ipad-10th', 'ipad-a16'];
const OPEN_KINDS = ['timeout', 'video-error', 'unknown'];
const FAILURE_KINDS = ['aborted', 'insufficient-space', 'quota-exceeded', 'write-failed', 'read-failed', 'size-mismatch', 'invalid-source', 'not-found', 'corrupt', 'unsupported', 'unknown'];

/** @param {any} v */ const num = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
/** @param {any} v */ const bool = v => (typeof v === 'boolean' ? v : null);
/** @param {any} v */ const uuid = v => (typeof v === 'string' && UUID_RE.test(v) ? v : null);
/** @param {any} v */ const errName = v => (typeof v === 'string' && ERRNAME_RE.test(v) ? v : null);
/** @param {any} v */ const word = v => (typeof v === 'string' && WORD_RE.test(v) ? v : null);
/** @param {any} v */ const iso = v => (typeof v === 'string' && ISO_RE.test(v) ? v : null);
/** @param {any} v @param {string[]} set */ const oneOf = (v, set) => (typeof v === 'string' && set.includes(v) ? v : null);
/** ブラウザー情報の文字列（UA など）。長さを制限し、制御文字を落とす。 @param {any} v */
const text = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 300) : null);

/** @param {any} f */
function pickFailure(f) {
  if (!f) return null;
  return { kind: oneOf(f.kind, FAILURE_KINDS) || 'unknown', causeName: errName(f.causeName) };
}

/** @param {any} r */
export function pickImport(r) {
  r = r || {};
  const t = r.timing || null;
  const p = r.precheck || null;
  return {
    n: num(r.n),
    sizeBytes: num(r.sizeBytes),
    bytesWritten: num(r.bytesWritten),
    outcome: oneOf(r.outcome, ['completed', 'aborted', 'failed']),
    failure: pickFailure(r.failure),
    ms: num(r.ms),
    seconds: num(r.ms === null || r.ms === undefined ? null : r.ms / 1000),
    mbPerSec: num(r.mbPerSec),
    chunkBytes: num(r.chunkBytes),
    chunks: num(r.chunks),
    timing: t ? { hashMs: num(t.hashMs), readWaitMs: num(t.readWaitMs), writeWaitMs: num(t.writeWaitMs) } : null,
    precheck: p ? { checked: bool(p.checked), freeBytes: num(p.free), neededBytes: num(p.needed) } : null,
    id: uuid(r.id)
  };
}

/** @param {any} s */
function pickSeek(s) {
  s = s || {};
  return { label: oneOf(s.label, ['25%', '50%', '75%', '先頭']), run: num(s.run), seekedMs: num(s.seekedMs), frameMs: num(s.frameMs), timedOut: bool(s.timedOut) };
}

/** @param {any} r */
export function pickOpen(r) {
  r = r || {};
  const pb = r.playback || null;
  const v = r.video || null;
  return {
    n: num(r.n),
    id: uuid(r.id),
    blobKind: oneOf(r.blobKind, ['file', 'file-sliced-with-type']),
    fileSizeBytes: num(r.fileSizeBytes),
    getFileMs: num(r.getFileMs),
    loadedMetadataMs: num(r.loadedMetadataMs),
    loadedDataMs: num(r.loadedDataMs),
    firstFrameMs: num(r.firstFrameMs),
    firstFrameVia: oneOf(r.firstFrameVia, ['rvfc', 'loadeddata-only']),
    seeks: Array.isArray(r.seeks) ? r.seeks.slice(0, 40).map(pickSeek) : [],
    playback: pb ? {
      started: bool(pb.started), requestedSeconds: num(pb.requestedSeconds), actualSeconds: num(pb.actualSeconds),
      rvfcFrames: num(pb.rvfcFrames), totalVideoFrames: num(pb.totalVideoFrames), droppedVideoFrames: num(pb.droppedVideoFrames),
      endTimeSec: num(pb.endTimeSec), error: errName(pb.error)
    } : null,
    video: v ? { width: num(v.width), height: num(v.height), durationSec: num(v.durationSec) } : null,
    error: r.error ? { kind: oneOf(r.error.kind, [...FAILURE_KINDS, ...OPEN_KINDS]) || 'unknown', mediaErrorCode: num(r.error.mediaErrorCode), name: errName(r.error.name) } : null,
    finished: bool(r.finished)
  };
}

/** @param {any} s */
function pickMem(s) {
  s = s || {};
  return { phase: oneOf(s.phase, ['before', 'during', 'after']), atMs: num(s.atMs), usedMB: num(s.usedMB), totalMB: num(s.totalMB), limitMB: num(s.limitMB) };
}

/** @param {any} e */
function pickEstimate(e) { return e ? { usageBytes: num(e.usage), quotaBytes: num(e.quota) } : null; }

/** 記録の経過（イベント）の一覧。上限 2,000 件、超えたら古いものから捨てて、捨てた数を残す。 */
export function createProbeLog(/** @type {{now?: () => number, limit?: number}} */ o = {}) {
  const now = o.now || (() => 0);
  const limit = o.limit || RECORD_LIMIT;
  /** @type {any[]} */ let entries = [];
  let dropped = 0, seq = 0;
  return {
    /** @param {string} type @param {Record<string, any>} [data] 種類（word）と、数・真偽・語だけを残す */
    add(type, data = {}) {
      /** @type {Record<string, any>} */ const e = { n: ++seq, atMs: num(now()), type: word(type) || 'event' };
      for (const [k, v] of Object.entries(data)) {
        if (!WORD_RE.test(k)) continue;
        if (typeof v === 'number') e[k] = num(v);
        else if (typeof v === 'boolean') e[k] = v;
        else if (typeof v === 'string' && (WORD_RE.test(v) || UUID_RE.test(v))) e[k] = v;
        else if (v === null) e[k] = null;
      }
      entries.push(e);
      if (entries.length > limit) { const k = entries.length - limit; entries = entries.slice(k); dropped += k; }
    },
    list: () => entries.slice(),
    dropped: () => dropped,
    limit
  };
}

/**
 * @param {{
 *   device: string|null,
 *   browser: any, support: any,
 *   settings?: {chunkBytes?: number, spaceMarginBytes?: number},
 *   startup?: any, imports: any[], memory: {supported: boolean, samples: any[]},
 *   entries: any[], opens: any[], persistence: any, resources?: Record<string, number>|null,
 *   log: ReturnType<typeof createProbeLog>, createdAt?: string
 * }} i
 */
export function buildProbeReport(i) {
  const b = i.browser || {};
  const s = i.support || {};
  const st = i.startup || {};
  const pers = i.persistence || {};
  return {
    format: PROBE_RECORD_FORMAT,
    createdAt: iso(i.createdAt) || null,
    device: oneOf(i.device, DEVICES),
    browser: {
      userAgent: text(b.userAgent), platform: text(b.platform), language: text(b.language),
      devicePixelRatio: num(b.devicePixelRatio), maxTouchPoints: num(b.maxTouchPoints), rvfc: bool(b.rvfc),
      viewport: b.viewport ? { width: num(b.viewport.width), height: num(b.viewport.height) } : null
    },
    support: { getDirectory: bool(s.getDirectory), createWritable: bool(s.createWritable), locks: bool(s.locks), secureContext: bool(s.secureContext), fileStream: bool(s.fileStream) },
    versions: { mediaStore: MEDIA_STORE_VERSION, probePage: PROBE_PAGE_VERSION },
    settings: { chunkBytes: num(i.settings && i.settings.chunkBytes) ?? DEFAULT_CHUNK_BYTES, spaceMarginBytes: num(i.settings && i.settings.spaceMarginBytes) ?? SPACE_MARGIN_BYTES },
    startup: {
      incompleteFound: st.incompleteFound ? { count: num(st.incompleteFound.count), bytes: num(st.incompleteFound.bytes) } : null,
      cleaned: st.cleaned ? { removed: num(st.cleaned.removed), bytes: num(st.cleaned.bytes), skipped: bool(st.cleaned.skipped) } : null,
      entriesAtStart: num(st.entriesAtStart)
    },
    imports: i.imports.map(pickImport),
    memory: {
      supported: !!(i.memory && i.memory.supported),
      note: i.memory && i.memory.supported
        ? 'performance.memory（Chrome だけ）。JS のヒープの値で、ArrayBuffer の本体などは含まれないことがある。メモリーが足りたかの結論は「クラッシュせずに終わったか」で判断する。'
        : 'このブラウザーでは取れない（推測しない）。メモリーが足りたかの結論は「クラッシュせずに終わったか」で判断する。',
      samples: i.memory && Array.isArray(i.memory.samples) ? i.memory.samples.slice(0, 300).map(pickMem) : []
    },
    store: { entries: i.entries.map((/** @type {any} */ e) => ({ id: uuid(e.id), sizeBytes: num(e.size), importedAt: iso(e.importedAt) })) },
    opens: i.opens.map(pickOpen),
    persistence: {
      persistRequests: Array.isArray(pers.persistRequests) ? pers.persistRequests.slice(0, 20).map((/** @type {any} */ r) => ({ atMs: num(r.atMs), supported: bool(r.supported), granted: bool(r.granted) })) : [],
      persistedNow: bool(pers.persistedNow),
      estimateAtStart: pickEstimate(pers.estimateAtStart),
      estimateNow: pickEstimate(pers.estimateNow)
    },
    resources: i.resources ? Object.fromEntries(Object.entries(i.resources).map(([k, v]) => [word(k) || 'x', num(v)])) : null,
    recordLimit: i.log.limit,
    droppedEntries: i.log.dropped(),
    entries: i.log.list()
  };
}
