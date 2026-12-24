// 動画の書き出しの記録のもと（VS-03）。ページを開いている間、続けて数える。純粋な部品（DOM に触らない）。
// ファイル名・SHA-256・保存庫の id・編集データは受け取らない（記録に写す項目は report.js の許可リストで決める）。
import { normalizeChoice } from '../export/settings.js';

const LIMIT = 100;

export function createExportLog() {
  const s = { /** @type {any[]} */ runs: [], total: 0, downloads: 0, deletes: 0 };
  return {
    /** 書き出し 1 回の結果。 @param {any} result startExport の結果 @param {{colorConfirmed: boolean, saved: boolean, settings?: any}} o saved: 始める前の自動保存が済んだか。settings: 選んだ設定（決まった値だけ） */
    run(result, o) {
      s.total++;
      const { output: _file, ...r } = result; // 出来たファイルは持たない
      s.runs.push({ ...r, ...o, settings: o.settings ? normalizeChoice(o.settings) : null });
      if (s.runs.length > LIMIT) s.runs.shift();
    },
    downloaded() { s.downloads++; },
    deleted() { s.deletes++; },
    get: () => s
  };
}
