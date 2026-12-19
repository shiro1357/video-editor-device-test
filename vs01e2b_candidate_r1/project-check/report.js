// 確認ページの記録（JSON）を組み立てる。形式名 vs01e2b-project-check/1。
// 入れるもの: 端末選択・保存と読み込みの回数と結果コード・保存した frame と pxPerFrame・読み込み後に実際に戻った frame と pxPerFrame・
//   時刻表づくりの時間・コマ数・読んだ量（e-2a の診断）・保存庫の動画の大きさ・エラーコード・部品の版。
// 入れないもの: ファイル名・パス・URL・SHA-256 の全文・編集データの全文・時刻表の全文・保存庫の動画の id。
// 部品の許可リスト方式: 入力の項目を 1 つずつ取り出して入れる（知らない項目は入らない）。

import { buildReport } from '../preview/index.js';
import { PROJECT_STORE_VERSION, STORE_FORMAT } from '../project-store/index.js';
import { TIMELINE_API_VERSION, TIMELINE_HTML_SHA256 } from '../timeline-link/index.js';
import { PROJECT_CHECK_VERSION } from './version.js';

export const PROJECT_CHECK_RECORD_FORMAT = 'vs01e2b-project-check/1';

const num = (/** @type {any} */ v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (/** @type {any} */ v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : null);
const view = (/** @type {any} */ v) => (v && typeof v === 'object' ? { frame: num(v.frame), pxPerFrame: num(v.pxPerFrame) } : null);

/** 保存・読み込みの 1 回分（結果コードと、その回の位置だけ）。 */
function attempt(/** @type {any} */ a) {
  return { code: str(a && a.code), at: str(a && a.at, 40), view: view(a && a.view), videoSeek: str(a && a.videoSeek), projectEqual: typeof (a && a.projectEqual) === 'boolean' ? a.projectEqual : null };
}

/**
 * @param {{
 *   device: string|null, browser: Record<string, unknown>, media: Record<string, unknown>|null, log: any,
 *   saves: any[], loads: any[], opens: any[], mediaSizeBytes: number|null, openedFrom: 'store'|'file'|null,
 *   timelineApiVersion?: string|null, resources?: Record<string, number>, createdAt?: string
 * }} input
 */
export function buildProjectCheckReport(input) {
  const base = buildReport({ device: input.device, browser: /** @type {any} */ (input.browser), media: input.media, log: input.log, resources: input.resources, createdAt: input.createdAt });
  const saves = (input.saves || []).map(attempt), loads = (input.loads || []).map(attempt);
  const lastSave = [...saves].reverse().find(s => s.code === 'SAVED') || null;
  const lastLoad = [...loads].reverse().find(l => l.code === 'RESTORED') || null;
  return {
    ...base,
    format: PROJECT_CHECK_RECORD_FORMAT,
    versions: {
      ...base.versions,
      projectCheck: PROJECT_CHECK_VERSION,
      projectStore: PROJECT_STORE_VERSION,
      projectStoreFormat: STORE_FORMAT,
      timelineApi: input.timelineApiVersion ?? null,
      timelineApiExpected: TIMELINE_API_VERSION,
      timelineHtmlSha256Prefix: TIMELINE_HTML_SHA256.slice(0, 16)
    },
    openedFrom: input.openedFrom === 'store' || input.openedFrom === 'file' ? input.openedFrom : null,
    mediaSizeBytes: num(input.mediaSizeBytes),
    saves: { count: saves.length, results: saves, lastSaved: lastSave ? lastSave.view : null },
    loads: { count: loads.length, results: loads, lastRestored: lastLoad ? lastLoad.view : null },
    // 保存した位置と、読み込み後に実際に戻った位置（最後の「戻した」の 1 回）。違えば、戻せていない
    savedAndRestored: lastLoad ? { restoredFrame: lastLoad.view && lastLoad.view.frame, restoredPxPerFrame: lastLoad.view && lastLoad.view.pxPerFrame } : null,
    indexBuilds: (input.opens || []).map(o => ({
      ms: num(o && o.ms), frameCount: num(o && o.frameCount), readBytes: num(o && o.readBytes), readCalls: num(o && o.readCalls),
      usedGivenFingerprint: typeof (o && o.usedGivenFingerprint) === 'boolean' ? o.usedGivenFingerprint : null,
      streamedForSha256: typeof (o && o.streamedForSha256) === 'boolean' ? o.streamedForSha256 : null
    })),
    errorCodes: [...new Set([...saves, ...loads].map(x => x.code).filter(c => c && c !== 'SAVED' && c !== 'RESTORED' && c !== 'EMPTY'))],
    privacyNote: 'この記録には、ファイル名・パス・SHA-256 の全文・編集データの全文・時刻表の全文・保存庫の動画の id を入れていません。'
  };
}
