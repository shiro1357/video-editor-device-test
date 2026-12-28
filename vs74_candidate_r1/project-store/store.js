// 編集データの保存庫。1 つの枠（固定キー）を保存・読み込み・削除する。置き場所の実装（backend）は外から渡す
// （本物は idb-backend.js の IndexedDB、テストではメモリー上の偽物。app/media-store と同じ考え方）。
//
// backend の形:
//   get(key): Promise<any|undefined>      枠の中身（無ければ undefined）。壊れていても中身をそのまま返す（検査は store がする）
//   put(key, value): Promise<void>        1 回のトランザクションで書く。失敗・中断したら古い枠は変わらない
//   delete(key): Promise<void>            枠を消す
//
// 決まり: 読めない枠は「保存データを読めません」と返すだけで、勝手に消さない（消すのは clear() を呼んだときだけ）。
//   書き込みに失敗したら理由を返し、古い枠は変えない。時刻表・ファイル名・パス・動画の中身は保存しない（record.js が形を固定している）。

import { SLOT_KEY } from './constants.js';
import { ProjectStoreError } from './errors.js';
import { buildRecord, recordProblem } from './record.js';

export const UNREADABLE_MESSAGE = '保存データを読めません';

/**
 * @param {{backend: {get: Function, put: Function, delete: Function}, now?: () => number}} deps
 */
export function createProjectStore(deps) {
  const { backend } = deps;
  const nowMs = deps.now || (() => Date.now());

  /**
   * 今の編集データ・動画との結びつき・画面の位置を、枠に上書きして保存する。
   * @param {{project: any, mediaRef: {storeId: string, sha256: string, sizeBytes: number}, view: {frame: number, pxPerFrame: number}, colorAssignment?: {range: 'limited'|'full'}|null}} input
   * @returns {Promise<{savedAt: string}>}
   */
  async function save(input) {
    const savedAt = new Date(nowMs()).toISOString();
    const { record, problem } = buildRecord({ ...input, savedAt });
    if (problem) throw new ProjectStoreError('invalid-input', '保存しようとした中身が正しくない: ' + problem);
    try { await backend.put(SLOT_KEY, record); } catch (e) {
      const quota = !!e && (e.name === 'QuotaExceededError' || e.code === 22);
      throw new ProjectStoreError(quota ? 'quota-exceeded' : 'write-failed', quota ? '端末の容量が足りず保存できなかった（古い保存データは変わっていない）' : '書き込みに失敗した（古い保存データは変わっていない）', { cause: e });
    }
    return { savedAt };
  }

  /**
   * 枠を読み込む。結果の status:
   *   'empty'      枠が無い
   *   'ok'         読めた（record に検査済みの保存データ）
   *   'unreadable' 壊れている・形式や指紋が合わない・読み込みに失敗した（枠は消さない。reason は記録用の短い分類）
   * @returns {Promise<{status: 'empty'} | {status: 'ok', record: any} | {status: 'unreadable', reason: 'read-failed'|'invalid', message: string, problem?: string}>}
   */
  async function load() {
    let raw;
    try { raw = await backend.get(SLOT_KEY); } catch (_) { return { status: 'unreadable', reason: 'read-failed', message: UNREADABLE_MESSAGE }; }
    if (raw === undefined || raw === null) return { status: 'empty' };
    const problem = recordProblem(raw);
    if (problem) return { status: 'unreadable', reason: 'invalid', message: UNREADABLE_MESSAGE, problem };
    return { status: 'ok', record: raw };
  }

  /** 枠を消す。呼ぶのは、利用者が確認したあとだけ。 */
  async function clear() {
    try { await backend.delete(SLOT_KEY); } catch (e) { throw new ProjectStoreError('delete-failed', '保存データを消せなかった', { cause: e }); }
  }

  return { save, load, clear };
}
