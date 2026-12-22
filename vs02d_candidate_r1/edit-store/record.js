// 保存する形の組み立てと検査。DOM を使わない。決まった項目以外があれば断る。
// 編集データ: { format, savedAt, project }（ファイルと端末内で同じ）。画面の位置: { format, projectId, frame, pxPerFrame }（ファイルには入れない）。
// 枠の中身: { saveToken, doc }。saveToken は「誰が最後に書いたか」を見分ける端末内の管理用で、ファイルには入れない。
import { validateProject } from '../project/index.js';
import { EDIT_FORMAT, PX_MAX, PX_MIN, VIEW_FORMAT } from './constants.js';

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const sameKeys = (/** @type {any} */ o, /** @type {string[]} */ k) => Object.keys(o).sort().join() === [...k].sort().join();
const TOKEN_RE = /^[0-9A-Za-z-]{8,128}$/;

/**
 * 編集データの問題点の code（無ければ null）。
 * @param {any} d @returns {'FILE_FORMAT'|'FILE_FIELDS'|'PROJECT_INVALID'|null}
 */
export function docProblem(d) {
  if (!isObj(d) || d.format !== EDIT_FORMAT) return 'FILE_FORMAT';
  if (!sameKeys(d, ['format', 'savedAt', 'project'])) return 'FILE_FIELDS';
  if (typeof d.savedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(d.savedAt) || Number.isNaN(Date.parse(d.savedAt))) return 'FILE_FIELDS';
  try { return validateProject(d.project).valid === true ? null : 'PROJECT_INVALID'; } catch (_) { return 'PROJECT_INVALID'; }
}

/** 編集データを組み立てる（plain な JSON の写し）。検査に通らなければ null。 @param {any} project @param {number} nowMs */
export function buildDoc(project, nowMs) {
  let doc;
  try { doc = JSON.parse(JSON.stringify({ format: EDIT_FORMAT, savedAt: new Date(nowMs).toISOString(), project })); } catch (_) { return null; }
  return docProblem(doc) === null ? doc : null;
}

/** 枠の中身が読めるか。 @param {any} raw */
export const slotOk = raw => isObj(raw) && sameKeys(raw, ['saveToken', 'doc']) && TOKEN_RE.test(raw.saveToken) && docProblem(raw.doc) === null;

/** saveToken が取り出せない（壊れた）枠の目印。本物の saveToken の形（TOKEN_RE）には一致しない。 */
export const BROKEN_TOKEN = '!broken';
/** 枠の中身 → 比べる値。枠が無ければ null。壊れていても、saveToken が読めればそれを使う。 @param {any} raw @returns {string|null} */
export function tokenOf(raw) {
  if (raw === undefined || raw === null) return null;
  return isObj(raw) && typeof raw.saveToken === 'string' && TOKEN_RE.test(raw.saveToken) ? raw.saveToken : BROKEN_TOKEN;
}

/** 画面の位置を組み立てる。正しくなければ null。 @param {{projectId: string, frame: number, pxPerFrame: number}} v */
export function buildView(v) {
  const r = { format: VIEW_FORMAT, projectId: v.projectId, frame: v.frame, pxPerFrame: v.pxPerFrame };
  return viewOk(r, v.projectId) ? r : null;
}
/** 画面の位置が、この編集のもので、正しいか。 @param {any} v @param {string} projectId */
export const viewOk = (v, projectId) => isObj(v) && sameKeys(v, ['format', 'projectId', 'frame', 'pxPerFrame']) && v.format === VIEW_FORMAT
  && typeof projectId === 'string' && projectId !== '' && v.projectId === projectId && Number.isSafeInteger(v.frame) && v.frame >= 0
  && typeof v.pxPerFrame === 'number' && v.pxPerFrame >= PX_MIN && v.pxPerFrame <= PX_MAX;
