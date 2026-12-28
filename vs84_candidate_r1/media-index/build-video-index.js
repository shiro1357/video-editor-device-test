// H.264・HEVC の MP4・MOV から Media Index v1 の映像用の時刻表（sidecar の論理内容）を組み立てる。
// 仕様: docs/design/media-index-v1.md §2〜§4。画面・再生・シーク・保存はしない。DOM を使わない（Node とブラウザーの両方で動く）。
//
// 対応する編集リスト: なし／等速の通常編集1つ／先頭の空編集1つ＋等速の通常編集1つ。それ以外は UNSUPPORTED_EDIT_LIST。
// 編集リストの区間の外にあるコマ（前や後ろを切った動画に残るもの）は「解読にだけ使い、見せない」（D-074）。時刻表には見せるコマだけを書き、
// 除いた数は diagnostics.hiddenSamples に書く。見せるコマの sampleIndex はファイルの中の番号のままなので、番号が飛んでいる所が除いたコマ。
// 時刻はすべて BigInt で計算し、マイクロ秒への丸め（最近接・同点は偶数）は値ごとに1回だけ。1コマの長さや平均 fps は足し上げない。

import { MediaIndexError } from './errors.js';
import { readMp4Direct, readVideoFormat } from './mp4-direct-reader.js';
import { readWithMp4Box, MP4BOX_VERSION } from './mp4box-reader.js';
import { analyzeColor, parseSps } from './h264-color.js';
import { HEVC_REFUSALS, hevcRefusal, parseHevcSps, parseHvcC } from './hevc-format.js';
import { ceilDiv, isSafeBig, safeNumberToBig, ticksToUs, toSafeNumber } from './rational-time.js';
import { validateVideoIndex } from './validate-video-index.js';
import { guardForMp4Box } from './sample-limit.js';
import { orientationFromMatrices } from './orientation.js';

/**
 * この部品の版。時刻表の作り方を変えたら上げる（parserVersion に入り、古い時刻表を作り直す目印になる）。
 * D-067（丸めによる重なり）・D-074（途中から切り出した動画）・D-075（HEVC・MOV）では上げていない: 前から開けた動画の時刻表は 1 バイトも変わらず、新しく開ける動画には古い時刻表が無いため。
 */
export const MEDIA_INDEX_BUILDER_VERSION = '0.1.0';
export const PARSER_ID = 'mp4box-direct-h264';
/** HEVC の時刻表の読み手の名前（D-075）。 */
export const PARSER_ID_HEVC = 'mp4box-direct-hevc';
export const PARSER_VERSION = 'mp4box.js@' + MP4BOX_VERSION + '+app-media-index@' + MEDIA_INDEX_BUILDER_VERSION;
/** 暫定の上限（10進の 200MB）。 */
export const MAX_INPUT_BYTES = 200000000;

/**
 * D-067: 時刻の目盛りが粗い動画で、丸めのためにコマの終わりが次のコマの始まりとずれてよい量。
 * 「2 目盛り以内」かつ「そのコマの長さの 4 分の 1 以下」。検査（validate-video-index.js）は同じ決まりを別に計算する。
 * @param {bigint} diff ずれ（0 以上の目盛り） @param {bigint} dur そのコマの書かれた長さ
 */
const isRoundingSlip = (diff, dur) => diff <= 2n && diff * 4n <= dur;
/**
 * D-083: 上の決まりでは SAMPLE_OVERLAP になる動画でだけ使う、2 段目の決まり。mkv を通した MP4 は、時刻が 1 ミリ秒に丸められていて、目盛りが細かいと 2 目盛りを超える。
 * 「1 ミリ秒 ＋ 1 目盛り以内」かつ「そのコマの長さの 4 分の 1 以下」。
 * @param {bigint} Tt 1 秒あたりの目盛り @returns {typeof isRoundingSlip}
 */
const isMillisecondSlip = Tt => (diff, dur) => diff * 1000n <= Tt + 1000n && diff * 4n <= dur;

const H264_ENTRY_TYPES = new Set(['avc1', 'avc2', 'avc3', 'avc4']);

