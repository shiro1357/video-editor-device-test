// 編集データのファイル（JSON）。書き出しの文字列・名前と、読み込みの検査。動画・拡大率・saveToken は入れない。
// 書き出しは edit-project/2 = { format, savedAt, project, position: { timelineUs } }（D-057。再生ヘッドの位置だけを足した）。
// 読み込みは /1（位置なし → 呼ぶ側が先頭から開く）と /2 の両方。端末内の枠は /1 のまま（record.js）。
import { EDIT_FILE_FORMAT, MAX_FILE_BYTES } from './constants.js';
import { buildDoc, docProblem, positionOk } from './record.js';

/** @param {any} project @param {number} nowMs @param {number} [timelineUs] 再生ヘッドの位置（コマの始まりの時刻） @returns {string|null} 検査に通らなければ null */
export function editFileText(project, nowMs, timelineUs = 0) {
  const doc = buildDoc(project, nowMs), position = { timelineUs };
  return doc && positionOk(position) ? JSON.stringify({ ...doc, format: EDIT_FILE_FORMAT, position }, null, 1) : null;
}

/** edit-YYYYMMDD-HHMM.json（この端末の時刻）。 @param {Date} d */
export function editFileName(d) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return 'edit-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.json';
}

/**
 * ファイルを読んで確かめる: 大きさ（大きすぎれば読まない）→ JSON → 形式 → 編集データの検査 → 位置の形。
 * @param {{size: number, text: () => Promise<string>}} file
 * @returns {Promise<{ok: true, doc: any, timelineUs: number|null} | {ok: false, code: string}>} timelineUs: /1 なら null
 */
export async function readEditFile(file) {
  if (file.size > MAX_FILE_BYTES) return { ok: false, code: 'FILE_TOO_LARGE' };
  let text, doc;
  try { text = await file.text(); } catch (_) { return { ok: false, code: 'FILE_READ_FAILED' }; }
  try { doc = JSON.parse(text); } catch (_) { return { ok: false, code: 'FILE_NOT_JSON' }; }
  const v2 = !!doc && doc.format === EDIT_FILE_FORMAT;
  const code = v2 ? docProblem(doc, EDIT_FILE_FORMAT, ['position']) || (positionOk(doc.position) ? null : 'FILE_FIELDS') : docProblem(doc);
  return code === null ? { ok: true, doc, timelineUs: v2 ? doc.position.timelineUs : null } : { ok: false, code };
}
