// 作った映像の置き場（VS-100）: OPFS の専用フォルダー prerender-v1。動画の保存庫・書き出したファイルとは別。いつ消えてもよい、一時的な物。
// 1 つの編集に 1 本。映像（.mp4）と、その区間と印（.json）を対で置く。.json の無い映像は、途中で終わったもの（片付ける）。
// 作っている間は、書き出しと同じ鍵を持つ（ほかの画面の書き出しとも、同時に動かさない）。片付けは、このフォルダーだけの鍵を使う（書き出しの邪魔をしない）。
import { createExportStore, EXPORT_LOCK } from '../export/store.js';

export const PRERENDER_DIR = 'prerender-v1';
export const PRERENDER_LOCK = 'prerender-v1-write';
/** 置ける量の上限（全部の編集の合計）と、これより端末の空きが少なければ全部消す量（どちらも実験的な初期値）。 */
export const PRERENDER_LIMIT_BYTES = 300000000;
export const LOW_SPACE_BYTES = 500000000;

/** @typedef {{file: string, projectId: string, range: {startFrame: number, endFrame: number}, signature: string, bytes: number, at: number}} Entry */
const isEntry = (/** @type {any} */ m, /** @type {string} */ name) => !!m && m.file + '.json' === name && typeof m.projectId === 'string' && typeof m.signature === 'string' && !!m.range && Number.isSafeInteger(m.range.startFrame) && Number.isSafeInteger(m.range.endFrame)
  && Number.isFinite(m.bytes) && Number.isFinite(m.at);

/** @param {{navigator: any, newId: () => string, now?: () => number, limitBytes?: number}} o */
export function createPrerenderStore(o) {
  const nav = o.navigator, now = o.now || (() => Date.now()), limit = o.limitBytes ?? PRERENDER_LIMIT_BYTES;
  const files = createExportStore({ navigator: nav, newId: o.newId, dirName: PRERENDER_DIR });
  const dir = async () => (await nav.storage.getDirectory()).getDirectoryHandle(PRERENDER_DIR, { create: true });
  /** 最後に作り始めた映像の名前 @type {string|null} */ let making = null;

  /** 全部の名前と、読めた中身。 @param {any} d @returns {Promise<{names: string[], entries: Entry[]}>} */
  async function read(d) {
    /** @type {string[]} */ const names = [];
    /** @type {Entry[]} */ const entries = [];
    for await (const name of d.keys()) names.push(name);
    for (const name of names) if (name.endsWith('.json')) { try { const m = JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text()); if (isEntry(m, name) && names.includes(m.file)) entries.push(m); } catch (_) { /* 読めないものは、無いのと同じ */ } }
    return { names, entries: entries.sort((a, b) => a.at - b.at) };
  }
  /** @param {any} d @param {Entry} e */
  async function drop(d, e) { for (const n of [e.file + '.json', e.file]) { try { await d.removeEntry(n); } catch (_) { /* 使っている途中など。次の機会に消す */ } } }
  /** 失敗しても、編集は続けられる物なので、例外にしない。 @template T @param {(d: any) => Promise<T>} fn @param {T} otherwise */
  const quiet = async (fn, otherwise) => { try { return await fn(await dir()); } catch (_) { return otherwise; } };
  /** 鍵を持って動かす。ほかが持っていれば動かさない。 @template T @param {string} name @param {() => Promise<T>} fn @returns {Promise<{ran: true, value: T}|{ran: false}>} */
  const locked = async (name, fn) => (nav.locks && typeof nav.locks.request === 'function'
    ? nav.locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (/** @type {any} */ lock) => (lock ? { ran: true, value: await fn() } : { ran: false }))
    : { ran: true, value: await fn() });

  return {
    // ---- runExport に渡す口 ----
    /** @template T @param {() => Promise<T>} fn @returns {Promise<{ran: true, value: T}|{ran: false}>} */
    async run(fn) { const r = await locked(EXPORT_LOCK, () => locked(PRERENDER_LOCK, fn)); return r.ran ? r.value : r; },
    freeBytes: files.freeBytes,
    /** @param {any} [ext] */
    async createFile(ext) { const f = await files.createFile(ext); making = f.name; return f; },

    /** 映像ができたあと、区間と印を書く。同じ編集の前のものは消す。書けなければ false（この画面では使えるが、残らない）。 @param {Omit<Entry, 'file'|'at'>} e */
    keep: e => quiet(async d => {
      if (!making) return false;
      const entry = { ...e, file: making, at: now() }, w = await (await d.getFileHandle(making + '.json', { create: true })).createWritable();
      await w.write(JSON.stringify(entry)); await w.close();
      for (const x of (await read(d)).entries) if (x.projectId === e.projectId && x.file !== entry.file) await drop(d, x);
      return true;
    }, false),
    /** その編集の映像。無ければ null。 @param {string} projectId @returns {Promise<{entry: Entry, blob: Blob}|null>} */
    find: projectId => quiet(async d => {
      const entry = (await read(d)).entries.filter(e => e.projectId === projectId).pop();
      return entry ? { entry, blob: await (await d.getFileHandle(entry.file)).getFile() } : null;
    }, /** @type {any} */ (null)),
    /** その編集の映像を消す。 @param {string} projectId */
    remove: projectId => quiet(async d => { for (const e of (await read(d)).entries) if (e.projectId === projectId) await drop(d, e); }, undefined),
    /**
     * これから bytes の映像を作る場所をあける。古い順に、ほかの編集のものから消す。上限を 1 本で超えるなら false。
     * @param {number} bytes @param {string} projectId 作る編集（今のものは、新しいのができるまで残す）
     */
    room: (bytes, projectId) => (bytes > limit ? Promise.resolve(false) : quiet(async d => {
      const others = (await read(d)).entries.filter(e => e.projectId !== projectId);
      let total = others.reduce((n, e) => n + e.bytes, 0);
      const free = await files.freeBytes(), short = free !== null && free - bytes < LOW_SPACE_BYTES;
      for (const e of others) if (short || total + bytes > limit) { await drop(d, e); total -= e.bytes; }
      return true;
    }, true)),
    /**
     * 片付け: 途中で終わったもの・もう無い編集のもの。端末の空きが少なければ全部。ほかの画面が作っている・書き出している間は、何もしない。
     * @param {(projectId: string) => boolean} exists その編集がまだあるか @returns {Promise<boolean>} 全部消したか
     */
    tidy: async exists => {
      const r = await locked(PRERENDER_LOCK, () => quiet(async d => {
        const { names, entries } = await read(d), free = await files.freeBytes(), low = free !== null && free < LOW_SPACE_BYTES;
        const kept = low ? [] : entries.filter(e => exists(e.projectId)), keep = new Set(kept.flatMap(e => [e.file, e.file + '.json']));
        for (const n of names) if (!keep.has(n)) { try { await d.removeEntry(n); } catch (_) { /* 次の機会に消す */ } }
        return low;
      }, false)).catch(() => ({ ran: false }));
      return !!(/** @type {any} */ (r).ran && /** @type {any} */ (r).value);
    }
  };
}