/**
 * @typedef {import('./h264-color.js').ColorMetadata} ColorMetadata
 * @typedef {import('./h264-color.js').ColorDecision} ColorDecision
 * @typedef {{segmentIndex: number, sourcePtsStartTicks: string, sourcePtsEndTicks: string, normalizedStartUs: number, normalizedEndUs: number,
 *   originKind: 'container-origin'|'edit-list'}} PresentationSegment
 * @typedef {{sampleIndex: number, decodeOrderIndex: number, displayOrderIndex: number, ptsTicks: string, dtsTicks: string, durationTicks: string,
 *   normalizedPtsUs: number, normalizedDurationUs: number, isSyncSample: boolean}} VideoSampleEntry
 * @typedef {{indexVersion: 1, assetId: string, streamId: string, streamKind: 'video', streamIndex: number, assetFingerprint: string,
 *   parserId: string, parserVersion: string, codec: string, timeBase: {num: number, den: number}, durationUs: number,
 *   colorMetadata: ColorMetadata, colorDecision: ColorDecision, presentationSegments: PresentationSegment[], samples: VideoSampleEntry[]}} VideoMediaIndex
 * @typedef {(buffer: ArrayBuffer) => (string|ArrayBuffer|Uint8Array|Promise<string|ArrayBuffer|Uint8Array>)} Sha256Function
 */

/**
 * ブラウザーと Node の Web Crypto（crypto.subtle）で SHA-256 を計算する関数。使えない環境では SHA256_UNAVAILABLE。
 * @type {Sha256Function}
 */
export async function webCryptoSha256(buffer) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new MediaIndexError('SHA256_UNAVAILABLE', 'この環境では crypto.subtle が使えない（ブラウザーでは https か localhost が必要）');
  }
  return subtle.digest('SHA-256', buffer);
}

/** @param {unknown} v @returns {string} */
function toHex(v) {
  const u8 = v instanceof Uint8Array ? v : new Uint8Array(/** @type {ArrayBuffer} */ (v));
  let s = '';
  for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
  return s;
}

/**
 * SHA-256 を計算して sha256:<小文字64桁> を返す。計算できなければ SHA256_UNAVAILABLE（size: へ切り替えない）。
 * @param {Sha256Function} sha256 @param {ArrayBuffer} buffer @returns {Promise<string>}
 */
async function fingerprint(sha256, buffer) {
  if (typeof sha256 !== 'function') throw new MediaIndexError('SHA256_UNAVAILABLE', 'SHA-256 を計算する関数が渡されていない');
  let out;
  try {
    out = await sha256(buffer);
  } catch (e) {
    if (e instanceof MediaIndexError && e.code === 'SHA256_UNAVAILABLE') throw e;
    throw new MediaIndexError('SHA256_UNAVAILABLE', 'SHA-256 の計算に失敗: ' + (e && /** @type {any} */ (e).message ? /** @type {any} */ (e).message : String(e)));
  }
  let hex = null;
  if (typeof out === 'string') hex = out;
  else if (out instanceof ArrayBuffer || out instanceof Uint8Array) hex = toHex(out);
  if (hex === null || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new MediaIndexError('SHA256_UNAVAILABLE', 'SHA-256 の計算結果が64桁の16進ではない');
  }
  return 'sha256:' + hex.toLowerCase();
}

/** @param {bigint} v @param {string} where */
function requireSafe(v, where) {
  if (!isSafeBig(v)) throw new MediaIndexError('UNSAFE_INTEGER', where + ' = ' + v.toString() + ' は Number の安全な整数の範囲外（丸めずに停止）', { where, value: v.toString() });
}

/** @param {string} what @param {unknown} direct @param {unknown} mp4box */
function mismatch(what, direct, mp4box) {
  return new MediaIndexError('PARSER_MISMATCH', what + ' が直接読み取り（' + String(direct) + '）と MP4Box.js（' + String(mp4box) + '）で違う', { what, direct: String(direct), mp4box: String(mp4box) });
}

/**
 * 時刻表を作る。
 * @param {{buffer: ArrayBuffer, assetId: string, streamId: string, sha256: Sha256Function}} input
 * @param {{readWithMp4Box?: typeof readWithMp4Box}} [testHooks] 自動テストで MP4Box.js の結果を差し替えるためだけに使う（通常は渡さない）
 * @returns {Promise<{index: VideoMediaIndex, diagnostics: Record<string, unknown>}>}
 *   index は Media Index v1 の映像用 sidecar の論理内容（JSON にできる）。diagnostics は sidecar に入れない参考情報。
 */
