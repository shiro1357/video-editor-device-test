// 「サイトからドライブのデータを消した」の記録。消したものを、ほかの端末が勝手に送り直さないための小さな印のファイル。
// 鍵: 'edit:<projectId>'（編集データ）・'sha:<64 桁>'（素材・自分の設定・フォントの中身）。DOM に触らない。
import { API, MARK_KEY, MAX_PAGES, PAGE_SIZE, REQUEST_TIMEOUT_MS } from './constants.js';

export const REMOVED_VALUE = 'removed';
export const REMOVED_KEY = 'removedKey';
const FILES = API + '/drive/v3/files';
const keyOk = (/** @type {any} */ k) => typeof k === 'string' && /^(edit:[0-9A-Za-z._:-]{1,100}|sha:[0-9a-f]{64})$/.test(k);

/** @param {{fetch: (url: string, init: any) => Promise<any>, auth: {authorization: () => string|null}, setTimeout: (f: () => void, ms: number) => any, clearTimeout: (t: any) => void}} o */
export function createRemovedStore(o) {
  /** 失敗は例外にする。 @param {string} method @param {string} url @param {any} [body] */
  async function call(method, url, body) {
    const authorization = o.auth.authorization();
    if (!authorization) throw new Error('login-required');
    const ac = new AbortController(), timer = o.setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await o.fetch(url, { method, headers: { Authorization: authorization, ...(body ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error('http ' + res.status);
      return JSON.parse(new TextDecoder().decode(await res.arrayBuffer()));
    } finally { o.clearTimeout(timer); }
  }

  /** 記録の一覧: 鍵 → 印のファイルの id。読めなければ例外。 @returns {Promise<Map<string, string[]>>} */
  async function list() {
    /** @type {Map<string, string[]>} */ const out = new Map();
    let token = '';
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = "appProperties has { key='" + MARK_KEY + "' and value='" + REMOVED_VALUE + "' } and mimeType != 'application/vnd.google-apps.folder' and trashed = false";
      const data = await call('GET', FILES + '?' + new URLSearchParams({ q, pageSize: String(PAGE_SIZE), spaces: 'drive', fields: 'nextPageToken,files(id,trashed,appProperties)', ...(token ? { pageToken: token } : {}) }));
      for (const f of data.files || []) {
        const p = f.appProperties;
        if (f.trashed === true || !p || p[MARK_KEY] !== REMOVED_VALUE || !keyOk(p[REMOVED_KEY])) continue;
        out.set(p[REMOVED_KEY], [...(out.get(p[REMOVED_KEY]) || []), f.id]);
      }
      token = data.nextPageToken || '';
      if (!token) return out;
    }
    throw new Error('too many');
  }

  return {
    list,
    /** 記録を足す（あれば何もしない）。 @param {string} key */
    async add(key) {
      if (!keyOk(key)) throw new Error('key');
      if ((await list()).has(key)) return;
      await call('POST', FILES + '?fields=id', { name: '削除の記録', mimeType: 'application/json', appProperties: { [MARK_KEY]: REMOVED_VALUE, [REMOVED_KEY]: key } });
    },
    /** 記録を外す（利用者が、もう一度送ると決めたとき）。 @param {string} key */
    async clear(key) {
      for (const id of (await list()).get(key) || []) await call('PATCH', FILES + '/' + encodeURIComponent(id) + '?fields=id,trashed', { trashed: true });
    }
  };
}
