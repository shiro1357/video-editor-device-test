// 端末内の保存の薄い入れ物（鍵と値）。IndexedDB 版と、Node で試験するためのメモリー版。next/presets もこれを使う。
// write の ops は 1 つのトランザクションで書く（途中で止まれば、全部が書かれる前のまま）。value が undefined なら消す。
// 実機（iPad のホーム画面のアプリ）で動くかは未確認。

/** @typedef {{store: string, key: string, value: any}} Op */
/**
 * @typedef {{
 *   get: (store: string, key: string) => Promise<any>,
 *   getAll: (store: string) => Promise<any[]>,
 *   write: (ops: Op[]) => Promise<void>
 * }} Kv
 */

/** @param {{dbName: string, stores: readonly string[], indexedDB?: any}} o @returns {Kv} */
export function createIdbKv(o) {
  /** @type {Promise<any>|null} */ let opening = null;
  const open = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const idb = o.indexedDB || globalThis.indexedDB;
        if (!idb) throw Object.assign(new Error('IndexedDB が使えない'), { name: 'IdbUnsupported' });
        const req = idb.open(o.dbName, 1);
        req.onupgradeneeded = () => { for (const n of o.stores) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n); };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { db.close(); opening = null; };
          db.onclose = () => { opening = null; };
          resolve(db);
        };
        req.onerror = () => reject(req.error || new Error('open failed'));
      });
      opening.catch(() => { opening = null; });
    }
    return opening;
  };
  /** @param {string[]} stores @param {'readonly'|'readwrite'} mode @param {(tx: any) => () => any} fn */
  const run = async (stores, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      /** @type {() => any} */ let result = () => undefined;
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
      try { result = fn(tx); } catch (e) { reject(e); try { tx.abort(); } catch (_) { /* もう中断されている */ } }
    });
  };
  return {
    get: (store, key) => run([store], 'readonly', tx => { const r = tx.objectStore(store).get(key); return () => r.result; }),
    getAll: store => run([store], 'readonly', tx => { const r = tx.objectStore(store).getAll(); return () => r.result; }),
    write: ops => run([...new Set(ops.map(x => x.store))], 'readwrite', tx => {
      for (const { store, key, value } of ops) if (value === undefined) tx.objectStore(store).delete(key); else tx.objectStore(store).put(value, key);
      return () => undefined;
    })
  };
}

/** 試験用のメモリー版。 @returns {Kv} */
export function createMemoryKv() {
  /** @type {Map<string, Map<string, any>>} */
  const data = new Map();
  const of = (/** @type {string} */ s) => data.get(s) || /** @type {Map<string, any>} */ (data.set(s, new Map()).get(s));
  return {
    get: async (store, key) => structuredClone(of(store).get(key)),
    getAll: async store => [...of(store).keys()].sort().map(k => structuredClone(of(store).get(k))),
    write: async ops => {
      const copies = ops.map(x => ({ ...x, value: structuredClone(x.value) }));
      for (const { store, key, value } of copies) if (value === undefined) of(store).delete(key); else of(store).set(key, value);
    }
  };
}