export async function buildVideoIndex(input, testHooks) {
  if (!input || typeof input !== 'object') throw new MediaIndexError('INPUT_INVALID', '入力がない');
  const { buffer, assetId, streamId, sha256 } = input;
  if (!(buffer instanceof ArrayBuffer)) throw new MediaIndexError('INPUT_INVALID', 'buffer は ArrayBuffer');
  if (typeof assetId !== 'string' || assetId === '') throw new MediaIndexError('INPUT_INVALID', 'assetId は空でない文字列');
  if (typeof streamId !== 'string' || streamId === '') throw new MediaIndexError('INPUT_INVALID', 'streamId は空でない文字列');
  if (typeof sha256 !== 'function') throw new MediaIndexError('SHA256_UNAVAILABLE', 'SHA-256 を計算する関数が渡されていない');
  if (buffer.byteLength > MAX_INPUT_BYTES) {
    throw new MediaIndexError('FILE_TOO_LARGE', 'ファイルが ' + MAX_INPUT_BYTES + ' バイト（暫定の上限）を超えている（' + buffer.byteLength + ' バイト）', { sizeBytes: buffer.byteLength, limitBytes: MAX_INPUT_BYTES });
  }

  return assembleVideoIndex({ buffer, assetId, streamId, getFingerprint: () => fingerprint(sha256, buffer) }, testHooks);
}

/**
 * バイト列（MP4 全体、または ftyp と moov だけをつないだもの）から時刻表を組み立てる（VS-01e-2a で buildVideoIndex の後半を切り出した。中身は変えていない）。
 * 入口の検査（assetId など）と、ファイル全体の SHA-256 の計算（getFingerprint）は呼び出し側が行う。
 * @param {{buffer: ArrayBuffer, assetId: string, streamId: string, getFingerprint: () => Promise<string>,
 *   topLevel?: {moovCount: number, hasMoof: boolean}, fileSizeBytes?: number}} input
 *   fileSizeBytes: buffer が ftyp と moov だけのときの、元のファイルの大きさ（ありえないコマ数を断るのに使う）
 *   topLevel: buffer が ftyp と moov だけのとき、元のファイルの最上位にあった moov の数と moof の有無（buffer からは見えないため）
 * @param {{readWithMp4Box?: typeof readWithMp4Box}} [testHooks]
 * @returns {Promise<{index: VideoMediaIndex, diagnostics: Record<string, unknown>}>}
 */
