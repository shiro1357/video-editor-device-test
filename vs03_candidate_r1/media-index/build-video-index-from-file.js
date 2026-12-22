// 大きな動画のための入口（VS-01e-2a）。ファイル全体を arrayBuffer() で読まず、最上位の箱の見出しを辿って、ftyp と moov のバイト列だけを取り出し、
// 既存の組み立て（build-video-index.js の assembleVideoIndex）に渡して、buildVideoIndex と同じ内容の時刻表を作る。
// 仕様: docs/design/media-index-v1.md（変更なし）。時刻表の中身・parserVersion は変えない。DOM を使わない（Node とブラウザーの両方で動く）。
//
// 読むもの: 最上位の箱の見出し（8 バイト。大きさが 1 のときは続きの 8 バイトを足して 16 バイト）、ftyp、moov。mdat など大きい箱の中身は読まずに飛ばす。
// ファイルの指紋（assetFingerprint）は「ファイル全体」の SHA-256。fingerprint を渡さないときだけ、file.stream() を少しずつ流して計算する（丸ごとは読まない）。
// SHA-256 の計算部品（app/media-store/sha256-stream.js の createSha256）は、この部品が自分のフォルダーの外を import しない決まり（vendor.test.mjs）のため、呼び出し側が createSha256 で渡す。
// 数値（上限）は「実験的な初期値」で、ユーザー承認済みの値ではない。

import { MediaIndexError } from './errors.js';
import { assembleVideoIndex } from './build-video-index.js';

/** moov の大きさの上限（暫定の 256 MiB）。ファイル全体の大きさの上限は設けない。 */
export const MAX_MOOV_BYTES = 256 * 1024 * 1024;
/** 辿る最上位の箱の数の上限（暫定の 100 万個）。 */
export const MAX_TOP_LEVEL_BOXES = 1000000;
/** ftyp の大きさの上限（暫定の 1 MiB。ftyp は通常 数十バイト）。 */
export const MAX_FTYP_BYTES = 1024 * 1024;
/** moov を読むときの 1 回の大きさ（暫定の 16 MiB。大きい moov を 1 回で読んでメモリーが跳ね上がらないようにする）。 */
export const READ_CHUNK_BYTES = 16 * 1024 * 1024;

const FINGERPRINT_RE = /^sha256:[0-9a-f]{64}$/;

/** @param {DataView} dv @param {number} o */
function fourcc(dv, o) {
  return String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
}
/** @param {unknown} e */
const msgOf = e => (e && typeof e === 'object' && 'message' in e ? String(/** @type {any} */ (e).message) : String(e));
const nowMs = () => (globalThis.performance && typeof globalThis.performance.now === 'function' ? globalThis.performance.now() : Date.now());

/**
 * ファイル（File／Blob／同じ形の偽物）から、ftyp と moov だけを読んで映像用の時刻表を作る。
 * @param {{
 *   file: {size: number, slice: (start: number, end: number) => {arrayBuffer: () => Promise<ArrayBuffer>}, stream?: () => ReadableStream<Uint8Array>},
 *   assetId: string, streamId: string,
 *   fingerprint?: string,
 *   createSha256?: () => {update: (bytes: Uint8Array) => void, digest: () => string},
 *   signal?: AbortSignal
 * }} input
 *   fingerprint: 'sha256:' + 小文字 64 桁（保存庫の印の値をそのまま渡せる）。無ければ file.stream() を createSha256 に流して計算する（createSha256 は app/media-store/sha256-stream.js のもの）。
 * @param {{readWithMp4Box?: Function}} [testHooks] 自動テスト用（通常は渡さない）
 * @returns {Promise<{index: any, diagnostics: Record<string, unknown>}>}
 */
