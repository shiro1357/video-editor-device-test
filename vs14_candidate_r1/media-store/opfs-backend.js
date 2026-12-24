// OPFS（ブラウザーが各サイトに用意する、ディスク上の私的なファイル置き場）の薄い実装。navigator.storage.getDirectory() を使う。
// ここは実ブラウザーでしか動かない。自動テストでは、同じ形のメモリー上の偽物（tests/step-c/media-store/fake-backend.mjs）を使う。
// 実機（iPad Safari）で動くかは、まだ確かめていない（docs/testing/pending-device-checks.md の P-09〜P-11）。
// 書き込みは FileSystemFileHandle.createWritable()（Safari 26 以降）を使う。close するまでデータは確定しない（途中で止まった場合、
// 元のファイル＝作ったばかりの空のファイルが残るだけで、印が無いので「未完成」になる）。

import { MediaStoreError } from './errors.js';

export const OPFS_DIR_NAME = 'media-store-v1';
export const OPFS_LOCK_NAME = 'media-store-v1-write';
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** このブラウザーで OPFS の書き込みが使えそうか（実際に使えるかは、書いてみるまで分からない）。 */
export function opfsSupport(/** @type {any} */ nav = globalThis.navigator) {
  const storage = nav && nav.storage;
  return {
    getDirectory: !!(storage && typeof storage.getDirectory === 'function'),
    createWritable: typeof globalThis.FileSystemFileHandle !== 'undefined' && typeof globalThis.FileSystemFileHandle.prototype.createWritable === 'function',
    locks: !!(nav && nav.locks && typeof nav.locks.request === 'function')
  };
}

/**
 * @param {{navigator?: any, dirName?: string}} [o]
 */
export function createOpfsBackend(o = {}) {
  const nav = o.navigator || globalThis.navigator;
  const dirName = o.dirName || OPFS_DIR_NAME;
  /** @type {Promise<any>|null} */ let dirPromise = null;
  const dir = () => {
    if (!dirPromise) {
      dirPromise = (async () => {
        if (!nav || !nav.storage || typeof nav.storage.getDirectory !== 'function') throw new MediaStoreError('unsupported', 'このブラウザーでは OPFS（navigator.storage.getDirectory）が使えない');
        const root = await nav.storage.getDirectory();
        return root.getDirectoryHandle(dirName, { create: true });
      })();
      dirPromise.catch(() => { dirPromise = null; });
    }
    return dirPromise;
  };
  const dataName = (/** @type {string} */ id) => id + '.bin';
  const metaName = (/** @type {string} */ id) => id + '.json';
  const isNotFound = (/** @type {any} */ e) => !!e && (e.name === 'NotFoundError' || e.code === 8);

  return {
    /** @param {string} id */
    async createSink(id) {
      const d = await dir();
      const fh = await d.getFileHandle(dataName(id), { create: true });
      if (typeof fh.createWritable !== 'function') throw new MediaStoreError('unsupported', 'このブラウザーでは createWritable が使えない');
      const w = await fh.createWritable();
      return {
        write: (/** @type {Uint8Array} */ bytes) => w.write(bytes),
        close: () => w.close(),
        abort: () => (typeof w.abort === 'function' ? w.abort() : Promise.resolve())
      };
    },
    /** @param {string} id @param {any} obj */
    async writeMeta(id, obj) {
      const d = await dir();
      const fh = await d.getFileHandle(metaName(id), { create: true });
      const w = await fh.createWritable();
      try { await w.write(JSON.stringify(obj)); await w.close(); } catch (e) { try { await w.abort(); } catch (_) { /* この印とデータは、呼び出し側（store.js）が消す */ } throw e; }
    },
    /** 無ければ null。読めなかった・中身が壊れているときは、「無い」と区別できる例外にする（完成した動画を、片付けが消さないため）。 @param {string} id */
    async readMeta(id) {
      const d = await dir();
      /** @type {string} */ let text;
      try { text = await (await (await d.getFileHandle(metaName(id))).getFile()).text(); } catch (e) {
        if (isNotFound(e)) return null;
        throw new MediaStoreError('marker-unreadable', '印を読めなかった', { cause: e });
      }
      try { return JSON.parse(text); } catch (e) { throw new MediaStoreError('marker-broken', '印の中身が壊れている', { cause: e }); }
    },
    /** @param {string} id */
    async getFile(id) {
      const d = await dir();
      try { return await (await d.getFileHandle(dataName(id))).getFile(); } catch (e) {
        if (isNotFound(e)) throw new MediaStoreError('not-found', '動画のデータが無い', { cause: e });
        throw e;
      }
    },
    /** @param {string} id */
    async dataSize(id) {
      const d = await dir();
      try { return (await (await d.getFileHandle(dataName(id))).getFile()).size; } catch (e) { if (isNotFound(e)) return null; throw e; }
    },
    async list() {
      const d = await dir();
      /** @type {Map<string, {id: string, data: boolean, meta: boolean}>} */ const m = new Map();
      for await (const [name] of d.entries()) {
        const mm = /^(.+)\.(bin|json)$/.exec(name);
        if (!mm || !ID_RE.test(mm[1])) continue; // 知らない名前（Chrome の一時ファイルなど）は触らない
        const row = m.get(mm[1]) || { id: mm[1], data: false, meta: false };
        if (mm[2] === 'bin') row.data = true; else row.meta = true;
        m.set(mm[1], row);
      }
      return [...m.values()];
    },
    /** 印を先に、データを後で消す。無くてもエラーにしない。 @param {string} id */
    async remove(id) {
      const d = await dir();
      for (const name of [metaName(id), dataName(id)]) {
        try { await d.removeEntry(name); } catch (e) { if (!isNotFound(e)) throw e; }
      }
    },
    /**
     * 書く操作の排他（Web Locks。ほかのタブとも）。使えないブラウザーでは排他なしで実行する。
     * signal: 順番を待っている間だけ効く中止の合図（待つのをやめて MediaStoreError('aborted')。先に使っている側には影響しない）。
     * 順番が来たあとの中止は fn の側で見る。ifAvailable のときは待たないので使わない（Web Locks も両方は受け付けない）。
     * @param {() => Promise<any>} fn @param {{ifAvailable?: boolean, signal?: AbortSignal}} [opts]
     * @returns {Promise<{ran: boolean, value?: any}>}
     */
    async withWriteLock(fn, opts = {}) {
      const locks = nav && nav.locks;
      if (!locks || typeof locks.request !== 'function') return { ran: true, value: await fn() };
      const signal = opts.ifAvailable ? undefined : opts.signal;
      let started = false;
      try {
        return await locks.request(OPFS_LOCK_NAME, { mode: 'exclusive', ifAvailable: !!opts.ifAvailable, ...(signal ? { signal } : {}) }, async (/** @type {any} */ lock) => {
          if (!lock) return { ran: false };
          started = true;
          return { ran: true, value: await fn() };
        });
      } catch (e) {
        if (!started && signal && signal.aborted) throw new MediaStoreError('aborted', '順番を待っている間に中止した', { cause: e });
        throw e;
      }
    }
  };
}
