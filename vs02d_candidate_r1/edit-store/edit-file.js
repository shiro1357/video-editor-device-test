// 編集データのファイル（JSON）。書き出しの文字列・名前と、読み込みの検査。動画・画面の位置・saveToken は入れない。
import { MAX_FILE_BYTES } from './constants.js';
import { buildDoc, docProblem } from './record.js';

/** @param {any} project @param {number} nowMs @returns {string|null} 検査に通らなければ null */
export function editFileText(project, nowMs) {
  const doc = buildDoc(project, nowMs);
  return doc && JSON.stringify(doc, null, 1);
}

/** edit-YYYYMMDD-HHMM.json（この端末の時刻）。 @param {Date} d */
export function editFileName(d) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return 'edit-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.json';
}

/**
 * ファイルを読んで確かめる: 大きさ（大きすぎれば読まない）→ JSON → 形式 → 編集データの検査。
 * @param {{size: number, text: () => Promise<string>}} file
 * @returns {Promise<{ok: true, doc: any} | {ok: false, code: string}>}
 */
export async function readEditFile(file) {
  if (file.size > MAX_FILE_BYTES) return { ok: false, code: 'FILE_TOO_LARGE' };
  let text, doc;
  try { text = await file.text(); } catch (_) { return { ok: false, code: 'FILE_READ_FAILED' }; }
  try { doc = JSON.parse(text); } catch (_) { return { ok: false, code: 'FILE_NOT_JSON' }; }
  const code = docProblem(doc);
  return code === null ? { ok: true, doc } : { ok: false, code };
}