export async function buildVideoIndexFromFile(input, testHooks) {
  if (!input || typeof input !== 'object') throw new MediaIndexError('INPUT_INVALID', '入力がない');
  const { file, assetId, streamId, signal } = input;
  if (!file || !Number.isSafeInteger(file.size) || file.size < 0 || typeof file.slice !== 'function') throw new MediaIndexError('INPUT_INVALID', 'file は size と slice を持つもの');
  if (typeof assetId !== 'string' || assetId === '') throw new MediaIndexError('INPUT_INVALID', 'assetId は空でない文字列');
  if (typeof streamId !== 'string' || streamId === '') throw new MediaIndexError('INPUT_INVALID', 'streamId は空でない文字列');
  const given = input.fingerprint;
  if (given !== undefined && given !== null && !(typeof given === 'string' && FINGERPRINT_RE.test(given))) {
    throw new MediaIndexError('INPUT_INVALID', 'fingerprint は sha256: と小文字 64 桁');
  }
  if ((given === undefined || given === null) && (typeof file.stream !== 'function' || typeof input.createSha256 !== 'function')) {
    throw new MediaIndexError('SHA256_UNAVAILABLE', 'fingerprint が無く、file.stream() か createSha256 も使えないため、ファイルの SHA-256 を計算できない');
  }

  const t0 = nowMs();
  const total = BigInt(file.size);
  let bytesRead = 0, readCalls = 0;
  const checkAbort = () => { if (signal && signal.aborted) throw new MediaIndexError('ABORTED', '時刻表づくりを中止した'); };

  /** [start, end) を読む（file.slice のみ）。返ってきた長さが違えば READ_FAILED。 @param {bigint} start @param {bigint} end */
  async function readRange(start, end) {
    checkAbort();
    const want = Number(end - start);
    let ab;
    try {
      readCalls++;
      ab = await file.slice(Number(start), Number(end)).arrayBuffer();
    } catch (e) {
      throw new MediaIndexError('READ_FAILED', 'ファイルの読み込みに失敗: ' + msgOf(e), { start: start.toString(), end: end.toString() });
    }
    if (!(ab instanceof ArrayBuffer) || ab.byteLength !== want) {
      throw new MediaIndexError('READ_FAILED', 'ファイルから読んだ長さが要求と違う（要求 ' + want + '、実際 ' + (ab && /** @type {any} */ (ab).byteLength) + '）', { start: start.toString(), end: end.toString() });
    }
    bytesRead += want;
    return new Uint8Array(ab);
  }

  // ---- 1. 最上位の箱の見出しだけを辿る ----
  /** @type {{offset: bigint, size: bigint, hdr: bigint}|null} */ let ftyp = null;
  /** @type {{offset: bigint, size: bigint, hdr: bigint}|null} */ let moov = null;
  let moovCount = 0, hasMoof = false, topLevelBoxCount = 0;
  let o = 0n;
  while (total - o >= 8n) {
    if (++topLevelBoxCount > MAX_TOP_LEVEL_BOXES) {
      throw new MediaIndexError('MALFORMED_MP4', '最上位の箱が ' + MAX_TOP_LEVEL_BOXES + ' 個（暫定の上限）を超えた', { limit: MAX_TOP_LEVEL_BOXES });
    }
    const h = await readRange(o, o + 8n);
    const dv = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = BigInt(dv.getUint32(0));
    const type = fourcc(dv, 4);
    let hdr = 8n;
    if (size === 1n) {
      if (total - o < 16n) throw new MediaIndexError('MALFORMED_MP4', '/' + type + ' の64ビットのサイズが途中で切れている', { where: '/' + type });
      const h2 = await readRange(o + 8n, o + 16n);
      size = new DataView(h2.buffer, h2.byteOffset, 8).getBigUint64(0);
      hdr = 16n;
    } else if (size === 0n) {
      size = total - o; // ファイルの終わりまで
    }
    if (size < hdr || o + size > total) {
      throw new MediaIndexError('MALFORMED_MP4', '/' + type + ' のボックスサイズが範囲外（' + size.toString() + '）', { where: '/' + type, value: size.toString() });
    }
    if (type === 'ftyp' && !ftyp) ftyp = { offset: o, size, hdr };
    else if (type === 'moov') { moovCount++; if (!moov) moov = { offset: o, size, hdr }; }
    else if (type === 'moof') {
      hasMoof = true;
      if (ftyp && moov) break; // 断片化 MP4 と決まる。残りの箱（数千個になりうる）は辿らない
    }
    o += size;
  }

  // ---- 2. 形式の判定（buildVideoIndex と同じ順番: NOT_MP4 → qt → moov 複数 → 断片化。そのあとで大きさの上限） ----
  if (!ftyp || !moov) throw new MediaIndexError('NOT_MP4', 'ftyp と moov がそろっていない（MP4 ではない）', { hasFtyp: !!ftyp, hasMoov: !!moov });
  if (ftyp.size > BigInt(MAX_FTYP_BYTES)) throw new MediaIndexError('MALFORMED_MP4', 'ftyp が大きすぎる（' + ftyp.size + ' バイト）', { where: '/ftyp' });
  const ftypBytes = await readRange(ftyp.offset, ftyp.offset + ftyp.size);
  if (ftypBytes.length >= Number(ftyp.hdr) + 4) {
    const brand = fourcc(new DataView(ftypBytes.buffer, ftypBytes.byteOffset, ftypBytes.byteLength), Number(ftyp.hdr));
    if (brand === 'qt  ') throw new MediaIndexError('NOT_MP4', 'ftyp の major brand が qt（QuickTime MOV）', { majorBrand: brand });
  }
  if (moovCount > 1) throw new MediaIndexError('MALFORMED_MP4', 'moov が複数ある');
  if (hasMoof) throw new MediaIndexError('FRAGMENTED_MP4', '断片化 MP4（moof / mvex）は未対応', { hasMoof: true, hasMvex: false });
  if (moov.size > BigInt(MAX_MOOV_BYTES)) {
    throw new MediaIndexError('MOOV_TOO_LARGE', 'moov が ' + MAX_MOOV_BYTES + ' バイト（暫定の上限）を超えている（' + moov.size + ' バイト）', { moovBytes: Number(moov.size), limitBytes: MAX_MOOV_BYTES });
  }

  // ---- 3. ftyp と moov をつないだ小さなバッファーを作る（ftyp → moov の順。moov がファイルの末尾にあっても同じ） ----
  const moovLen = Number(moov.size);
  const joined = new Uint8Array(ftypBytes.length + moovLen);
  joined.set(ftypBytes, 0);
  for (let p = 0; p < moovLen; p += READ_CHUNK_BYTES) {
    const q = Math.min(moovLen, p + READ_CHUNK_BYTES);
    joined.set(await readRange(moov.offset + BigInt(p), moov.offset + BigInt(q)), ftypBytes.length + p);
  }
  checkAbort();

  // ---- 4. ファイル全体の SHA-256（渡されていれば計算しない。無ければ stream() を少しずつ流す。時刻表を作れると分かってから計算する） ----
  let hashedBytes = 0, hashMs = 0;
  const getFingerprint = async () => {
    if (typeof given === 'string') return given;
    const h0 = nowMs();
    const sha = /** @type {() => any} */ (input.createSha256)();
    let reader;
    try {
      reader = file.stream?.().getReader();
      if (!reader) throw new Error('stream() が使えない');
      for (;;) {
        checkAbort();
        const { done, value } = await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array)) throw new Error('stream() が Uint8Array 以外を返した');
        sha.update(value);
        hashedBytes += value.length;
      }
    } catch (e) {
      try { if (reader) await reader.cancel(); } catch (_) { /* 読み取りを閉じるだけ */ }
      if (e instanceof MediaIndexError) throw e;
      throw new MediaIndexError('READ_FAILED', 'ファイル全体の SHA-256 の計算中に読み込みに失敗: ' + msgOf(e));
    }
    if (hashedBytes !== file.size) throw new MediaIndexError('READ_FAILED', 'stream() で読んだ量が file.size と違う（' + hashedBytes + ' / ' + file.size + '）');
    hashMs = nowMs() - h0;
    return sha.digest();
  };

  const built = await assembleVideoIndex({ buffer: joined.buffer, assetId, streamId, getFingerprint, topLevel: { moovCount, hasMoof } }, testHooks);
  return {
    index: built.index,
    diagnostics: {
      ...built.diagnostics,
      // VS-01e-2a で追加した参考情報（時刻表には入れない。ファイル名・パスは入れない）
      moovBytes: moovLen,
      moovOffset: Number(moov.offset),
      topLevelBoxCount,
      bytesRead,
      readCalls,
      sampleCount: built.index.samples.length,
      ms: nowMs() - t0,
      fingerprintSource: typeof given === 'string' ? 'given' : 'computed-by-stream',
      hashedBytes,
      hashMs
    }
  };
}
