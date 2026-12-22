// Google ドライブへの要求の組み立て。DOM・通信は使わない。許可（トークン）はここでは扱わない（URL に入れない）。
import { API, DEVICE_KEY, FOLDER_MIME, FOLDER_NAME, LIST_SIZE, MARK_KEY, MARK_VALUE } from './constants.js';

const FILE_FIELDS = 'id,size,version,modifiedTime,headRevisionId,mimeType,trashed,appProperties';
const FILES = API + '/drive/v3/files';
const UPLOAD = API + '/upload/drive/v3/files';
const MARK_QUERY = "appProperties has { key='" + MARK_KEY + "' and value='" + MARK_VALUE + "' } and trashed = false";
const JSON_TYPE = { 'Content-Type': 'application/json; charset=UTF-8' };

/** @param {string} base @param {Record<string, string>} q */
const url = (base, q) => base + '?' + new URLSearchParams(q).toString();
/** @param {string} id */
function fileUrl(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw new TypeError('ファイルの ID の形が違う');
  return '/' + id;
}

const listRequest = (/** @type {string} */ q, /** @type {string} */ orderBy, /** @type {number} */ size) =>
  ({ method: 'GET', url: url(FILES, { q, orderBy, pageSize: String(size), spaces: 'drive', fields: 'files(' + FILE_FIELDS + '),nextPageToken' }) });

export const findFolderRequest = () => listRequest("mimeType = '" + FOLDER_MIME + "' and " + MARK_QUERY, 'createdTime', 10);
export const listFilesRequest = (size = LIST_SIZE) => listRequest("mimeType != '" + FOLDER_MIME + "' and " + MARK_QUERY, 'modifiedTime desc', size);

export const createFolderRequest = () => ({
  method: 'POST', url: url(FILES, { fields: 'id' }), headers: JSON_TYPE,
  body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { [MARK_KEY]: MARK_VALUE } })
});

/**
 * 情報（名前・印）と中身を 1 回で送る。
 * @param {{name: string, folderId: string, device: string, content: string, boundary: string}} i
 */
export function createFileRequest({ name, folderId, device, content, boundary }) {
  if (content.includes(boundary)) throw new TypeError('区切りの文字列が中身と重なった');
  const meta = { name, mimeType: 'application/json', parents: [folderId], appProperties: { [MARK_KEY]: MARK_VALUE, [DEVICE_KEY]: device } };
  const part = (/** @type {string} */ type, /** @type {string} */ text) => '--' + boundary + '\r\nContent-Type: ' + type + '\r\n\r\n' + text + '\r\n';
  return {
    method: 'POST', url: url(UPLOAD, { uploadType: 'multipart', fields: FILE_FIELDS }),
    headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
    body: part('application/json; charset=UTF-8', JSON.stringify(meta)) + part('application/json', content) + '--' + boundary + '--\r\n'
  };
}

export const metadataRequest = (/** @type {string} */ id) => ({ method: 'GET', url: url(FILES + fileUrl(id), { fields: FILE_FIELDS }) });
export const contentRequest = (/** @type {string} */ id) => ({ method: 'GET', url: url(FILES + fileUrl(id), { alt: 'media' }) });
export const overwriteRequest = (/** @type {string} */ id, /** @type {string} */ content) =>
  ({ method: 'PATCH', url: url(UPLOAD + fileUrl(id), { uploadType: 'media', fields: FILE_FIELDS }), headers: { 'Content-Type': 'application/json' }, body: content });
/** ごみ箱へ移す（完全な削除 = DELETE は使わない）。 */
export const trashRequest = (/** @type {string} */ id) =>
  ({ method: 'PATCH', url: url(FILES + fileUrl(id), { fields: 'id,trashed' }), headers: JSON_TYPE, body: JSON.stringify({ trashed: true }) });

/** この実験の印が付いた、フォルダーではないファイルか。 @param {any} f */
export const isProbeFile = f => !!f && typeof f.id === 'string' && f.mimeType !== FOLDER_MIME && !!f.appProperties && f.appProperties[MARK_KEY] === MARK_VALUE;
/** @param {any} f */
export const isProbeFolder = f => !!f && typeof f.id === 'string' && f.mimeType === FOLDER_MIME && !!f.appProperties && f.appProperties[MARK_KEY] === MARK_VALUE;
