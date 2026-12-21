// 動画の保存庫。取り込み・一覧・開く（File を返す）・削除・未完成の片付け・使用量。
// 置き場所の実装（backend）は外から渡す: 本物は opfs-backend.js（OPFS）、テストではメモリー上の偽物。
//
// 完成の印（設計の理由）:
//   動画のデータは <id>.bin、印は <id>.json という別の小さなファイルに書く。印は、データを最後まで書いて確定し、
//   サイズを確かめたあとにだけ書く。印の無い <id>.bin は「未完成」（中止・容量不足・ページが閉じた・クラッシュ）で、完成した動画と見なさない。
//   印を OPFS の JSON にした理由: データと同じ置き場所にあるので、片方だけが消えても一覧でそろわないことで分かる／
//   IndexedDB を使わないので、置き場所が 1 つで済む／小さなファイルの書き込み（createWritable）は確定するまで見えず、半端な印が残らない。
//   削除は、印を先に消し、データを後で消す（途中で止まっても「未完成」になるだけで、壊れた「完成」は残らない）。
//   名前はランダムな ID（crypto.randomUUID()）。元のファイル名は保存しない。
//
// backend の形:
//   createSink(id): Promise<{write(bytes), close(), abort()}>   <id>.bin を作って書く。close するまでデータは確定しない
//   writeMeta(id, obj): Promise<void>   <id>.json を書く（確定したときにだけ見える）
//   readMeta(id): Promise<object|null>  無い・壊れているときは null
//   getFile(id): Promise<File>          <id>.bin の File（ディスクに裏づけがある）。無ければ MediaStoreError('not-found')
//   dataSize(id): Promise<number|null>  <id>.bin のサイズ。無ければ null
//   list(): Promise<{id: string, data: boolean, meta: boolean}[]>
//   remove(id): Promise<void>           印 → データの順に消す。無くてもエラーにしない
//   withWriteLock(fn, {ifAvailable}): Promise<{ran: boolean, value?: any}>  書く操作（取り込み・片付け）の排他（ほかのタブとも）

import { DEFAULT_CHUNK_BYTES, SPACE_MARGIN_BYTES, ENTRY_FORMAT } from './constants.js';
import { MediaStoreError } from './errors.js';
import { importStream } from './import-stream.js';

/**
 * @typedef {{format: string, id: string, size: number, sha256: string, importedAt: string, chunkBytes: number, mime: string}} StoreEntry
 * @typedef {{usage: number|null, quota: number|null}} StorageEstimate
 */

/** @param {any} m @param {string} id */
export function isValidEntry(m, id) {
  return !!m && m.format === ENTRY_FORMAT && m.id === id && Number.isSafeInteger(m.size) && m.size >= 0
    && typeof m.sha256 === 'string' && /^sha256:[0-9a-f]{64}$/.test(m.sha256) && typeof m.importedAt === 'string';
}

/**
 * @param {{
 *   backend: any,
 *   storage?: {estimate?: () => Promise<any>, persist?: () => Promise<boolean>, persisted?: () => Promise<boolean>},
 *   randomId?: () => string, now?: () => number, chunkBytes?: number, spaceMarginBytes?: number
 * }} deps
 */