export async function assembleVideoIndex(input, testHooks) {
  const { buffer, assetId, streamId } = input;

  // ---- 1. 直接読み取り（形式の判定と mvhd・mdhd・elst の BigInt 値） ----
  const direct = readMp4Direct(buffer);
  if (input.topLevel) { direct.moovCount = input.topLevel.moovCount; direct.hasMoof = direct.hasMoof || input.topLevel.hasMoof; }
  if (!direct.ftyp || !direct.hasMoov) throw new MediaIndexError('NOT_MP4', 'ftyp と moov がそろっていない（MP4 ではない）', { hasFtyp: !!direct.ftyp, hasMoov: direct.hasMoov });
  if (direct.moovCount > 1) throw new MediaIndexError('MALFORMED_MP4', 'moov が複数ある');
  if (direct.hasMoof || direct.hasMvex) throw new MediaIndexError('FRAGMENTED_MP4', '断片化 MP4（moof / mvex）は未対応', { hasMoof: direct.hasMoof, hasMvex: direct.hasMvex });
  if (!direct.mvhd) throw new MediaIndexError('MALFORMED_MP4', 'mvhd がない');
  const videoTracks = direct.tracks.filter(t => t.handler === 'vide');
  if (videoTracks.length === 0) throw new MediaIndexError('NO_VIDEO_TRACK', '映像トラックがない');
  if (videoTracks.length > 1) throw new MediaIndexError('MULTIPLE_VIDEO_TRACKS', '映像トラックが ' + videoTracks.length + ' 本ある（1本だけに対応）', { count: videoTracks.length });
  const dtrack = videoTracks[0];
  if (!dtrack.mdhd) throw new MediaIndexError('MALFORMED_MP4', '映像トラックに mdhd がない');
  if (dtrack.elstCount > 1) throw new MediaIndexError('UNSUPPORTED_EDIT_LIST', 'elst が複数ある', { reasons: ['elst ボックスが ' + dtrack.elstCount + ' 個'] });
  requireSafe(direct.mvhd.duration, 'mvhd.duration');
  requireSafe(dtrack.mdhd.duration, 'mdhd.duration');
  if (dtrack.elst) {
    dtrack.elst.entries.forEach((e, i) => {
      requireSafe(e.segmentDuration, 'elst[' + i + '].segment_duration');
      requireSafe(e.mediaTime, 'elst[' + i + '].media_time');
    });
  }
  const Tm = direct.mvhd.timescale, Tt = dtrack.mdhd.timescale;
  if (Tm <= 0n) throw new MediaIndexError('MALFORMED_MP4', 'mvhd.timescale が 0');
  if (Tt <= 0n) throw new MediaIndexError('MALFORMED_MP4', 'mdhd.timescale が 0');

  // ---- 2. MP4Box.js 2.6.0 ----
  // MP4Box.js は、コマの数だけ配列を作る。数を書き換えた小さいファイルでページが落ちないように、渡す前に調べ、映像のほかの表は見せない
  const guarded = guardForMp4Box(buffer, input.fileSizeBytes ?? buffer.byteLength);
  const mp4 = (testHooks && testHooks.readWithMp4Box ? testHooks.readWithMp4Box : readWithMp4Box)(guarded);
  if (mp4.isFragmented) throw new MediaIndexError('FRAGMENTED_MP4', 'MP4Box.js が断片化 MP4 と判定した');
  if (mp4.videoTrackIds.length !== 1) throw mismatch('映像トラックの数', videoTracks.length, mp4.videoTrackIds.length);
  const v = /** @type {import('./mp4box-reader.js').Mp4BoxVideoTrack} */ (mp4.video);
  if (v.id !== dtrack.trackId) throw mismatch('映像トラックの track_id', dtrack.trackId, v.id);
  if (v.sampleEntryTypes.length > 1) throw new MediaIndexError('MULTIPLE_SAMPLE_DESCRIPTIONS', 'サンプル記述（stsd）が ' + v.sampleEntryTypes.length + ' 個ある（1つだけに対応）', { types: v.sampleEntryTypes });
  const isH264 = H264_ENTRY_TYPES.has(v.sampleEntryTypes[0]);
  // D-075: サンプル記述の直接の読み取りは、新しく開ける動画（MOV・HEVC）でだけ使う。H.264 の MP4 は、今までと同じ値だけを使う
  const format = !isH264 || direct.ftyp.majorBrand === 'qt  ' ? readVideoFormat(buffer) : null;
  if (isH264 && (!v.hasAvcC || v.spsList.length === 0)) {
    throw new MediaIndexError('NOT_H264', 'H.264（avc1〜avc4 と avcC・SPS）ではない', { sampleEntryType: v.sampleEntryTypes[0] || null, hasAvcC: v.hasAvcC, spsCount: v.spsList.length });
  }
  if (!isH264) {
    const why = hevcRefusal(format);
    if (why) throw new MediaIndexError(/** @type {any} */ (why), HEVC_REFUSALS[why], { sampleEntryType: v.sampleEntryTypes[0] || null });
  }
  const hvcC = isH264 || !format ? null : parseHvcC(format.hvcC);
  // 画素が正方形でない動画は断る。MP4 では大きさの食い違いで分かる（app/project の SIZE_MISMATCH）が、MOV では tkhd に伸ばす前の大きさが書かれることがあり、分からない
  if (format && (!format.squarePixels || (hvcC ? hvcC.spsList.map(parseHevcSps) : v.spsList.map(parseSps)).some(s => s.squarePixels === false))) {
    throw new MediaIndexError('SIZE_MISMATCH', '画素が正方形でない');
  }

  // ---- 3. 直接読み取りと MP4Box.js の照合（mvhd・mdhd・elst） ----
  if (!mp4.movie) throw mismatch('mvhd の有無', 'あり', 'なし');
  if (BigInt(mp4.movie.timescale) !== Tm) throw mismatch('mvhd.timescale', Tm, mp4.movie.timescale);
  if (!Number.isSafeInteger(mp4.movie.duration) || BigInt(mp4.movie.duration) !== direct.mvhd.duration) throw mismatch('mvhd.duration', direct.mvhd.duration, mp4.movie.duration);
  if (BigInt(v.mdhd.timescale) !== Tt) throw mismatch('mdhd.timescale', Tt, v.mdhd.timescale);
  if (!Number.isSafeInteger(v.mdhd.duration) || BigInt(v.mdhd.duration) !== dtrack.mdhd.duration) throw mismatch('mdhd.duration', dtrack.mdhd.duration, v.mdhd.duration);
  const delst = dtrack.elst, melst = v.elst;
  if (!!delst !== !!melst) throw mismatch('elst の有無', !!delst, !!melst);
  if (delst && melst) {
    if (delst.version !== melst.version) throw mismatch('elst.version', delst.version, melst.version);
    if (delst.entries.length !== melst.entries.length) throw mismatch('elst の項目数', delst.entries.length, melst.entries.length);
    delst.entries.forEach((d, i) => {
      const m = melst.entries[i];
      if (!Number.isSafeInteger(m.segment_duration) || BigInt(m.segment_duration) !== d.segmentDuration) throw mismatch('elst[' + i + '].segment_duration', d.segmentDuration, m.segment_duration);
      if (!Number.isSafeInteger(m.media_time) || BigInt(m.media_time) !== d.mediaTime) throw mismatch('elst[' + i + '].media_time', d.mediaTime, m.media_time);
      if (m.media_rate_integer !== d.mediaRateInteger) throw mismatch('elst[' + i + '].media_rate_integer', d.mediaRateInteger, m.media_rate_integer);
      if (m.media_rate_fraction !== d.mediaRateFraction) throw mismatch('elst[' + i + '].media_rate_fraction', d.mediaRateFraction, m.media_rate_fraction);
    });
  }

  // ---- 4. サンプル（復号順）。dts・cts は MP4Box.js、duration は stts ----
  const n = v.samples.length;
  if (n === 0) throw new MediaIndexError('NO_SAMPLES', 'サンプルが 0 個');
  if (!v.stts) throw new MediaIndexError('SAMPLE_TABLE_INCONSISTENT', 'stts がない');
  /** @type {bigint[]} */
  const durs = [];
  for (let r = 0; r < v.stts.sampleCounts.length; r++) {
    const delta = safeNumberToBig(v.stts.sampleDeltas[r], 'stts[' + r + '].sample_delta');
    for (let k = 0; k < v.stts.sampleCounts[r]; k++) {
      durs.push(delta);
      if (durs.length > n) break;
    }
    if (durs.length > n) break;
  }
  if (durs.length !== n) throw new MediaIndexError('SAMPLE_TABLE_INCONSISTENT', 'stts のサンプル数と全サンプル数が違う', { stts: durs.length, samples: n });
  /** @type {{i: number, dts: bigint, pts: bigint, dur: bigint, sync: boolean}[]} */
  const S = [];
  let expectDts = 0n;
  for (let i = 0; i < n; i++) {
    const s = v.samples[i];
    if (s.timescale !== Number(Tt)) throw mismatch('sample[' + i + '].timescale', Tt, s.timescale);
    const dts = safeNumberToBig(s.dts, 'sample[' + i + '].dts');
    const pts = safeNumberToBig(s.cts, 'sample[' + i + '].cts');
    const mp4dur = safeNumberToBig(s.duration, 'sample[' + i + '].duration');
    if (dts !== expectDts) throw mismatch('sample[' + i + '].dts（stts の合計）', expectDts, s.dts);
    // 最後のサンプルの duration は MP4Box.js が mdhd.duration − dts から作るため照合しない（stts の値を使う）。
    if (i < n - 1 && mp4dur !== durs[i]) throw mismatch('sample[' + i + '].duration（stts）', durs[i], s.duration);
    S.push({ i, dts, pts, dur: durs[i], sync: !!s.is_sync });
    expectDts = dts + durs[i];
    requireSafe(expectDts, 'sample[' + i + '].dts + duration');
    requireSafe(pts + durs[i], 'sample[' + i + '].pts + duration');
  }
  let minPts = S[0].pts, maxEnd = S[0].pts + S[0].dur;
  for (const s of S) { if (s.pts < minPts) minPts = s.pts; if (s.pts + s.dur > maxEnd) maxEnd = s.pts + s.dur; }

  // ---- 5. 編集リスト → presentation segment（1つ） ----
  /** @type {{originKind: 'container-origin'|'edit-list', start: bigint, endNum: bigint, endDen: bigint, kind: string}} */
  let seg;
  if (!delst || delst.entries.length === 0) {
    seg = { originKind: 'container-origin', start: minPts, endNum: maxEnd, endDen: 1n, kind: delst ? 'elst-empty' : 'none' };
  } else {
    const ents = delst.entries;
    const reasons = [];
    let k = 0;
    if (ents[0].mediaTime === -1n) {
      k = 1;
      if (ents[0].mediaRateInteger !== 1 || ents[0].mediaRateFraction !== 0) reasons.push('先頭の空編集の media_rate が 1 でない');
    }
    const rest = ents.slice(k);
    if (rest.length !== 1) reasons.push('空編集を除いた項目が ' + rest.length + ' 個（1個だけに対応）');
    const e = rest[0];
    if (e) {
      if (e.mediaTime < 0n) reasons.push('通常編集の media_time が負（' + e.mediaTime + '）');
      if (e.mediaRateInteger !== 1 || e.mediaRateFraction !== 0) reasons.push('等速でない（media_rate_integer ' + e.mediaRateInteger + '、media_rate_fraction ' + e.mediaRateFraction + '）');
      if (e.segmentDuration === 0n) reasons.push('segment_duration が 0');
      if (e.mediaTime >= 0n && e.mediaTime < minPts) reasons.push('media_time（' + e.mediaTime + '）が最初に表示されるサンプルの pts（' + minPts + '）より前（segment の始まりにコマが無い）');
    }
    if (reasons.length) {
      throw new MediaIndexError('UNSUPPORTED_EDIT_LIST', 'この編集リストの形は未対応: ' + reasons.join(' / '), {
        reasons, version: delst.version,
        entries: ents.map(x => ({ segmentDuration: x.segmentDuration.toString(), mediaTime: x.mediaTime.toString(), mediaRateInteger: x.mediaRateInteger, mediaRateFraction: x.mediaRateFraction }))
      });
    }
    const ee = /** @type {import('./mp4-direct-reader.js').DirectElstEntry} */ (e);
    // 終点（media の tick）= media_time + segment_duration × Tt / Tm（整数にならないことがある）
    seg = { originKind: 'edit-list', start: ee.mediaTime, endNum: ee.mediaTime * Tm + ee.segmentDuration * Tt, endDen: Tm, kind: k === 1 ? 'leading-empty+single' : 'single' };
  }
  let endTicksCeil = ceilDiv(seg.endNum, seg.endDen);
  requireSafe(endTicksCeil, 'segment の終点（tick）');

  // ---- 6. 全サンプルがちょうど1つの segment に入るか（半開区間。整数の pts では pts < 正確な終点 ⇔ pts < 切り上げた終点） ----
  const outside = S.filter(s => !(s.pts >= seg.start && s.pts * seg.endDen < seg.endNum));
  let shown = S;
  /** 区間の始まりにかかるコマ（始まりより前に出て、始まりの時刻にまだ見えているもの）。無ければ null @type {(typeof S)[number]|null} */
  let straddler = null;
  if (outside.length) {
    // D-074: 外のコマは見せない。ただし、始まりの時刻ちょうどに始まるコマが無ければ、その直前のコマが始まりの時刻に見えている
    if (!S.some(s => s.pts === seg.start)) for (const s of S) if (s.pts < seg.start && (!straddler || s.pts > straddler.pts)) straddler = s;
    const hide = new Set(outside);
    if (straddler) hide.delete(straddler);
    shown = S.filter(s => !hide.has(s));
    if (!shown.length || (shown.length === 1 && straddler && straddler.pts + straddler.dur <= seg.start)) {
      throw new MediaIndexError('SAMPLE_OUTSIDE_SEGMENT', '見せる範囲の中に、見せるコマが 1 つも無い', { count: outside.length, firstSampleIndex: outside[0].i, ptsTicks: outside[0].pts.toString() });
    }
    // 見せるコマの最初がキーフレームでなくてもよいのは、その前のコマ（ファイルの先頭のキーフレームから）で解読できるときだけ
    if (!S[0].sync) throw new MediaIndexError('INDEX_INVALID', 'ファイルの最初のコマがキーフレームでない');
  }

  // ---- 7. 表示順・正規化時刻（原点 = segment の始まり。区間の外にコマが無い動画では、最初に表示されるサンプルと同じ） ----
  const disp = shown.slice().sort((a, b) => (a.pts < b.pts ? -1 : a.pts > b.pts ? 1 : a.i - b.i));
  const origin = seg.start;
  const tb = { num: 1n, den: Tt };
  /** @type {Map<number, {disp: number, us: bigint, endUs: bigint}>} */
  const norm = new Map();
  let slipped = false; // 丸めによる重なりが 1 つでもあったか（D-067）
  // D-083: 1 段目（D-067）で全部の重なりが収まる動画は、1 段目だけを使う（今開ける動画の時刻表を変えないため）
  const slipRule = disp.every((s, k) => { const over = k ? disp[k - 1].pts + disp[k - 1].dur - s.pts : 0n; return over <= 0n || isRoundingSlip(over, disp[k - 1].dur); }) ? isRoundingSlip : isMillisecondSlip(Tt);
  for (let k = 0; k < disp.length; k++) {
    const s = disp[k];
    if (k > 0) {
      const a = disp[k - 1];
      if (a.pts === s.pts) throw new MediaIndexError('DUPLICATE_PTS', '表示時刻（pts）が重複している', { sampleIndexA: a.i, sampleIndexB: s.i, ptsTicks: s.pts.toString() });
      const over = a.pts + a.dur - s.pts;
      if (over > 0n && slipRule(over, a.dur)) slipped = true;
      else if (over > 0n) throw new MediaIndexError('SAMPLE_OVERLAP', 'コマが次のコマと重なっている', { sampleIndex: a.i, endTicks: (a.pts + a.dur).toString(), nextPtsTicks: s.pts.toString() });
    }
    const us = s === straddler ? 0n : ticksToUs(s.pts - origin, tb); // 始まりにかかるコマは、始まりの時刻から見せる
    // 始まりにかかるコマの書かれた終わりが始まりより前なら（丸めの隙間など）、次のコマまで見えている
    const endUs = ticksToUs((s === straddler && s.pts + s.dur <= origin ? disp[k + 1].pts : s.pts + s.dur) - origin, tb);
    if (k > 0 && us <= /** @type {{us: bigint}} */ (norm.get(disp[k - 1].i)).us) {
      throw new MediaIndexError('DUPLICATE_PTS', 'マイクロ秒に丸めた表示時刻が重複している', { sampleIndexA: disp[k - 1].i, sampleIndexB: s.i, normalizedPtsUs: us.toString() });
    }
    norm.set(s.i, { disp: k, us, endUs });
  }
  if (slipped) {
    // D-067: 丸めのずれ（重なりと、同じ大きさまでの隙間）は、コマの終わりを次のコマの始まりとみなす。durationTicks は書かれた値のまま。
    for (let k = 1; k < disp.length; k++) {
      const a = disp[k - 1], gap = disp[k].pts - (a.pts + a.dur);
      if (slipRule(gap < 0n ? -gap : gap, a.dur)) /** @type {{endUs: bigint}} */ (norm.get(a.i)).endUs = /** @type {{us: bigint}} */ (norm.get(disp[k].i)).us;
    }
    if (seg.originKind === 'container-origin') {
      // 全体の終わりは最後に表示するコマの終わり（途中のコマの、書かれた終わりの方が後ろのことがあるため）
      const last = disp[disp.length - 1];
      seg.endNum = last.pts + last.dur;
      endTicksCeil = seg.endNum;
    }
  }
  const segmentEndUs = ticksToUs(seg.endNum - origin * seg.endDen, tb, seg.endDen);
  if (outside.some(s => s.pts > seg.start)) {
    // D-074: 次のコマが範囲の外にあるなら、最後のコマは範囲の終わりまで見えている（書かれた長さが、次のコマまでの間より短いことがある）
    const last = /** @type {{endUs: bigint}} */ (norm.get(disp[disp.length - 1].i));
    if (last.endUs < segmentEndUs) last.endUs = segmentEndUs;
  }
  /** @type {PresentationSegment} */
  const segment = {
    segmentIndex: 0,
    sourcePtsStartTicks: seg.start.toString(),
    sourcePtsEndTicks: endTicksCeil.toString(),
    normalizedStartUs: toSafeNumber(ticksToUs(seg.start - origin, tb), 'segment.normalizedStartUs'),
    normalizedEndUs: toSafeNumber(segmentEndUs, 'segment.normalizedEndUs'),
    originKind: seg.originKind
  };
  /** @type {VideoSampleEntry[]} */
  const samples = shown.map((s, position) => {
    const m = /** @type {{disp: number, us: bigint, endUs: bigint}} */ (norm.get(s.i));
    return {
      sampleIndex: s.i,
      decodeOrderIndex: position,
      displayOrderIndex: m.disp,
      ptsTicks: s.pts.toString(),
      dtsTicks: s.dts.toString(),
      durationTicks: s.dur.toString(),
      normalizedPtsUs: toSafeNumber(m.us, 'sample[' + s.i + '].normalizedPtsUs'),
      normalizedDurationUs: toSafeNumber(m.endUs - m.us, 'sample[' + s.i + '].normalizedDurationUs'),
      isSyncSample: s.sync
    };
  });

  // ---- 8. 色 ----
  const color = !format ? analyzeColor(v.colr, v.spsList) : hvcC ? analyzeColor(format.colr, hvcC.spsList, { nclc: true, parse: parseHevcSps }) : analyzeColor(format.colr, v.spsList, { nclc: true });

  // ---- 9. 指紋（SHA-256）と組み立て ----
  const assetFingerprint = await input.getFingerprint();
  /** @type {VideoMediaIndex} */
  const index = {
    indexVersion: 1,
    assetId,
    streamId,
    streamKind: 'video',
    streamIndex: dtrack.position,
    assetFingerprint,
    parserId: isH264 ? PARSER_ID : PARSER_ID_HEVC,
    parserVersion: PARSER_VERSION,
    codec: v.codec,
    timeBase: { num: 1, den: Number(Tt) },
    durationUs: segment.normalizedEndUs,
    colorMetadata: color.colorMetadata,
    colorDecision: color.colorDecision,
    presentationSegments: [segment],
    samples
  };

  // ---- 10. 独立した検査（組み立ての誤りを見逃さないため） ----
  const check = validateVideoIndex(index);
  if (!check.valid) {
    throw new MediaIndexError('INDEX_INVALID', '組み立てた時刻表が検査に通らない: ' + check.errors.map(e => e.code).join(', '), { errors: check.errors });
  }
  return {
    index,
    diagnostics: {
      // sidecar には入れない参考情報（ファイル名・パス・動画の中身は含まない）
      codedWidth: v.width, codedHeight: v.height,
      editList: { kind: seg.kind, version: delst ? delst.version : null, segmentEndExactTicks: { num: seg.endNum.toString(), den: seg.endDen.toString() } },
      lastSampleInDecodeOrderDuration: { stts: S[n - 1].dur.toString(), mp4box: String(v.samples[n - 1].duration) },
      color: color.evidence,
      gaps: check.gaps,
      // D-074: 見せないコマがある動画だけに付く。数と、区間の始まりがコマの途中かだけ
      ...(outside.length ? { hiddenSamples: { count: S.length - shown.length, startsInsideFrame: straddler !== null } } : {}),
      tail: check.tail,
      mp4boxWarnings: mp4.warnings.slice(0, 50),
      // VS-01b で追加（時刻表の内容と parserVersion は変えない）: 向き（tkhd の行列）、tkhd の幅・高さ（16.16 のまま）、音声トラックの数
      orientation: orientationFromMatrices(dtrack.matrix, direct.mvhdMatrix),
      trackHeaderSize: { widthFixed16: dtrack.widthFixed, heightFixed16: dtrack.heightFixed },
      audioTrackCount: direct.tracks.filter(t => t.handler === 'soun').length
    }
  };
}
