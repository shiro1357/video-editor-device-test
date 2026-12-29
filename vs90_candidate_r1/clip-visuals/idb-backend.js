// 覚えておく所の IndexedDB の実装（専用の場所 clip-visuals-v1）。この部品で IndexedDB の API を使うのは、このファイルだけ。
// 置き場: items（中身）・uses（大きさと最後に使った時刻。中身を読まずに、消すものを選ぶため）・state（合計の大きさ）。
// 実機（iPad Safari）で動くかは、まだ確かめていない。
import { planEviction } from './cache.js';
import { DB_NAME } from './constants.js';

const ALL = ['items', 'uses', 'state'];

/** @param {{indexedDB?: any, dbName?: string}} [o] */
export function createIdbVisualBackend(o = {}) {
  /** @type {any} */ let db = null;
  /** @type {Promise<any>|null} */ let opening = null;
  let closed = false;
  const drop = () => { const d = db; db = null; if (d) try { d.close(); } catch (_) { /* もう閉じている */ } };

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const idb = o.indexedDB || globalThis.indexedDB;
        if (!idb) throw Object.assign(new Error('IndexedDB が使えない'), { name: 'IdbUnsupported' });
        const req = idb.open(o.dbName || DB_NAME, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          d.createObjectStore('items', { keyPath: 'key' });
          d.createObjectStore('uses', { keyPath: 'key' }).createIndex('media', 'media');
          d.createObjectStore('state');
        };
        req.onsuccess = () => { const d = req.result; if (closed) { d.close(); reject(new Error('closed')); return; } d.onversionchange = drop; d.onclose = () => { if (db === d) db = null; }; db = d; resolve(d); };
        req.onerror = () => reject(req.error || new Error('open failed'));
      }).finally(() => { opening = null; });
    }
    return opening;
  }

  /** 1 つのトランザクション。書き終わってから返す。 @param {string[]} names @param {'readonly'|'readwrite'} mode @param {(tx: any, set: (v: any) => void) => void} fn */
  async function run(names, mode, fn) {
    if (closed) throw new Error('closed');
    if (!db) await open();
    /** @type {any} */ let tx;
    try { tx = db.transaction(names, mode); } catch (_) { drop(); await open(); tx = db.transaction(names, mode); } // 接続が切れていたら、1 回だけ開き直す
    return new Promise((resolve, reject) => {
      /** @type {any} */ let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
      fn(tx, v => { result = v; });
    });
  }
  /** 消して、合計を直す。 @param {any} tx @param {readonly any[]} rows uses の行 */
  function removeRows(tx, rows) {
    for (const r of rows) { tx.objectStore('items').delete(r.key); tx.objectStore('uses').delete(r.key); }
    const st = tx.objectStore('state'), q = st.get('total');
    q.onsuccess = () => st.put(Math.max(0, (q.result || 0) - rows.reduce((/** @type {number} */ s, r) => s + r.size, 0)), 'total');
  }

  return {
    /** @param {string[]} keys */
    getMany: keys => run(['items'], 'readonly', (tx, set) => {
      /** @type {any[]} */ const out = keys.map(() => null);
      set(out);
      keys.forEach((k, i) => { const r = tx.objectStore('items').get(k); r.onsuccess = () => { out[i] = r.result; }; });
    }),
    /** @param {any} row @param {number} usedAt @param {number} limit */
    put: (row, usedAt, limit) => run(ALL, 'readwrite', tx => {
      const { size, ...item } = row, uses = tx.objectStore('uses'), state = tx.objectStore('state');
      const old = uses.get(row.key), sum = state.get('total');
      sum.onsuccess = () => {
        const total = (sum.result || 0) - (old.result ? old.result.size : 0) + size;
        tx.objectStore('items').put(item);
        uses.put({ key: row.key, media: row.media, size, usedAt });
        if (total <= limit) { state.put(total, 'total'); return; }
        const all = uses.getAll();
        all.onsuccess = () => {
          const plan = planEviction(all.result, limit, row.key);
          for (const k of plan.remove) { tx.objectStore('items').delete(k); uses.delete(k); }
          state.put(plan.total, 'total');
        };
      };
    }),
    /** @param {string[]} keys @param {number} usedAt */
    touch: (keys, usedAt) => run(['uses'], 'readwrite', tx => {
      const uses = tx.objectStore('uses');
      for (const k of keys) { const r = uses.get(k); r.onsuccess = () => { if (r.result) uses.put({ ...r.result, usedAt }); }; }
    }),
    /** @param {string[]} keys */
    remove: keys => run(ALL, 'readwrite', tx => {
      /** @type {any[]} */ const rows = [];
      keys.forEach((k, i) => { const r = tx.objectStore('uses').get(k); r.onsuccess = () => { rows.push(r.result || { key: k, size: 0 }); if (i === keys.length - 1) removeRows(tx, rows); }; });
    }),
    /** @param {string} mediaId */
    removeMedia: mediaId => run(ALL, 'readwrite', tx => { const r = tx.objectStore('uses').index('media').getAll(mediaId); r.onsuccess = () => removeRows(tx, r.result); }),
    close() { closed = true; drop(); }
  };
}