export function createMediaStore(deps) {
  const { backend } = deps;
  const storage = deps.storage || {};
  const randomId = deps.randomId || (() => globalThis.crypto.randomUUID());
  const nowMs = deps.now || (() => Date.now());
  const chunkBytes = deps.chunkBytes || DEFAULT_CHUNK_BYTES;
  const margin = typeof deps.spaceMarginBytes === 'number' ? deps.spaceMarginBytes : SPACE_MARGIN_BYTES;
  let importing = 0; // この画面で取り込み中の数（片付けが取り込み中のファイルを消さないため）

  /** @returns {Promise<StorageEstimate|null>} */
  async function estimate() {
    if (typeof storage.estimate !== 'function') return null;
    try {
      const e = await storage.estimate();
      return { usage: typeof e.usage === 'number' ? e.usage : null, quota: typeof e.quota === 'number' ? e.quota : null };
    } catch (_) { return null; }
  }

  /**
   * 動画を取り込む。成功したときだけ印を書く。失敗・中止では、書きかけを消して（印は書かず）MediaStoreError を投げる。
   * @param {{size: number, stream: () => ReadableStream<Uint8Array>}} source
   * @param {{signal?: AbortSignal, onProgress?: (p: any) => void, mime?: string}} [opts]
   */
  async function importFile(source, opts = {}) {
    if (!source || !Number.isSafeInteger(source.size) || source.size < 0 || typeof source.stream !== 'function') {
      throw new MediaStoreError('invalid-source', '読み込み元の形が違う');
    }
    if (opts.signal && opts.signal.aborted) throw new MediaStoreError('aborted', '取り込みを中止した');
    // 取り込み前の空き確認: 足りなければ書き始めない（ファイルも作らない）
    const est = await estimate();
    const precheck = { checked: false, free: /** @type {number|null} */ (null), needed: source.size + margin };
    if (est && est.quota !== null && est.usage !== null) {
      precheck.checked = true;
      precheck.free = est.quota - est.usage;
      if (precheck.free < precheck.needed) {
        throw new MediaStoreError('insufficient-space', '空き容量が足りない', { detail: { free: precheck.free, needed: precheck.needed } });
      }
    }
    const id = randomId();
    const mime = typeof opts.mime === 'string' && /^video\/[a-z0-9.+-]+$/i.test(opts.mime) ? opts.mime.toLowerCase() : '';
    importing++;
    try {
      const out = await backend.withWriteLock(async () => {
        /** @type {any} */ let sink;
        try { sink = await backend.createSink(id); } catch (e) {
          await safe(() => backend.remove(id));
          throw e instanceof MediaStoreError ? e : new MediaStoreError('write-failed', '書き込み先を作れなかった', { cause: e });
        }
        /** @type {import('./import-stream.js').ImportResult} */ let result;
        try {
          result = await importStream({ source, sink, chunkBytes, signal: opts.signal, onProgress: opts.onProgress });
          const stored = await backend.dataSize(id);
          if (stored !== source.size) throw new MediaStoreError('size-mismatch', '保存されたサイズが宣言されたサイズと違う', { detail: { declared: source.size, stored } });
          /** @type {StoreEntry} */
          const entry = { format: ENTRY_FORMAT, id, size: result.size, sha256: result.sha256, importedAt: new Date(nowMs()).toISOString(), chunkBytes, mime };
          try { await backend.writeMeta(id, entry); } catch (e) { throw new MediaStoreError('write-failed', '印を書けなかった', { cause: e }); } // MUT:marker
          return { entry, result, precheck };
        } catch (e) {
          await safe(() => backend.remove(id)); // 書きかけ（印なし）を残さない
          throw e;
        }
      }, { ifAvailable: false });
      return out.value;
    } finally { importing--; }
  }

  /** 完成した動画の一覧（新しい順）。 */
  async function list() {
    const rows = await backend.list();
    /** @type {StoreEntry[]} */ const out = [];
    for (const r of rows) {
      if (!r.data || !r.meta) continue;
      const m = await backend.readMeta(r.id);
      if (!isValidEntry(m, r.id)) continue;
      out.push(m);
    }
    out.sort((a, b) => (a.importedAt < b.importedAt ? 1 : a.importedAt > b.importedAt ? -1 : 0));
    return out;
  }

  /** 未完成（印の無いデータ・データの無い印・壊れた印）。サイズはデータのバイト数（無ければ 0）。 */
  async function listIncomplete() {
    const rows = await backend.list();
    /** @type {{id: string, bytes: number, reason: string}[]} */ const out = [];
    for (const r of rows) {
      let reason = '';
      if (r.data && !r.meta) reason = 'no-marker';
      else if (!r.data && r.meta) reason = 'no-data';
      else if (r.data && r.meta && !isValidEntry(await backend.readMeta(r.id), r.id)) reason = 'bad-marker';
      if (reason) out.push({ id: r.id, bytes: r.data ? ((await backend.dataSize(r.id)) || 0) : 0, reason });
    }
    return out;
  }

  /**
   * 未完成を消す。この画面で取り込み中・ほかのタブが取り込み中のときは何も消さない（skipped: true）。
   * @returns {Promise<{removed: number, bytes: number, skipped: boolean}>}
   */
  async function cleanupIncomplete() {
    if (importing > 0) return { removed: 0, bytes: 0, skipped: true };
    const r = await backend.withWriteLock(async () => {
      const rows = await listIncomplete();
      let bytes = 0;
      for (const x of rows) { await backend.remove(x.id); bytes += x.bytes; }
      return { removed: rows.length, bytes };
    }, { ifAvailable: true });
    return r.ran ? { removed: r.value.removed, bytes: r.value.bytes, skipped: false } : { removed: 0, bytes: 0, skipped: true };
  }

  /**
   * 再生用に開く。印とデータのサイズが合うときだけ File を返す。
   * @param {string} id
   * @returns {Promise<{file: File, entry: StoreEntry}>}
   */
  async function open(id) {
    const m = await backend.readMeta(id);
    if (!isValidEntry(m, id)) throw new MediaStoreError('not-found', '完成した動画ではない（無い・未完成）');
    const file = await backend.getFile(id);
    if (file.size !== m.size) throw new MediaStoreError('corrupt', '印のサイズとデータのサイズが違う', { detail: { marker: m.size, data: file.size } });
    return { file, entry: m };
  }

  /** 削除（印 → データの順）。 */
  async function remove(id) {
    await backend.withWriteLock(() => backend.remove(id), { ifAvailable: false });
  }

  async function requestPersist() {
    if (typeof storage.persist !== 'function') return { supported: false, granted: null };
    try { return { supported: true, granted: !!(await storage.persist()) }; } catch (_) { return { supported: true, granted: null }; }
  }
  async function persisted() {
    if (typeof storage.persisted !== 'function') return null;
    try { return !!(await storage.persisted()); } catch (_) { return null; }
  }

  return { importFile, list, listIncomplete, cleanupIncomplete, open, remove, estimate, requestPersist, persisted, chunkBytes, isImporting: () => importing > 0 };
}

/** @param {() => Promise<any>} fn */
async function safe(fn) { try { await fn(); } catch (_) { /* 片付けの失敗は、元のエラーを隠さない。残ったものは「未完成」として次の起動で片付く */ } }
