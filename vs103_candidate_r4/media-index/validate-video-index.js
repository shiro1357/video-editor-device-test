// Media Index v1 の映像用の時刻表を検査する。組み立て（build-video-index.js）とは別に、時刻表の値だけから計算し直して確かめる。
// JSON から読み戻したものもそのまま検査できる（BigInt を含まない形）。
// コマの間のすき間はエラーにせず gaps に入れて返す（仕様 §3.3・§4。詰めたり埋めたりしない）。

import { isDecimalIntString, roundHalfEven } from './rational-time.js';

/**
 * @typedef {{code: string, path: string, message: string}} ValidationIssue
 * @typedef {{segmentIndex: number, afterSampleIndex: number, beforeSampleIndex: number, startTicks: string, endTicks: string, startUs: number, endUs: number}} GapRecord
 * @typedef {{lastSampleIndex: number, lastSampleEndUs: number, segmentEndUs: number, relation: 'equal'|'ends-before-segment-end'|'extends-beyond-segment-end'}} TailRecord
 * @typedef {{valid: boolean, errors: ValidationIssue[], warnings: ValidationIssue[], gaps: GapRecord[], tail: TailRecord|null}} ValidationResult
 */

const HEADER_KEYS = ['indexVersion', 'assetId', 'streamId', 'streamKind', 'streamIndex', 'assetFingerprint', 'parserId', 'parserVersion',
  'codec', 'timeBase', 'durationUs', 'colorMetadata', 'colorDecision', 'presentationSegments', 'samples'];
const COLOR_METADATA_KEYS = ['primaries', 'transfer', 'matrix', 'range', 'bitDepth', 'sourceMetadataPresent'];
const COLOR_DECISION_KEYS = ['decision', 'primaries', 'transfer', 'matrix', 'range'];
const COLOR_DECISION_OPTIONAL = ['overrideNote'];
const SEGMENT_KEYS = ['segmentIndex', 'sourcePtsStartTicks', 'sourcePtsEndTicks', 'normalizedStartUs', 'normalizedEndUs', 'originKind'];
const SAMPLE_KEYS = ['sampleIndex', 'decodeOrderIndex', 'displayOrderIndex', 'ptsTicks', 'dtsTicks', 'durationTicks', 'normalizedPtsUs', 'normalizedDurationUs', 'isSyncSample'];
const SAMPLE_OPTIONAL = ['packetIndex'];
const US = 1000000n;
/** D-067: 丸めによるずれとみなす上限（目盛りの数・コマの長さの何分の 1 か）。組み立て側とは別に書く（作る側の間違いを見つけるため）。 */
const SLIP_MAX_TICKS = 2n, SLIP_LENGTH_PARTS = 4n, SLIP_MS_PER_SECOND = 1000n;

/** @param {unknown} v */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const isNonNegInt = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** @param {unknown} v */
const isPosInt = v => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
/** @param {unknown} v */
const isSafeInt = v => typeof v === 'number' && Number.isSafeInteger(v);
/** @param {unknown} v */
const isNonEmptyStr = v => typeof v === 'string' && v.length > 0;

/**
 * 時刻表を検査する。
 * @param {unknown} index
 * @returns {ValidationResult}
 */
