// Google ドライブへの要求の組み立てと、返ってきた情報の見分け。通信はしない。許可はここでは扱わない（URL に入れない）。
import { API, COPY_KEY, FOLDER_MIME, FOLDER_NAME, LAYOUT_KEY, LAYOUT_VALUE, MARK_KEY, MARK_VALUE, PAGE_SIZE, PROJECT_KEY } from './constants.js';

const FIELDS = 'id,name,size,modifiedTime,headRevisionId,md5Checksum,mimeType,trashed,appProperties';
const FILES = API + '/drive/v3/files', UPLOAD = API + '/upload/drive/v3/files';
const JSON_TYPE = { 'Content-Type': 'application/json; charset=UTF-8' };

/** @param {string} base @param {Record<string, string>} q */
const url = (base, q) => base + '?' + new URLSearchParams(q).toString();
export const idOk = (/** @type {any} */ v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(v);
/** @param {string} id */
function seg(id) { if (!idOk(id)) throw new TypeError('ID の形が違う'); return '/' + id; }
/** projectId を印に入れられるか（1 つの印は、名前と値を合わせて 124 バイトまで。検索の式に入るので引用符なども断る）。 @param {any} v */
export const projectIdOk = v => typeof v === 'string' && /^[0-9A-Za-z._:-]{1,100}$/.test(v);

const has = (/** @type {string} */ k, /** @type {string} */ v) => "appProperties has { key='" + k + "' and value='" + v + "' }";
/** @param {string} q @param {string} orderBy @param {string|null} pageToken */
const list = (q, orderBy, pageToken) => ({ method: 'GET', url: url(FILES, {
  q: q + ' and ' + has(MARK_KEY, MARK_VALUE) + ' and trashed = false', orderBy, pageSize: String(PAGE_SIZE), spaces: 'drive',
  fields: 'nextPageToken,incompleteSearch,files(' + FIELDS + ')', ...(pageToken ? { pageToken } : {})
}) });

export const findFolder = () => list("mimeType = '" + FOLDER_MIME + "'", 'createdTime', null);
/** @param {string|null} projectId @param {string|null} pageToken */
export const listFiles = (projectId, pageToken) => list("mimeType != '" + FOLDER_MIME + "'" + (projectId === null ? '' : ' and ' + has(PROJECT_KEY, projectId)), 'modifiedTime desc', pageToken);
export const createFolder = () => ({ method: 'POST', url: url(FILES, { fields: 'id' }), headers: JSON_TYPE,
  body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { [MARK_KEY]: MARK_VALUE } }) });

/** 情報と中身を 1 回で送る。 @param {{name: string, folderId: string, projectId: string, copy: boolean, text: string, boundary: string}} i */
export function createFile(i) {
  const appProperties = { [MARK_KEY]: MARK_VALUE, [PROJECT_KEY]: i.projectId, [LAYOUT_KEY]: LAYOUT_VALUE, ...(i.copy ? { [COPY_KEY]: '1' } : {}) };
  const meta = JSON.stringify({ name: i.name, mimeType: 'application/json', parents: [i.folderId], appProperties });
  if (i.text.includes(i.boundary) || meta.includes(i.boundary)) throw new TypeError('区切りの文字列が中身と重なった');
  const part = (/** @type {string} */ type, /** @type {string} */ s) => '--' + i.boundary + '\r\nContent-Type: ' + type + '\r\n\r\n' + s + '\r\n';
  return { method: 'POST', url: url(UPLOAD, { uploadType: 'multipart', fields: FIELDS }), headers: { 'Content-Type': 'multipart/related; boundary=' + i.boundary },
    body: part('application/json; charset=UTF-8', meta) + part('application/json', i.text) + '--' + i.boundary + '--\r\n' };
}
export const getInfo = (/** @type {string} */ id) => ({ method: 'GET', url: url(FILES + seg(id), { fields: FIELDS }) });
export const getContent = (/** @type {string} */ id) => ({ method: 'GET', url: url(FILES + seg(id), { alt: 'media' }) });
export const putContent = (/** @type {string} */ id, /** @type {string} */ text) =>
  ({ method: 'PATCH', url: url(UPLOAD + seg(id), { uploadType: 'media', fields: FIELDS }), headers: { 'Content-Type': 'application/json' }, body: text });
