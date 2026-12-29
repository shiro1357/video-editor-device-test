// IndexedDB の薄い実装（1 つのデータベース・1 つの保存先・枠のキー 1 つ）。実ブラウザーでしか動かない。
// 接続は操作のたびに開いて閉じる（別のタブがデータベースの更新を待たされないように）。
// 書き込みは 1 回のトランザクション。oncomplete を待ってから成功とする（途中で止まれば古い枠が残る）。
// 実機（iPad Safari・Windows Chrome）で動くかは、まだ確かめていない（docs/testing/pending-device-checks.md の P-18〜P-20）。

import { DB_NAME, OBJECT_STORE_NAME } from './constants.js';
import { ProjectStoreError } from './errors.js';

/** @param {any} [idb] */
export function indexedDbSupport(idb = globalThis.indexedDB) { return !!idb && typeof idb.open === 'function'; }

/**
 * @param {{indexedDB?: any, dbName?: string}} [o]
 */
export function createIdbBackend(o = {}) {
  const idb = o.indexedDB || globalThis.indexedDB;
  const dbName = o.dbName || DB_NAME;

  /** @returns {Promise<any>} */
  function open() {
    return new Promise((resolve, reject) => {
      if (!indexedDbSupport(idb)) { reject(new ProjectStoreError('unsupported', 'このブラウザーでは IndexedDB が使えない')); return; }
      let req;
      try { req = idb.open(dbName, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(OBJECT_STORE_NAME)) db.createObjectStore(OBJECT_STORE_NAME); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('open failed'));
      req.onblocked = () => reject(new Error('blocked'));
    });
  }

  /**
   * @param {'readonly'|'readwrite'} mode
   * @param {(store: any) => any} fn  リクエストを返す関数
   */
  async function run(mode, fn) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        let result;
        const tx = db.transaction(OBJECT_STORE_NAME, mode);
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || new Error('transaction failed'));
        tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
        const req = fn(tx.objectStore(OBJECT_STORE_NAME));
        req.onsuccess = () => { result = req.result; };
      });
    } finally { try { db.close(); } catch (_) { /* 続ける */ } }
  }

  return {
    get: (/** @type {string} */ key) => run('readonly', s => s.get(key)),
    put: (/** @type {string} */ key, /** @type {any} */ value) => run('readwrite', s => s.put(value, key)).then(() => undefined),
    delete: (/** @type {string} */ key) => run('readwrite', s => s.delete(key)).then(() => undefined)
  };
}
