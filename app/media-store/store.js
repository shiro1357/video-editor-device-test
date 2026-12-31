// 動画の保存庫。取り込み・一覧・開く（File を返す）・削除・未完成の片付け・使用量。
// 置き場所の実装（backend）は外から渡す: 本物は opfs-backend.js（OPFS）、テストではメモリー上の偽物。
//
// 完成の印（設計の理由）:
//   動画のデータは <id>.bin、印は <id>.json という別の小さなファイルに書く。印は、データを最後まで書いて確定し、
//   サイズを確かめたあとにだけ書く。印の無い <id>.bin は「未完成」（中止・容量不足・ページが閉じた・クラッシュ）で、完成した動画と見なさない。
//   印を OPFS の JSON にした理由: データと同じ置き場所にあるので、片方だけが消えても一覧でそろわないことで分かる／
//   IndexedDB を使わないので、置き場所が 1 つで済む／小さなファイルの書き込み（createWritable）は確定するまで見えず、半端な印が残らない。
//   削除は、印を先に消し、データを後で消す（途中で止まっても「未完成」になるだけで、壊れた「完成」は残らない）。
//   ファイル名はランダムな ID（crypto.randomUUID()）。元のファイル名は、見分けるために印の name に書く（無いこともある。D-165）。
//
// backend の形:
//   createSink(id): Promise<{write(bytes), close(), abort()}>   <id>.bin を作って書く。close するまでデータは確定しない
//   writeMeta(id, obj): Promise<void>   <id>.json を書く（確定したときにだけ見える）
//   readMeta(id): Promise<object|null>  無いときだけ null。壊れていれば MediaStoreError('marker-broken')、読めなければほかの例外
//   getFile(id): Promise<File>          <id>.bin の File（ディスクに裏づけがある）。無ければ MediaStoreError('not-found')
//   dataSize(id): Promise<number|null>  <id>.bin のサイズ。無ければ null
//   list(): Promise<{id: string, data: boolean, meta: boolean}[]>
//   remove(id): Promise<void>           印 → データの順に消す。無くてもエラーにしない
//   withWriteLock(fn, {ifAvailable, signal}): Promise<{ran: boolean, value?: any}>  書く操作（取り込み・片付け）の排他（ほかのタブとも）。
//                                       signal は順番を待っている間の中止（MediaStoreError('aborted')）

import { DEFAULT_CHUNK_BYTES, DISCARD_RETRY_MS, SPACE_MARGIN_BYTES, ENTRY_FORMAT } from './constants.js';
import { MediaStoreError } from './errors.js';
import { cleanFileName } from './file-name.js';
import { classifyWrite, importStream } from './import-stream.js';

/**
 * @typedef {{format: string, id: string, size: number, sha256: string, importedAt: string, chunkBytes: number, mime: string, name?: string}} StoreEntry
 * @typedef {{usage: number|null, quota: number|null}} StorageEstimate
 */

/**
 * 音のファイル（BGM）の印か。印の形・版は動画と同じで、mime が audio/… なのだけが違う。
 * だから、BGM を知らない前の版の画面でも「完成したもの」として一覧に出るだけで、片付け（cleanupIncomplete）で消されない。
 * @param {any} entry
 */
export const isAudioEntry = entry => !!entry && typeof entry.mime === 'string' && entry.mime.startsWith('audio/');

/** 写真の印か（VS-26）。印の形・版は同じで、mime が image/… なのだけが違う。 @param {any} entry */
export const isImageEntry = entry => !!entry && typeof entry.mime === 'string' && entry.mime.startsWith('image/');

/** 素材の一覧での種類。番号は種類ごとに数える。 @param {any} entry @returns {'video'|'audio'|'image'} */
export const entryKind = entry => (isAudioEntry(entry) ? 'audio' : isImageEntry(entry) ? 'image' : 'video');

/** @param {any} m @param {string} id */
export function isValidEntry(m, id) {
  return !!m && m.format === ENTRY_FORMAT && m.id === id && Number.isSafeInteger(m.size) && m.size >= 0
    && typeof m.sha256 === 'string' && /^sha256:[0-9a-f]{64}$/.test(m.sha256) && typeof m.importedAt === 'string';
}