/** ごみ箱へ移す（完全な削除は使わない）。 */
export const trash = (/** @type {string} */ id) => ({ method: 'PATCH', url: url(FILES + seg(id), { fields: 'id,trashed' }), headers: JSON_TYPE, body: JSON.stringify({ trashed: true }) });

// 履歴。公式の説明（2026-12-22 に確認）: 並び順は書かれていない・全部そろわないことがある・中身を取り出せるのは keepForever の付いた版だけ。
/** @param {string} id @param {string|null} pageToken */
export const listRevisions = (id, pageToken) => ({ method: 'GET', url: url(FILES + seg(id) + '/revisions', { pageSize: '1000', fields: 'nextPageToken,revisions(id,modifiedTime,md5Checksum,size)', ...(pageToken ? { pageToken } : {}) }) });
export const keepRevision = (/** @type {string} */ id, /** @type {string} */ rev) => ({ method: 'PATCH', url: url(FILES + seg(id) + '/revisions' + seg(rev), { fields: 'id,keepForever' }), headers: JSON_TYPE, body: JSON.stringify({ keepForever: true }) });
export const getRevision = (/** @type {string} */ id, /** @type {string} */ rev) => ({ method: 'GET', url: url(FILES + seg(id) + '/revisions' + seg(rev), { alt: 'media' }) });

const marked = (/** @type {any} */ f) => !!f && idOk(f.id) && !!f.appProperties && f.appProperties[MARK_KEY] === MARK_VALUE;
/** @param {any} f */
export const isFolder = f => marked(f) && f.mimeType === FOLDER_MIME;
/** このアプリの編集のファイルか。 @param {any} f */
export const isEdit = f => marked(f) && f.mimeType !== FOLDER_MIME && projectIdOk(f.appProperties[PROJECT_KEY]);
export const layoutOk = (/** @type {any} */ f) => f.appProperties[LAYOUT_KEY] === LAYOUT_VALUE;
export const isCopy = (/** @type {any} */ f) => f.appProperties[COPY_KEY] === '1';
export const projectIdOf = (/** @type {any} */ f) => f.appProperties[PROJECT_KEY];

const RATE = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);
/** 応答 → 種類。Google の文章は使わず、決まった理由の名前だけを見る。 @param {number} status @param {any} body */
export function classify(status, body) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401) return 'login-required';
  if (status === 404) return 'not-found';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'server';
  const errors = body && body.error && Array.isArray(body.error.errors) ? body.error.errors : [];
  const reasons = errors.map((/** @type {any} */ e) => e && e.reason);
  if (status === 403 && reasons.some((/** @type {any} */ r) => RATE.has(r))) return 'rate-limit';
  if (status === 403 && reasons.includes('storageQuotaExceeded')) return 'storage-full';
  return status === 403 ? 'forbidden' : 'rejected';
}

/**
 * 履歴の中で、読んだときの版（base）と自分の書いた版（mine）の間にある版。確かめられなければ null。
 * 並び順が公式に決まっていないので、「一覧の並びで間」か「時刻で間（同じ時刻も含む）」のどちらかなら間とみなす（見落とすより、余分に残す側に倒す）。
 * @param {any[]} revisions @param {string} base @param {string} mine @returns {{id: string, md5: string|null, size: number}[]|null}
 */
export function between(revisions, base, mine) {
  const at = (/** @type {string} */ id) => revisions.findIndex(r => r && r.id === id);
  const b = at(base), m = at(mine), time = (/** @type {number} */ i) => Date.parse(revisions[i] && revisions[i].modifiedTime);
  if (b < 0 || m < 0 || revisions.some((r, i) => !r || !idOk(r.id) || Number.isNaN(time(i)))) return null;
  return revisions.filter((_, i) => i !== b && i !== m && ((i > Math.min(b, m) && i < Math.max(b, m)) || (time(i) >= time(b) && time(i) <= time(m))))
    .map(r => ({ id: r.id, md5: typeof r.md5Checksum === 'string' ? r.md5Checksum : null, size: Number(r.size) || 0 }));
}
