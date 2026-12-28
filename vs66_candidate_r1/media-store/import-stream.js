// 取り込み: 読み込み元（{size, stream()}）を少しずつ読み、ハッシュに入れ、書き込み先（{write, close, abort}）へ書く。
// 読み込み元と書き込み先は外から渡す（本物は File と OPFS、テストでは偽物）。
//
// メモリーの上限（同時に持つ動画のバイト列）:
//   書いている最中のチャンク 1 つ ＋ 読み込み中のチャンク 1 つ ＋ 読み込み元が返した1回分（File.stream() では数十 KB〜数 MB）。
//   チャンクを 1 つ書き終えるまで、2 つ先のチャンクの読み込みを始めない（書き込みを待つ）。ファイル全体を arrayBuffer() で読まない。
// 失敗したとき（中止・読み込み失敗・書き込み失敗・容量不足・サイズ違い）は、書き込み先を abort して、MediaStoreError を投げる。
// この関数は「完成の印」を書かない（印は store.js が、すべてが成功したあとにだけ書く）。

import { createSha256 } from './sha256-stream.js';
import { DEFAULT_CHUNK_BYTES } from './constants.js';
import { MediaStoreError } from './errors.js';

/**
 * @typedef {{size: number, stream: () => ReadableStream<Uint8Array>}} ImportSource
 * @typedef {{write: (bytes: Uint8Array) => Promise<void>, close: () => Promise<void>, abort: () => Promise<void>}} ImportSink
 * @typedef {{bytes: number, total: number, elapsedMs: number, mbPerSec: number|null}} ImportProgress
 * @typedef {{
 *   size: number, sha256: string, chunks: number, chunkBytes: number, durationMs: number, mbPerSec: number|null,
 *   timing: {hashMs: number, readWaitMs: number, writeWaitMs: number}
 * }} ImportResult
 */

/**
 * @param {{
 *   source: ImportSource, sink: ImportSink, chunkBytes?: number, signal?: AbortSignal,
 *   onProgress?: (p: ImportProgress) => void, now?: () => number, createHasher?: typeof createSha256
 * }} o
 * @returns {Promise<ImportResult>}
 */
