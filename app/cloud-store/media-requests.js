// 素材（動画・BGM・写真・書き出した動画）のための、Google ドライブへの要求の組み立てと見分け。通信はしない（VS-28）。
// 完全に消す・中身を上書きする要求は、ここに作らない。ごみ箱へ移すのは、利用者が確かめて押したときだけ（D-165）。
import { API, MARK_KEY, MEDIA_KIND_KEY, MEDIA_KINDS, MEDIA_MARK_VALUE, MEDIA_SHA_KEY, MEDIA_SIZE_KEY, PAGE_SIZE } from './constants.js';
import { idOk } from './drive-requests.js';

const FIELDS = 'id,name,size,mimeType,trashed,modifiedTime,sha256Checksum,appProperties';
const FILES = API + '/drive/v3/files', UPLOAD = API + '/upload/drive/v3/files';
const url = (/** @type {string} */ base, /** @type {Record<string, string>} */ q) => base + '?' + new URLSearchParams(q).toString();
const has = (/** @type {string} */ k, /** @type {string} */ v) => "appProperties has { key='" + k + "' and value='" + v + "' }";
function seg(/** @type {string} */ id) { if (!idOk(id)) throw new TypeError('ID の形が違う'); return '/' + id; }

export const shaOk = (/** @type {any} */ v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
export const sizeOk = (/** @type {any} */ v) => Number.isSafeInteger(v) && v > 0;

/** @param {string|null} sha @param {string|null} pageToken */
export const listMedia = (sha, pageToken) => ({ method: 'GET', url: url(FILES, {
  q: has(MARK_KEY, MEDIA_MARK_VALUE) + (sha === null ? '' : ' and ' + has(MEDIA_SHA_KEY, sha)) + ' and trashed = false', pageSize: String(PAGE_SIZE), spaces: 'drive',
  fields: 'nextPageToken,incompleteSearch,files(' + FIELDS + ')', ...(pageToken ? { pageToken } : {})
}) });
export const getMedia = (/** @type {string} */ id) => ({ method: 'GET', url: url(FILES + seg(id), { fields: FIELDS }) });
export const getBytes = (/** @type {string} */ id, /** @type {number} */ start, /** @type {number} */ end) =>
  ({ method: 'GET', url: url(FILES + seg(id), { alt: 'media' }), headers: { Range: 'bytes=' + start + '-' + (end - 1) } });
/** ごみ箱へ移す（ドライブ側で元に戻せる。完全な削除は使わない）。 */
export const trashMedia = (/** @type {string} */ id) => ({ method: 'PATCH', url: url(FILES + seg(id), { fields: 'id,trashed' }),
  headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify({ trashed: true }) });
export const about = () => ({ method: 'GET', url: url(API + '/drive/v3/about', { fields: 'storageQuota(limit,usage)' }) });

/** 再開できる送り方の始まり。返事の Location が、再開用の URL。 @param {{name: string, mimeType: string, folderId: string, sha: string, size: number, kind: string}} i */
export function startUpload(i) {
  const appProperties = { [MARK_KEY]: MEDIA_MARK_VALUE, [MEDIA_SHA_KEY]: i.sha, [MEDIA_SIZE_KEY]: String(i.size), [MEDIA_KIND_KEY]: i.kind };
  return { method: 'POST', url: url(UPLOAD, { uploadType: 'resumable', fields: FIELDS }),
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': i.mimeType, 'X-Upload-Content-Length': String(i.size) },
    body: JSON.stringify({ name: i.name, mimeType: i.mimeType, parents: [i.folderId], appProperties }) };
}
/** 再開用の URL として使ってよい形か。ほかの宛先へ、許可や素材を送らないため。 @param {any} v */
export const sessionUrlOk = v => {
  if (typeof v !== 'string' || v.length > 4000) return false;
  try { const u = new URL(v); return u.origin === API && u.pathname === '/upload/drive/v3/files' && u.username === '' && u.password === '' && !!u.searchParams.get('upload_id'); } catch (_) { return false; }
};
/** どこまで届いたかを聞く（中身は送らない）。 */
export const queryUpload = (/** @type {string} */ session, /** @type {number} */ size) => ({ method: 'PUT', url: session, headers: { 'Content-Range': 'bytes */' + size } });
export const putChunk = (/** @type {string} */ session, /** @type {Uint8Array} */ bytes, /** @type {number} */ start, /** @type {number} */ size) =>
  ({ method: 'PUT', url: session, headers: { 'Content-Range': 'bytes ' + start + '-' + (start + bytes.length - 1) + '/' + size }, body: bytes });
/** 「bytes=0-N」→ N+1（届いた数）。読めなければ null。 @param {any} v */
export const receivedOf = v => { const m = typeof v === 'string' && /^bytes=0-(\d{1,16})$/.exec(v.trim()); return m ? Number(m[1]) + 1 : null; };

/** このアプリの素材のファイルか（ごみ箱の中は除く）。印の大きさと、実際の大きさが同じものだけ。 @param {any} f */
export function mediaOf(f) {
  const p = f && f.appProperties;
  if (!f || !idOk(f.id) || f.trashed === true || !p || p[MARK_KEY] !== MEDIA_MARK_VALUE || !shaOk(p[MEDIA_SHA_KEY]) || !/^\d+$/.test(p[MEDIA_SIZE_KEY]) || f.size !== p[MEDIA_SIZE_KEY]) return null;
  const size = Number(p[MEDIA_SIZE_KEY]), sum = typeof f.sha256Checksum === 'string' ? f.sha256Checksum.toLowerCase() : null;
  if (!sizeOk(size)) return null;
  return { id: f.id, name: String(f.name || ''), kind: MEDIA_KINDS.includes(p[MEDIA_KIND_KEY]) ? p[MEDIA_KIND_KEY] : null, size, sha256: 'sha256:' + p[MEDIA_SHA_KEY],
    modifiedAt: typeof f.modifiedTime === 'string' ? f.modifiedTime : null,
    /** ドライブが計算した指紋と、印が合うか。null はドライブが指紋を返さない。 */
    checked: sum === null ? null : sum === p[MEDIA_SHA_KEY] };
}