export function validateVideoIndex(index) {
  /** @type {ValidationIssue[]} */
  const errors = [];
  /** @type {ValidationIssue[]} */
  const warnings = [];
  /** @type {GapRecord[]} */
  const gaps = [];
  /** @type {TailRecord|null} */
  let tail = null;
  /** @param {string} code @param {string} path @param {string} message */
  const err = (code, path, message) => { if (errors.length < 1000) errors.push({ code, path, message }); };
  const done = () => ({ valid: errors.length === 0, errors, warnings, gaps, tail });

  /** @param {Record<string, unknown>} obj @param {string[]} req @param {string[]} opt @param {string} path */
  const checkKeys = (obj, req, opt, path) => {
    for (const k of req) if (!(k in obj)) err('MISSING_FIELD', path + '.' + k, k + ' がない');
    for (const k of Object.keys(obj)) if (!req.includes(k) && !opt.includes(k)) err('UNKNOWN_FIELD', path + '.' + k, '仕様に無い項目 ' + k);
  };

  if (!isObj(index)) { err('HEADER_INVALID', '$', '時刻表がオブジェクトでない'); return done(); }
  const ix = /** @type {Record<string, any>} */ (index);
  checkKeys(ix, HEADER_KEYS, [], '$');

  // ---- §2 見出し ----
  if (ix.indexVersion !== 1) err('HEADER_INVALID', '$.indexVersion', 'indexVersion は 1');
  if (!isNonEmptyStr(ix.assetId)) err('HEADER_INVALID', '$.assetId', 'assetId は空でない文字列');
  if (!isNonEmptyStr(ix.streamId)) err('HEADER_INVALID', '$.streamId', 'streamId は空でない文字列');
  if (ix.streamKind !== 'video') err('HEADER_INVALID', '$.streamKind', 'streamKind は video');
  if (!isNonNegInt(ix.streamIndex)) err('HEADER_INVALID', '$.streamIndex', 'streamIndex は0以上の整数');
  if (typeof ix.assetFingerprint !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(ix.assetFingerprint)) err('FINGERPRINT_INVALID', '$.assetFingerprint', 'assetFingerprint は sha256:<小文字64桁>');
  if (!isNonEmptyStr(ix.parserId)) err('HEADER_INVALID', '$.parserId', 'parserId は空でない文字列');
  if (!isNonEmptyStr(ix.parserVersion)) err('HEADER_INVALID', '$.parserVersion', 'parserVersion は空でない文字列');
  if (!isNonEmptyStr(ix.codec)) err('HEADER_INVALID', '$.codec', 'codec は空でない文字列');
  let tbNum = 0n, tbDen = 0n;
  if (!isObj(ix.timeBase)) err('TIMEBASE_INVALID', '$.timeBase', 'timeBase がない');
  else {
    checkKeys(ix.timeBase, ['num', 'den'], [], '$.timeBase');
    if (!isPosInt(ix.timeBase.num) || !isPosInt(ix.timeBase.den)) err('TIMEBASE_INVALID', '$.timeBase', 'timeBase の num・den は正の整数');
    else { tbNum = BigInt(ix.timeBase.num); tbDen = BigInt(ix.timeBase.den); }
  }
  if (!isPosInt(ix.durationUs)) err('HEADER_INVALID', '$.durationUs', 'durationUs は正の安全な整数');

  // ---- §3 色 ----
  const cm = ix.colorMetadata, cd = ix.colorDecision;
  if (!isObj(cm)) err('COLOR_INVALID', '$.colorMetadata', 'colorMetadata がない');
  else {
    checkKeys(cm, COLOR_METADATA_KEYS, [], '$.colorMetadata');
    for (const k of ['primaries', 'transfer', 'matrix']) if (!isNonEmptyStr(cm[k])) err('COLOR_INVALID', '$.colorMetadata.' + k, k + ' は文字列（不明なら unknown）');
    if (!['limited', 'full', 'unknown'].includes(cm.range)) err('COLOR_INVALID', '$.colorMetadata.range', 'range は limited / full / unknown');
    if (!(cm.bitDepth === null || isPosInt(cm.bitDepth))) err('COLOR_INVALID', '$.colorMetadata.bitDepth', 'bitDepth は正の整数か null');
    if (typeof cm.sourceMetadataPresent !== 'boolean') err('COLOR_INVALID', '$.colorMetadata.sourceMetadataPresent', 'sourceMetadataPresent は真偽値');
  }
  if (!isObj(cd)) err('COLOR_INVALID', '$.colorDecision', 'colorDecision がない');
  else {
    checkKeys(cd, COLOR_DECISION_KEYS, COLOR_DECISION_OPTIONAL, '$.colorDecision');
    if (!['metadata-confirmed', 'user-assigned', 'unresolved'].includes(cd.decision)) err('COLOR_INVALID', '$.colorDecision.decision', 'decision は metadata-confirmed / user-assigned / unresolved');
    for (const k of ['primaries', 'transfer', 'matrix']) if (!isNonEmptyStr(cd[k])) err('COLOR_INVALID', '$.colorDecision.' + k, k + ' は文字列');
    if (!['limited', 'full', 'unknown'].includes(cd.range)) err('COLOR_INVALID', '$.colorDecision.range', 'range は limited / full / unknown');
    if ('overrideNote' in cd && typeof cd.overrideNote !== 'string') err('COLOR_INVALID', '$.colorDecision.overrideNote', 'overrideNote は文字列');
    if (cd.decision === 'metadata-confirmed') {
      for (const k of ['primaries', 'transfer', 'matrix', 'range']) {
        if (cd[k] === 'unknown') err('COLOR_INVALID', '$.colorDecision.' + k, 'metadata-confirmed なのに ' + k + ' が unknown');
        if (isObj(cm) && cd[k] !== cm[k]) err('COLOR_INVALID', '$.colorDecision.' + k, 'metadata-confirmed なのに colorMetadata と違う');
      }
      if (isObj(cm) && cm.bitDepth === null) err('COLOR_INVALID', '$.colorMetadata.bitDepth', 'metadata-confirmed なのにビット深度が不明');
    }
  }

  // ---- §3.2 presentation segments ----
  if (!Array.isArray(ix.presentationSegments) || ix.presentationSegments.length === 0) { err('SEGMENT_INVALID', '$.presentationSegments', 'presentationSegments が空'); return done(); }
  if (!Array.isArray(ix.samples) || ix.samples.length === 0) { err('SAMPLE_FIELD_INVALID', '$.samples', 'samples が空'); return done(); }
  if (tbDen === 0n) return done();
  /** @type {{start: bigint, end: bigint, nStart: number, nEnd: number}[]} */
  const segs = [];
  ix.presentationSegments.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
    const p = '$.presentationSegments[' + i + ']';
    if (!isObj(s)) { err('SEGMENT_INVALID', p, 'オブジェクトでない'); return; }
    checkKeys(s, SEGMENT_KEYS, [], p);
    if (s.segmentIndex !== i) err('SEGMENT_INVALID', p + '.segmentIndex', 'segmentIndex が並び順と違う');
    if (!isDecimalIntString(s.sourcePtsStartTicks) || !isDecimalIntString(s.sourcePtsEndTicks)) { err('SEGMENT_INVALID', p, 'sourcePts*Ticks は10進整数の文字列'); return; }
    if (!isSafeInt(s.normalizedStartUs) || !isSafeInt(s.normalizedEndUs)) { err('SEGMENT_INVALID', p, 'normalized*Us は安全な整数'); return; }
    if (!['container-origin', 'edit-list'].includes(s.originKind)) err('SEGMENT_INVALID', p + '.originKind', 'originKind は container-origin / edit-list');
    const start = BigInt(s.sourcePtsStartTicks), end = BigInt(s.sourcePtsEndTicks);
    if (start >= end) err('SEGMENT_INVALID', p, 'sourcePtsStartTicks < sourcePtsEndTicks でない');
    if (s.normalizedStartUs < 0 || s.normalizedStartUs >= s.normalizedEndUs) err('SEGMENT_INVALID', p, '0 <= normalizedStartUs < normalizedEndUs でない');
    // 終点の tick は切り上げた整数のことがある。正確な終点は (end-1, end] にあるので、その丸めの範囲に入るか確かめる。
    const hi = BigInt(s.normalizedStartUs) + roundHalfEven((end - start) * tbNum * US, tbDen);
    const lo = BigInt(s.normalizedStartUs) + roundHalfEven((end - 1n - start) * tbNum * US, tbDen);
    if (BigInt(s.normalizedEndUs) > hi || BigInt(s.normalizedEndUs) < lo) err('NORMALIZED_TIME_MISMATCH', p + '.normalizedEndUs', 'normalizedEndUs が sourcePtsEndTicks から計算した範囲 [' + lo + ', ' + hi + '] に入らない');
    segs.push({ start, end, nStart: s.normalizedStartUs, nEnd: s.normalizedEndUs });
  });
  if (segs.length !== ix.presentationSegments.length) return done();
  for (let i = 1; i < segs.length; i++) {
    if (segs[i].nStart < segs[i - 1].nEnd) err('SEGMENT_INVALID', '$.presentationSegments[' + i + ']', '前の segment と正規化時刻が重なる／順序が逆');
  }
  if (isSafeInt(ix.durationUs) && ix.durationUs !== segs[segs.length - 1].nEnd) err('DURATION_MISMATCH', '$.durationUs', 'durationUs が最後の segment の normalizedEndUs と違う');

  // ---- §4 サンプル（配列は復号順） ----
  const n = ix.samples.length;
  /** @type {{i: number, sampleIndex: number, disp: number, pts: bigint, dts: bigint, dur: bigint, us: number, durUs: number, sync: boolean, seg: number, expUs: bigint, expEndUs: bigint}[]} */
  const S = [];
  const seenSampleIndex = new Set();
  const dispSlots = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const s = ix.samples[i];
    const p = '$.samples[' + i + ']';
    if (!isObj(s)) { err('SAMPLE_FIELD_INVALID', p, 'オブジェクトでない'); continue; }
    checkKeys(s, SAMPLE_KEYS, SAMPLE_OPTIONAL, p);
    if (!isNonNegInt(s.sampleIndex) || seenSampleIndex.has(s.sampleIndex)) { err('SAMPLE_FIELD_INVALID', p + '.sampleIndex', 'sampleIndex は重複しない0以上の整数'); continue; }
    seenSampleIndex.add(s.sampleIndex);
    if (s.decodeOrderIndex !== i) { err('DECODE_ORDER_INVALID', p + '.decodeOrderIndex', '配列は復号順で、decodeOrderIndex は位置と同じ'); continue; }
    if (!isNonNegInt(s.displayOrderIndex) || s.displayOrderIndex >= n || dispSlots[s.displayOrderIndex] !== -1) { err('DISPLAY_ORDER_INVALID', p + '.displayOrderIndex', 'displayOrderIndex は 0〜n-1 の重複しない整数'); continue; }
    dispSlots[s.displayOrderIndex] = i;
    if (!isDecimalIntString(s.ptsTicks) || !isDecimalIntString(s.dtsTicks) || !isDecimalIntString(s.durationTicks)) { err('SAMPLE_FIELD_INVALID', p, 'pts/dts/durationTicks は10進整数の文字列'); continue; }
    if (!isSafeInt(s.normalizedPtsUs) || !isSafeInt(s.normalizedDurationUs)) { err('SAMPLE_FIELD_INVALID', p, 'normalized*Us は安全な整数'); continue; }
    if (typeof s.isSyncSample !== 'boolean') { err('SAMPLE_FIELD_INVALID', p + '.isSyncSample', 'isSyncSample は真偽値'); continue; }
    if ('packetIndex' in s && !isNonNegInt(s.packetIndex)) err('SAMPLE_FIELD_INVALID', p + '.packetIndex', 'packetIndex は0以上の整数');
    const pts = BigInt(s.ptsTicks), dts = BigInt(s.dtsTicks), dur = BigInt(s.durationTicks);
    if (dur <= 0n) err('SAMPLE_FIELD_INVALID', p + '.durationTicks', 'durationTicks は正');
    // ちょうど1つの segment に入るか（半開区間）
    const inSegs = [];
    for (let k = 0; k < segs.length; k++) if (pts >= segs[k].start && pts < segs[k].end) inSegs.push(k);
    // D-074: 編集リストの始まりにかかるコマ（最初に見せるコマだけ）は、始まりの時刻から見せる。次のコマが始まりより後ろかは、下の重複の検査で分かる
    const straddles = inSegs.length === 0 && s.displayOrderIndex === 0 && pts < segs[0].start && ix.presentationSegments[0].originKind === 'edit-list';
    if (straddles) inSegs.push(0);
    if (inSegs.length !== 1) { err('SAMPLE_OUTSIDE_SEGMENT', p, inSegs.length === 0 ? 'どの segment にも入らない' : '複数の segment に入る'); continue; }
    const sg = segs[inSegs[0]];
    const expUs = BigInt(sg.nStart) + (straddles ? 0n : roundHalfEven((pts - sg.start) * tbNum * US, tbDen));
    const expEndUs = BigInt(sg.nStart) + roundHalfEven((pts + dur - sg.start) * tbNum * US, tbDen);
    if (BigInt(s.normalizedPtsUs) !== expUs) err('NORMALIZED_TIME_MISMATCH', p + '.normalizedPtsUs', 'normalizedPtsUs が ' + expUs + ' でない');
    S.push({ i, sampleIndex: s.sampleIndex, disp: s.displayOrderIndex, pts, dts, dur, us: s.normalizedPtsUs, durUs: s.normalizedDurationUs, sync: s.isSyncSample, seg: inSegs[0], expUs, expEndUs });
  }
  if (S.length !== n) return done();

  // 復号順: DTS は減らない。最初のサンプルはキーフレーム。
  for (let i = 1; i < n; i++) if (S[i].dts < S[i - 1].dts) err('DECODE_ORDER_INVALID', '$.samples[' + i + '].dtsTicks', 'DTS が復号順で減っている');
  // D-074: 途中から切り出した動画では、解読にだけ使う前のコマ（キーフレームを含む）を表に書かない。sampleIndex はファイルの中の番号なので、0 でなければ前のコマがある
  const startsLater = ix.presentationSegments[0].originKind === 'edit-list' && S[0].sampleIndex > 0;
  if (!S[0].sync && !startsLater) err('FIRST_SAMPLE_NOT_SYNC', '$.samples[0].isSyncSample', '復号順で最初のサンプルがキーフレームでない');

  // 表示順: pts と normalizedPtsUs が厳密に増加。重なりはエラー、すき間は gaps に記録。
  const D = dispSlots.map(i => S[i]);
  if (D[0].us !== 0) err('ORIGIN_NOT_ZERO', '$.samples[' + D[0].i + '].normalizedPtsUs', '最初に表示されるサンプルの正規化時刻が 0 でない');
  // D-074: 始まりにかかるコマの書かれた終わりが始まりより前なら、次のコマまで見えている
  const held = D[0].pts + D[0].dur <= segs[D[0].seg].start;
  if (held) {
    if (n < 2) { err('SAMPLE_OUTSIDE_SEGMENT', '$.samples[' + D[0].i + ']', '見せる範囲の中に見えているコマが無い'); return done(); }
    D[0].expEndUs = D[1].expUs;
  }
  // D-067: 丸めによる重なりが 1 つでもあれば、同じ大きさまでの重なりと隙間は「次のコマの始まりまで」とみなす。
  // D-083: 1 段目（2 目盛り以内）に収まらない重なりがある時刻表でだけ、2 段目（1 ミリ秒 ＋ 1 目盛り以内）を使う。「4 分の 1 以下」は両方
  const fine = (/** @type {bigint} */ abs) => abs <= SLIP_MAX_TICKS;
  const coarse = (/** @type {bigint} */ abs) => abs * tbNum * SLIP_MS_PER_SECOND <= tbDen + tbNum * SLIP_MS_PER_SECOND;
  const wide = D.some((b, k) => { const a = D[k - 1], over = k ? a.pts + a.dur - b.pts : 0n; return over > 0n && !(fine(over) && over * SLIP_LENGTH_PARTS <= a.dur); });
  /** 丸めのずれとみなせる重なり・隙間か（0 も含む）。 @param {number} k 表示順で k−1 と k の間 */
  const slip = k => {
    const a = D[k - 1], b = D[k], d = a.pts + a.dur - b.pts, abs = d < 0n ? -d : d;
    return a.seg === b.seg && a.pts < b.pts && (wide ? coarse : fine)(abs) && abs * SLIP_LENGTH_PARTS <= a.dur;
  };
  let slipped = false;
  for (let k = 1; k < n && !slipped; k++) slipped = D[k - 1].pts + D[k - 1].dur > D[k].pts && slip(k);
  for (let k = 0; k < n; k++) {
    const a = D[k], want = (slipped && k + 1 < n && slip(k + 1) ? D[k + 1].expUs : a.expEndUs) - a.expUs;
    // D-074: 後ろを切った動画の最後のコマは、書かれた終わりが範囲の終わりより前でも、範囲の終わりまで見えていてよい（次のコマは範囲の外）
    const toEnd = k === n - 1 && ix.presentationSegments[a.seg].originKind === 'edit-list' && a.us + a.durUs === segs[a.seg].nEnd && a.expEndUs < BigInt(segs[a.seg].nEnd);
    if (BigInt(a.durUs) !== want && !toEnd) err('NORMALIZED_TIME_MISMATCH', '$.samples[' + a.i + '].normalizedDurationUs', 'normalizedDurationUs が ' + want + ' でない');
  }
  for (let k = 1; k < n; k++) {
    const a = D[k - 1], b = D[k];
    const p = '$.samples[' + b.i + ']';
    if (b.pts <= a.pts) { err(b.pts === a.pts ? 'DUPLICATE_PTS' : 'DISPLAY_ORDER_INVALID', p + '.ptsTicks', '表示順で pts が増えていない'); continue; }
    if (b.us <= a.us) { err('DUPLICATE_PTS', p + '.normalizedPtsUs', '表示順で normalizedPtsUs が増えていない（丸め後の重複）'); continue; }
    const aEnd = a.pts + a.dur;
    if ((slipped && slip(k)) || (held && k === 1)) continue;
    if (a.seg === b.seg) {
      if (aEnd > b.pts) err('SAMPLE_OVERLAP', '$.samples[' + a.i + ']', '次のコマと重なっている');
      else if (aEnd < b.pts) gaps.push({ segmentIndex: a.seg, afterSampleIndex: a.sampleIndex, beforeSampleIndex: b.sampleIndex, startTicks: aEnd.toString(), endTicks: b.pts.toString(), startUs: a.us + a.durUs, endUs: b.us });
    } else if (a.us + a.durUs > b.us) {
      err('SAMPLE_OVERLAP', '$.samples[' + a.i + ']', '次の segment の最初のコマと重なっている');
    }
  }
  const last = D[n - 1];
  const segEnd = segs[last.seg].nEnd;
  const lastEndUs = last.us + last.durUs;
  tail = { lastSampleIndex: last.sampleIndex, lastSampleEndUs: lastEndUs, segmentEndUs: segEnd, relation: lastEndUs === segEnd ? 'equal' : lastEndUs < segEnd ? 'ends-before-segment-end' : 'extends-beyond-segment-end' };
  if (gaps.length) warnings.push({ code: 'PTS_GAP_UNRESOLVED', path: '$.samples', message: 'コマの間のすき間が ' + gaps.length + ' か所ある（詰めずにそのまま。その区間は Preview/Export で使えない）' });
  return done();
}