export async function importStream(o) {
  const { source, sink } = o;
  const chunkBytes = o.chunkBytes || DEFAULT_CHUNK_BYTES;
  const now = o.now || (() => performance.now());
  const makeHasher = o.createHasher || createSha256;
  const signal = o.signal;
  if (!source || !Number.isSafeInteger(source.size) || source.size < 0 || typeof source.stream !== 'function') {
    throw new MediaStoreError('invalid-source', '読み込み元の形が違う（size と stream() が要る）');
  }
  if (!Number.isInteger(chunkBytes) || chunkBytes <= 0) throw new MediaStoreError('invalid-source', 'チャンクの大きさが正の整数でない');
  const total = source.size;
  const hasher = makeHasher();
  const t0 = now();
  const timing = { hashMs: 0, readWaitMs: 0, writeWaitMs: 0 };

  /** @type {any} */ let reader = null;
  /** @type {any} */ let failure = null; // 書き込みの失敗（書き込みは待たずに進めるので、ここに溜める）
  /** @type {Promise<void>} */ let pending = Promise.resolve(); // 直前のチャンクの書き込み
  let accepted = 0; // バッファーに入れた量
  let written = 0;  // 書き終えた量
  let chunks = 0;
  /** @type {Uint8Array|null} */ let cur = null;
  let curLen = 0;

  const onAbort = () => { try { if (reader) void reader.cancel().catch(() => {}); } catch (_) { /* 取り消せなくても、次の確認で止まる */ } };
  if (signal) signal.addEventListener('abort', onAbort);

  const progress = () => {
    if (!o.onProgress) return;
    const elapsedMs = now() - t0;
    try { o.onProgress({ bytes: written, total, elapsedMs, mbPerSec: elapsedMs > 0 ? (written / 1048576) / (elapsedMs / 1000) : null }); } catch (_) { /* 表示側の失敗で取り込みを止めない */ }
  };
  const check = () => {
    if (signal && signal.aborted) throw new MediaStoreError('aborted', '取り込みを中止した');
    if (failure) throw failure;
  };

  /** 満杯（または最後）のチャンクを、ハッシュに入れて、書き始める。直前の書き込みが終わるまで待つ。 */
  async function flush(/** @type {Uint8Array} */ buf) {
    const h0 = now();
    hasher.update(buf); // MUT:hash
    timing.hashMs += now() - h0;
    const w0 = now();
    // 直前の書き込みが終わるまで待つ（メモリーに持つチャンクを 2 つに抑える）
    await pending; // MUT:bound
    timing.writeWaitMs += now() - w0;
    check();
    const len = buf.length;
    chunks++;
    pending = Promise.resolve().then(() => sink.write(buf)).then(
      () => { written += len; progress(); },
      (e) => { failure = classifyWrite(e); }
    );
  }

  try {
    check();
    try { reader = source.stream().getReader(); } catch (e) { throw new MediaStoreError('read-failed', '読み込みを始められなかった', { cause: e }); }
    for (;;) {
      check();
      const r0 = now();
      /** @type {ReadableStreamReadResult<Uint8Array>} */ let r;
      try { r = await reader.read(); } catch (e) {
        if (signal && signal.aborted) throw new MediaStoreError('aborted', '取り込みを中止した');
        throw new MediaStoreError('read-failed', '読み込み中にエラー', { cause: e });
      }
      timing.readWaitMs += now() - r0;
      if (r.done) break;
      const piece = r.value;
      if (!(piece instanceof Uint8Array)) throw new MediaStoreError('read-failed', '読み込み元が Uint8Array 以外を返した');
      let off = 0;
      while (off < piece.length) {
        if (accepted >= total) throw new MediaStoreError('size-mismatch', '宣言されたサイズより多く読めた', { detail: { declared: total } });
        if (!cur) { cur = new Uint8Array(Math.min(chunkBytes, total - accepted)); curLen = 0; }
        const take = Math.min(cur.length - curLen, piece.length - off);
        cur.set(piece.subarray(off, off + take), curLen);
        curLen += take; off += take; accepted += take;
        if (curLen === cur.length) { const full = cur; cur = null; curLen = 0; await flush(full); }
      }
    }
    check();
    if (accepted !== total || cur) throw new MediaStoreError('size-mismatch', '宣言されたサイズより少ない量しか読めなかった', { detail: { declared: total, read: accepted } });
    await pending;
    check();
    try { await sink.close(); } catch (e) { throw classifyWrite(e); }
    if (written !== total) throw new MediaStoreError('size-mismatch', '書き終えた量が宣言されたサイズと違う', { detail: { declared: total, written } });
    const durationMs = now() - t0;
    return {
      size: total, sha256: hasher.digest(), chunks, chunkBytes, durationMs,
      mbPerSec: durationMs > 0 ? (total / 1048576) / (durationMs / 1000) : null, timing
    };
  } catch (e) {
    // 書きかけを残さない: 進行中の書き込みを待ってから、読み込みを止め、書き込み先を abort する
    try { await pending; } catch (_) { /* 失敗は failure に入っている */ }
    try { if (reader) await reader.cancel(); } catch (_) { /* 取り消せなくてもよい */ }
    try { await sink.abort(); } catch (_) { /* abort できなくても、store が後でファイルを消す */ }
    throw e instanceof MediaStoreError ? e : new MediaStoreError('read-failed', '取り込み中のエラー', { cause: e });
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/** 書き込みの失敗を kind に分ける（容量の上限に達したときは quota-exceeded）。印・書き始めの失敗にも使う。 @param {any} e @param {string} [what] */
export function classifyWrite(e, what = '書き込みに失敗した') {
  if (e instanceof MediaStoreError) return e;
  const quota = e && (e.name === 'QuotaExceededError' || e.code === 22);
  return new MediaStoreError(quota ? 'quota-exceeded' : 'write-failed', quota ? '容量の上限に達した' : what, { cause: e });
}
