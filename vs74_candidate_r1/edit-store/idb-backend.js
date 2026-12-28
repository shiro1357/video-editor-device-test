// IndexedDB の薄い実装。IndexedDB の API を使うのは、このファイルだけ。実ブラウザーでしか動かない。
// - 読んで比べて書くまでを 1 つの readwrite トランザクションで行い、oncomplete を待ってから成功とする（途中で止まれば古い枠が残る）。
// - 接続は開いたまま使い回す（ページが隠れたとき、開き直しを待たずにすぐ書き始めるため）。別のタブが作り直すとき（versionchange）は閉じる。
// 実機（iPad Safari）で動くかは、まだ確かめていない（docs/testing/pending-device-checks.md の P-29）。
import { DB_NAME, SLOTS_STORE, VIEWS_STORE } from './constants.js';

/** @param {{indexedDB?: any, IDBKeyRange?: any, dbName?: string}} [o] */
export function createIdbBackend(o = {}) {
  const idb = () => o.indexedDB || globalThis.indexedDB;
  /** @type {any} */ let db = null;
  /** @type {Promise<any>|null} */ let opening = null;
  const drop = () => { const d = db; db = null; if (d) try { d.close(); } catch (_) { /* もう閉じている */ } };

  /** @returns {Promise<any>} */
  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        if (!idb() || typeof idb().open !== 'function') throw Object.assign(new Error('IndexedDB が使えない'), { name: 'IdbUnsupported' });
        const req = idb().open(o.dbName || DB_NAME, 1);
        req.onupgradeneeded = () => { for (const n of [SLOTS_STORE, VIEWS_STORE]) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n); };
        req.onsuccess = () => { const d = req.result; d.onversionchange = drop; d.onclose = () => { if (db === d) db = null; }; db = d; resolve(d); };
        req.onerror = () => reject(req.error || new Error('open failed'));
      }).finally(() => { opening = null; });
    }
    return opening;
  }

  /**
   * @param {string} name @param {'readonly'|'readwrite'} mode @param {string[]} keys
   * @param {(values: Record<string, any>, store: any) => any} fn 全部読めたら、同じトランザクションの中で 1 回だけ呼ぶ
   */
  async function run(name, mode, keys, fn) {
    const start = () => db.transaction(name, mode, { durability: 'strict' });
    if (!db) await open();
    /** @type {any} */ let tx;
    // 接続が切れていたら、1 回だけ開き直す（まだ何も書いていないので安全）
    try { tx = start(); } catch (_) { drop(); await open(); tx = start(); }
    return new Promise((resolve, reject) => {
      /** @type {Record<string, any>} */ const values = {};
      /** @type {any} */ let result, thrown = null, left = keys.length;
      const store = tx.objectStore(name);
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => { drop(); reject(thrown || tx.error || new Error('transaction aborted')); };
      const go = () => { try { result = fn(values, store); if (typeof tx.commit === 'function') tx.commit(); } catch (e) { thrown = e; try { tx.abort(); } catch (_) { /* もう中断されている */ } } };
      for (const k of keys) { const r = store.get(k); r.onsuccess = () => { values[k] = r.result; if (--left === 0) go(); }; }
    });
  }

  /**
   * 1 つの readonly トランザクションで、鍵の値と、前方一致する鍵（値も・鍵だけも）を読む。
   * @param {{keys?: string[], values?: string[], names?: string[]}} q
   * @returns {Promise<{get: Record<string, any>, values: Record<string, any>, names: string[]}>}
   */
  async function scan(q) {
    const start = () => db.transaction(SLOTS_STORE, 'readonly');
    if (!db) await open();
    /** @type {any} */ let tx;
    try { tx = start(); } catch (_) { drop(); await open(); tx = start(); }
    const Range = o.IDBKeyRange || globalThis.IDBKeyRange;
    return new Promise((resolve, reject) => {
      /** @type {{get: Record<string, any>, values: Record<string, any>, names: string[]}} */
      const out = { get: {}, values: {}, names: [] };
      const store = tx.objectStore(SLOTS_STORE);
      const range = (/** @type {string} */ p) => Range.bound(p, p + '\uffff');
      tx.oncomplete = () => resolve(out);
      tx.onabort = () => { drop(); reject(tx.error || new Error('transaction aborted')); };
      for (const k of q.keys || []) { const r = store.get(k); r.onsuccess = () => { out.get[k] = r.result; }; }
      for (const p of q.values || []) {
        const k = store.getAllKeys(range(p)), v = store.getAll(range(p));
        v.onsuccess = () => { k.result.forEach((/** @type {string} */ key, /** @type {number} */ i) => { out.values[key] = v.result[i]; }); };
      }
      for (const p of q.names || []) { const r = store.getAllKeys(range(p)); r.onsuccess = () => { out.names.push(...r.result); }; }
    });
  }

  return {
    scan,
    /** @param {string[]} keys */
    readSlots: keys => run(SLOTS_STORE, 'readonly', keys, v => v),
    /** 枠を読み、decide の返した puts を同じトランザクションで書く（undefined は消す）。書き終わってから result を返す。
     * @param {string[]} keys @param {(values: Record<string, any>) => {puts?: Record<string, any>, result: any}} decide */
    updateSlots: (keys, decide) => run(SLOTS_STORE, 'readwrite', keys, (v, store) => {
      const r = decide(v);
      for (const [k, x] of Object.entries(r.puts || {})) if (x === undefined) store.delete(k); else store.put(x, k);
      return r.result;
    }),
    /** @param {string} key */
    getView: key => run(VIEWS_STORE, 'readonly', [key], v => v[key]),
    /** @param {string} key @param {any} value */
    putView: (key, value) => run(VIEWS_STORE, 'readwrite', [key], (_, store) => { store.put(value, key); })
  };
}
