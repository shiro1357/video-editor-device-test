// 時刻表づくりの確認ページ（app/media-index-check.html）の記録（JSON）を作る。形式名 vs01e2a-media-index-check/1。
// 入れるものは、ここで1項目ずつ選んで写す（許可リスト）。ファイル名・パス・SHA-256 の全体・時刻表の全文・動画の中身・端末固有の識別子は、入れようとしても入らない。
// DOM を使わない（Node の自動テストで確かめる）。

import { pickColorSummary } from './color-summary.js';

export const CHECK_RECORD_FORMAT = 'vs01e2a-media-index-check/1';
export const CHECK_PAGE_VERSION = 'app-media-index-check/0.2.0';
export const RUN_LIMIT = 200;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE_RE = /^[A-Z][A-Z0-9_]{2,40}$/;
const CODEC_RE = /^avc[1-4]\.[0-9a-f]{6}$|^[a-z0-9]{4}(\.[0-9A-Za-z]{1,12}){0,3}$/;
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const DEVICES = ['ipad-10th', 'ipad-a16', 'windows-pc', 'other'];
const SOURCES = ['store', 'direct-file'];
const OUTCOMES = ['built', 'refused'];
const FP_SOURCES = ['given', 'computed-by-stream'];

/** @param {any} v */ const num = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
/** @param {any} v @param {string[]} set */ const oneOf = (v, set) => (typeof v === 'string' && set.includes(v) ? v : null);
/** ブラウザー情報の文字列（UA など）。長さを制限し、制御文字を落とす。 @param {any} v */
const text = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 300) : null);

/** 1回の「時刻表を作る」の結果を、許可した項目だけ写す。 @param {any} r */
export function pickRun(r) {
  r = r || {};
  return {
    n: num(r.n),
    source: oneOf(r.source, SOURCES),
    storeId: typeof r.storeId === 'string' && UUID_RE.test(r.storeId) ? r.storeId : null,
    sizeBytes: num(r.sizeBytes),
    outcome: oneOf(r.outcome, OUTCOMES),
    code: typeof r.code === 'string' && CODE_RE.test(r.code) ? r.code : null,
    codec: typeof r.codec === 'string' && CODEC_RE.test(r.codec) ? r.codec : null,
    frameCount: num(r.frameCount),
    durationUs: num(r.durationUs),
    fpsApprox: num(r.fpsApprox),
    moovBytes: num(r.moovBytes),
    moovOffset: num(r.moovOffset),
    topLevelBoxCount: num(r.topLevelBoxCount),
    bytesRead: num(r.bytesRead),
    readCalls: num(r.readCalls),
    ms: num(r.ms),
    fingerprintSource: oneOf(r.fingerprintSource, FP_SOURCES),
    hashedBytes: num(r.hashedBytes),
    hashMs: num(r.hashMs),
    jsHeapUsedMB: num(r.jsHeapUsedMB),
    colorSummary: pickColorSummary(r.colorSummary)
  };
}

/** @param {{device: string|null, env: any, runs: any[], createdAt?: string}} o */
export function buildCheckReport(o) {
  const env = o.env || {};
  const runs = (Array.isArray(o.runs) ? o.runs : []).slice(-RUN_LIMIT).map(pickRun);
  return {
    format: CHECK_RECORD_FORMAT,
    page: CHECK_PAGE_VERSION,
    device: oneOf(o.device, DEVICES),
    env: {
      userAgent: text(env.userAgent), platform: text(env.platform), language: text(env.language),
      secureContext: typeof env.secureContext === 'boolean' ? env.secureContext : null,
      fileSlice: typeof env.fileSlice === 'boolean' ? env.fileSlice : null,
      fileStream: typeof env.fileStream === 'boolean' ? env.fileStream : null,
      opfs: typeof env.opfs === 'boolean' ? env.opfs : null,
      memoryApi: typeof env.memoryApi === 'boolean' ? env.memoryApi : null
    },
    limits: { maxMoovBytes: num(o.env && o.env.maxMoovBytes), maxTopLevelBoxes: num(o.env && o.env.maxTopLevelBoxes), note: '実験的な初期値（ユーザー承認済みの値ではない）' },
    runs,
    createdAt: typeof o.createdAt === 'string' && ISO_RE.test(o.createdAt) ? o.createdAt : null
  };
}