/**
 * @param {{
 *   backend: any,
 *   storage?: {estimate?: () => Promise<any>, persist?: () => Promise<boolean>, persisted?: () => Promise<boolean>},
 *   randomId?: () => string, now?: () => number, chunkBytes?: number, spaceMarginBytes?: number, wait?: (ms: number) => Promise<void>
 * }} deps
 */
export function createMediaStore(deps) {
  const { backend } = deps;
  const storage = deps.storage || {};
  const randomId = deps.randomId || (() => globalThis.crypto.randomUUID());
  const nowMs = deps.now || (() => Date.now());
  const chunkBytes = deps.chunkBytes || DEFAULT_CHUNK_BYTES;
  const margin = typeof deps.spaceMarginBytes === 'number' ? deps.spaceMarginBytes : SPACE_MARGIN_BYTES;
  const wait = deps.wait || (ms => new Promise(r => { setTimeout(r, ms); }));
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
   * @param {{signal?: AbortSignal, onProgress?: (p: any) => void, mime?: string, name?: string}} [opts]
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
    const mime = typeof opts.mime === 'string' && /^(video|audio|image)\/[a-z0-9.+-]+$/i.test(opts.mime) ? opts.mime.toLowerCase() : '';
    const name = cleanFileName(opts.name);
    importing++;
    try {
      const out = await backend.withWriteLock(async () => {
        if (opts.signal && opts.signal.aborted) throw new MediaStoreError('aborted', '取り込みを中止した'); // 順番が来た直後の中止: ファイルを作らない
        /** @type {any} */ let sink;
        try { sink = await backend.createSink(id); } catch (e) {
          await discard(id);
          throw classifyWrite(e, '書き込み先を作れなかった');
        }
        /** @type {import('./import-stream.js').ImportResult} */ let result;
        try {
          result = await importStream({ source, sink, chunkBytes, signal: opts.signal, onProgress: opts.onProgress });
          const stored = await backend.dataSize(id);
          if (stored !== source.size) throw new MediaStoreError('size-mismatch', '保存されたサイズが宣言されたサイズと違う', { detail: { declared: source.size, stored } });
          /** @type {StoreEntry} */
          const entry = { format: ENTRY_FORMAT, id, size: result.size, sha256: result.sha256, importedAt: new Date(nowMs()).toISOString(), chunkBytes, mime, ...(name ? { name } : {}) };
          try { await backend.writeMeta(id, entry); } catch (e) { throw classifyWrite(e, '印を書けなかった'); } // MUT:marker
          return { entry, result, precheck };
        } catch (e) {
          await discard(id); // 書きかけ（印なし）を残さない
          throw e;
        }
      }, { ifAvailable: false, signal: opts.signal });
      return out.value;
    } finally { importing--; }
  }

  /**
   * 書きかけを消す。やめた直後の削除をブラウザーが断ることがあるので、少し待ってやり直す（印を書きかけたまま残ると、自動では片付かないため）。
   * 消せなくても例外にしない（元のエラーを隠さない）。
   * @param {string} id
   */
  async function discard(id) {
    for (let i = 0; ; i++) {
      try { await backend.remove(id); return; } catch (_) { if (i >= DISCARD_RETRY_MS.length) return; }
      await wait(DISCARD_RETRY_MS[i]);
    }
  }

  /**
   * 印を読んで、様子を分ける。missing: 無い / ok: 正しい / broken: 中身が壊れている・合わない / unknown-version: この版が知らない形 / unreadable: 読めなかった
   * @param {string} id @returns {Promise<{state: 'missing'|'broken'|'unknown-version'|'unreadable'}|{state: 'ok', entry: StoreEntry}>}
   */
  async function readMarker(id) {
    /** @type {any} */ let m;
    try { m = await backend.readMeta(id); } catch (e) { return { state: /** @type {any} */ (e)?.kind === 'marker-broken' ? 'broken' : 'unreadable' }; }
    if (m === null || m === undefined) return { state: 'missing' };
    if (isValidEntry(m, id)) return { state: 'ok', entry: m };
    return { state: typeof m.format === 'string' && m.format !== ENTRY_FORMAT ? 'unknown-version' : 'broken' };
  }

  /** 完成した動画の一覧（新しい順）。 */
  async function list() {
    const rows = await backend.list();
    /** @type {StoreEntry[]} */ const out = [];
    for (const r of rows) {
      if (!r.data || !r.meta) continue;
      const m = await readMarker(r.id);
      if (m.state === 'ok') out.push(m.entry);
    }
    out.sort((a, b) => (a.importedAt < b.importedAt ? 1 : a.importedAt > b.importedAt ? -1 : 0));
    return out;
  }

  /**
   * 完成していないもの。サイズはデータのバイト数（無ければ 0）。reason:
   *   片付けてよいもの: no-marker（印の無いデータ）・no-data（データの無い印）
   *   片付けないもの（完成した動画かもしれない）: bad-marker（中身が壊れた印）・unknown-version（知らない版の印）・unreadable-marker（印を読めなかった）
   */
  async function listIncomplete() {
    const rows = await backend.list();
    /** @type {{id: string, bytes: number, reason: string}[]} */ const out = [];
    for (const r of rows) {
      let reason = '';
      if (r.data && !r.meta) reason = 'no-marker';
      else if (!r.data && r.meta) reason = 'no-data';
      else {
        const { state } = await readMarker(r.id);
        // 一覧にあった印が「無い」のは、読み損ねか、ちょうど消えたところ。どちらでも、片付けてよいとは言えない
        if (state !== 'ok') reason = state === 'broken' ? 'bad-marker' : state === 'unknown-version' ? state : 'unreadable-marker';
      }
      if (reason) out.push({ id: r.id, bytes: r.data ? ((await backend.dataSize(r.id)) || 0) : 0, reason });
    }
    return out;
  }

  /**
   * 未完成のうち、印の無いデータと、データの無い印だけを消す。印があって読めない・壊れている・知らない版のものは、残す（D-069）。この画面で取り込み中・ほかのタブが取り込み中のときは何も消さない（skipped: true）。
   * @returns {Promise<{removed: number, bytes: number, skipped: boolean}>}
   */
  async function cleanupIncomplete() {
    if (importing > 0) return { removed: 0, bytes: 0, skipped: true };
    const r = await backend.withWriteLock(async () => {
      let bytes = 0, removed = 0;
      for (const x of await listIncomplete()) {
        // 消す直前に、もう一度確かめる（一覧の取りこぼしで、完成した動画を消さない）
        const safeToRemove = x.reason === 'no-marker' ? (await readMarker(x.id)).state === 'missing' : x.reason === 'no-data' && (await backend.dataSize(x.id)) === null;
        if (!safeToRemove) continue;
        await backend.remove(x.id); bytes += x.bytes; removed++;
      }
      return { removed, bytes };
    }, { ifAvailable: true });
    return r.ran ? { removed: r.value.removed, bytes: r.value.bytes, skipped: false } : { removed: 0, bytes: 0, skipped: true };
  }

  /**
   * 再生用に開く。印とデータのサイズが合うときだけ File を返す。
   * @param {string} id
   * @returns {Promise<{file: File, entry: StoreEntry}>}
   */
  async function open(id) {
    const r = await readMarker(id);
    if (r.state !== 'ok') throw new MediaStoreError('not-found', '完成した動画ではない（無い・未完成・印を読めない）', { detail: { marker: r.state } });
    const m = r.entry;
    const file = await backend.getFile(id);
    if (file.size !== m.size) throw new MediaStoreError('corrupt', '印のサイズとデータのサイズが違う', { detail: { marker: m.size, data: file.size } });
    return { file, entry: m };
  }

  /** 名前の無い印に、元のファイル名を書き足す（同じ素材を、もう一度取り込んだとき）。 @param {string} id @param {string} raw @returns {Promise<StoreEntry|null>} */
  async function setName(id, raw) {
    const name = cleanFileName(raw);
    if (!name) return null;
    const out = await backend.withWriteLock(async () => {
      const r = await readMarker(id);
      if (r.state !== 'ok' || r.entry.name) return null;
      const entry = { ...r.entry, name };
      await backend.writeMeta(id, entry);
      return entry;
    }, { ifAvailable: false });
    return out.value;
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

  return { importFile, setName, list, listIncomplete, cleanupIncomplete, open, remove, estimate, requestPersist, persisted, chunkBytes, isImporting: () => importing > 0 };
}
