// 立ち絵の素材（パーツ画像の ZIP か PSD）を、端末の中に置く。送るのは、利用者が「そろえる」を使ったときの、自分のドライブへだけ（app/share/library-sync.js）。鍵は中身の SHA-256。
// 編集データには、この鍵と対応表だけを入れる。実機（iPad）では未確認。
import { createIdbKv } from '../fonts/kv.js';
import { readTachiePack } from './pack.js';

export const DB_NAME = 'tachie-packs-v1';
const META = 'meta', DATA = 'data';
const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

/** @param {{kv?: import('../fonts/kv.js').Kv, subtle?: any}} [o] */
export function createTachieStore(o = {}) {
  const kv = o.kv || createIdbKv({ dbName: DB_NAME, stores: [META, DATA] });
  return {
    /** 素材を読めることを確かめてから保存する。読めなければ投げる（TachieError）。 @param {Blob & {name?: string}} file */
    async add(file) {
      const pack = await readTachiePack(file);
      const buffer = await file.arrayBuffer();
      const sha256 = hex(await (o.subtle || globalThis.crypto.subtle).digest('SHA-256', buffer));
      const name = [...String(file.name || '').replace(/\.(zip|psd)$/i, '')].slice(0, 100).join('') || sha256.slice(0, 8);
      await kv.write([{ store: DATA, key: sha256, value: buffer }, { store: META, key: sha256, value: { sha256, name } }]);
      return { sha256, name, pack };
    },
    /** この端末にある素材（名前と指紋だけ）。 @returns {Promise<{sha256: string, name: string}[]>} */
    async list() { return kv.getAll(META); },
    /** 無ければ null。 @param {string} sha256 @returns {Promise<Blob|null>} */
    async blob(sha256) {
      const b = await kv.get(DATA, sha256);
      return b ? new Blob([b]) : null;
    },
    /** この端末にあるか（中身は読み出さない）。 @param {string} sha256 */
    async has(sha256) { return !!await kv.get(META, sha256); }
  };
}
