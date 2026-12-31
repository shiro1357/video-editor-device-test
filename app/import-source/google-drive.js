// Google ドライブの素材・フォントを一覧して、File にする取り込み元。DOM に触らない（通信とログインは外から渡す）。
// 許可は drive.readonly（D-162）。読むだけで、ドライブには何も書かない・消さない。要求は GET だけ。
// 許可（アクセストークン）は、結果・例外・記録に出さない。
import { API } from '../cloud-store/constants.js';
import { accepts } from './sources.js';

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** 1 回に受け取る大きさ（実験的な初期値）。 */
export const CHUNK_BYTES = 8 * 1024 * 1024;
/** 一覧の 1 回分の数（実験的な初期値）。 */
export const PAGE_SIZE = 100;
/** 合うファイルが 1 つも無い回が続くときに、続けて読む回数（実験的な初期値）。 */
const EMPTY_PAGES = 5;
const TRIES = 3;

/** 入力欄の accept から、ドライブ側で絞れる条件を作る。フォントは、ドライブ側の種類がまちまちなので、ここでは絞らない。 @param {string} accept */
export function typeQuery(accept) {
  const parts = String(accept || '').split(',').map(s => s.trim()).filter(Boolean);
  if (parts.some(p => /^\.(ttf|otf|woff2?)$/i.test(p))) return '';
  const types = parts.filter(p => p.includes('/')), kinds = ['video', 'image', 'audio'].filter(k => types.some(p => p.startsWith(k + '/')));
  // ほかの種類（テキスト・JSON・ZIP など）も受ける欄は、ここでは絞らない
  if (!kinds.length || types.some(p => !kinds.some(k => p.startsWith(k + '/')))) return '';
  return '(' + ["mimeType='" + FOLDER_MIME + "'", ...kinds.map(k => "mimeType contains '" + k + "/'")].join(' or ') + ')';
}
const quote = (/** @type {string} */ s) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

/** 一覧の条件。folder: 'root'（マイドライブ）・'shared'（共有アイテム）・'recent'（最近使った項目）・フォルダーの id。search があれば、ドライブ全体から名前で探す。 @param {{folder: string, search: string, accept: string}} i */
export function listQuery(i) {
  const where = i.search ? 'name contains ' + quote(i.search) : i.folder === 'shared' ? 'sharedWithMe=true' : i.folder === 'recent' ? "mimeType!='" + FOLDER_MIME + "'" : quote(i.folder) + ' in parents';
  return [where, 'trashed=false', typeQuery(i.accept)].filter(Boolean).join(' and ');
}

class Stop extends Error { constructor(/** @type {string} */ status) { super(status); this.status = status; } }

/**
 * @typedef {{id: string, name: string, folder: boolean, size: number|null, type: string}} Entry
 * @param {{auth: {authorization: () => string|null, logout: () => void}, fetch: (url: string, init: any) => Promise<any>}} o
 */
export function createGoogleDriveSource(o) {
  /** @template T @param {string} url @param {Record<string, string>} headers @param {(res: any) => Promise<T>} read @param {AbortSignal} [signal] @returns {Promise<T>} */
  async function get(url, headers, read, signal) {
    for (let n = 1; ; n++) {
      const authorization = o.auth.authorization();
      if (!authorization) throw new Stop('login-required');
      let status = 0;
      try {
        const res = await o.fetch(url, { method: 'GET', headers: { Authorization: authorization, ...headers }, signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
        status = res.status;
        if (res.ok) return await read(res);
      } catch (_) { status = 0; }
      if (signal?.aborted) throw new Stop('cancelled');
      if (status === 401) { o.auth.logout(); throw new Stop('login-required'); }
      if (status === 403 || status === 404) throw new Stop(status === 403 ? 'refused' : 'not-found');
      if (n >= TRIES) throw new Stop('network');
    }
  }

  return {
    /**
     * @param {{folder: string, search?: string, accept: string, page?: string|null, signal?: AbortSignal}} i
     * @returns {Promise<{status: string, entries: Entry[], next: string|null}>} status: ok / cancelled / login-required / refused / not-found / network / error
     */
    async list(i) {
      try {
        /** @type {Entry[]} */ const entries = [];
        let next = i.page || null;
        const search = (i.search || '').trim();
        for (let n = 0; n < EMPTY_PAGES; n++) {
          const p = new URLSearchParams({ q: listQuery({ folder: i.folder, search, accept: i.accept }), fields: 'nextPageToken,files(id,name,mimeType,size)', pageSize: String(PAGE_SIZE), supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
          if (!search) p.set('orderBy', i.folder === 'recent' ? 'recency desc' : 'folder,name_natural'); // 名前で探すときは、並べ替えを指定しない
          if (next) p.set('pageToken', next);
          const data = /** @type {any} */ (await get(API + '/drive/v3/files?' + p, {}, r => r.json(), i.signal));
          if (!data || !Array.isArray(data.files)) return { status: 'error', entries: [], next: null };
          for (const f of data.files) {
            const folder = f.mimeType === FOLDER_MIME, e = { id: String(f.id), name: String(f.name || ''), folder, size: /^\d+$/.test(f.size) ? Number(f.size) : null, type: String(f.mimeType || '') };
            // 大きさの無いもの（Google ドキュメント・ショートカットなど）は、ファイルとして受け取れないので出さない
            if (folder || (e.size !== null && accepts(i.accept, e))) entries.push(e);
          }
          next = typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null;
          if (entries.length || !next) break;
        }
        return { status: 'ok', entries, next };
      } catch (e) { return { status: e instanceof Stop ? e.status : 'error', entries: [], next: null }; }
    },

    /**
     * 1 つを受け取る。大きいものは、分けて受け取る。大きさが合ったときだけ File を返す。
     * @param {Entry} entry @param {{signal?: AbortSignal, onProgress?: (done: number, total: number) => void}} [i]
     * @returns {Promise<{status: string, file?: File}>} status: ok、または上の list と同じ名前か size-mismatch
     */
    async download(entry, i = {}) {
      try {
        const url = API + '/drive/v3/files/' + encodeURIComponent(entry.id) + '?alt=media&supportsAllDrives=true';
        const size = entry.size || 0;
        /** @type {Blob[]} */ const parts = [];
        let got = 0;
        do {
          const want = Math.min(CHUNK_BYTES, size - got), ranged = size > CHUNK_BYTES;
          const r = await get(url, ranged ? { Range: 'bytes=' + got + '-' + (got + want - 1) } : /** @type {Record<string, string>} */ ({}), async res => ({ status: res.status, blob: /** @type {Blob} */ (await res.blob()) }), i.signal);
          // 範囲を無視して全部返されたら、それを使う
          const whole = got === 0 && r.status === 200;
          if (!whole && r.blob.size !== want) throw new Stop('size-mismatch');
          parts.push(r.blob); got += r.blob.size;
          i.onProgress?.(got, size);
        } while (got < size);
        if (got !== size) throw new Stop('size-mismatch');
        return { status: 'ok', file: new File(parts, entry.name, { type: entry.type }) };
      } catch (e) { return { status: e instanceof Stop ? e.status : 'error' }; }
    }
  };
}
