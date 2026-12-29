// 確認ページの記録（JSON、形式名 vs03-export-check/1）。純粋な関数。決めた項目だけを写す（ファイル名・SHA-256・編集データは入れない）。
import { exportRunReport } from '../editor/report.js';
import { trialReport } from './settings-trial.js';

export const CHECK_FORMAT = 'vs03-export-check/1';

/**
 * @param {{pageVersion: string, exportVersion: string, userAgent: string, createdAt: string, color: any, sync: any, edit: any, settings?: {rows: any[], total: number}|null}} i
 *   color・sync: {run: 書き出しの結果, measured: measure.js の結果|null, error: 測れなかった理由の code|null}。edit: {run, code, unknownColor}。まだなら null。settings: D の結果（settings-trial.js）
 */
export function buildCheckReport(i) {
  const part = (/** @type {any} */ p) => (p ? { export: exportRunReport(p.run), measured: p.measured || null, error: p.error || null } : null);
  return {
    format: CHECK_FORMAT, page: { name: 'export-check', version: i.pageVersion, exportVersion: i.exportVersion },
    browser: { userAgent: i.userAgent.slice(0, 512) }, createdAt: i.createdAt,
    color: part(i.color), sync: part(i.sync),
    edit: i.edit ? { code: i.edit.code || null, export: i.edit.run ? exportRunReport(i.edit.run) : null, unknownColor: i.edit.unknownColor === true } : null,
    settings: i.settings ? trialReport(i.settings.rows, i.settings.total) : null,
    note: '数字だけの記録で、合否は決めていない。材料の色・音はページの中で作った合成のもの。動画のファイル名・SHA-256・編集データは入れていない。'
  };
}
