// 動画の「色の情報」が、どの項目で・どの出所（colr ボックス／SPS）で欠けたか・食い違ったか・読めなかったかを、見られる形にまとめる（VS-01g-color-diag）。
// 判定は変えない・作り直さない: colorInterpretation と unknown の分類は、app/project/color-interpretation.js の関数を呼ぶだけ。
// 入力は時刻表の colorMetadata・colorDecision と、時刻表を作ったときの診断 diagnostics.color（= analyzeColor の evidence）。
//   evidence は時刻表（sidecar）の中には入らない。buildVideoIndex*() が index と一緒に返す diagnostics.color にある。
//   evidence が無いときは、値と状態だけの要約になる（出所は分からない）。
// DOM・ブラウザー専用の機能を使わない（Node の自動テストで確かめる）。色を推測しない（BT.709 とみなさない）。
// 記録（JSON）に入れるのは、色の値の名前・状態・分類だけ。ファイル名・パス・SHA-256・時刻表の全文は入れない（pickColorSummary の許可リスト）。

import { colorInterpretationFromIndex, classifyUnknownColor } from '../project/color-interpretation.js';

export const COLOR_SUMMARY_FORMAT = 'vs01g-color-summary/1';

export const COLOR_FIELDS = /** @type {const} */ (['primaries', 'transfer', 'matrix', 'range', 'bitDepth']);
/** 状態: written 書かれている／implied 規定値（SPS に明記なし）／not-written 書かれていない／conflict colr と SPS で食い違い／unreadable 読めない／unsupported 値はあるが v1 が対応しない／no-evidence 出所の情報なし */
export const COLOR_STATES = /** @type {const} */ (['written', 'implied', 'not-written', 'conflict', 'unreadable', 'unsupported', 'no-evidence']);

export const FIELD_LABELS = Object.freeze(/** @type {Record<string, string>} */ ({
  primaries: 'primaries（色の原色）', transfer: 'transfer（明るさの変換カーブ）', matrix: 'matrix（色差への変換式）',
  range: 'range（明るさの範囲: limited＝16〜235／full＝0〜255）', bitDepth: 'ビット深度（1色あたりの階調ビット数）'
}));
export const STATE_LABELS = Object.freeze(/** @type {Record<string, string>} */ ({
  written: '書かれている', implied: '規定値（SPS に明記なし）', 'not-written': '書かれていない', conflict: 'colr と SPS で食い違い',
  unreadable: '読めない', unsupported: '値はあるが v1 が対応しない', 'no-evidence': '分からない（出所の情報なし）'
}));
export const INTERPRETATION_LABELS = Object.freeze(/** @type {Record<string, string>} */ ({
  'rec709-sdr': 'rec709-sdr（BT.709 の SDR として扱える）', 'hdr-pq': 'hdr-pq（HDR・PQ）', 'hdr-hlg': 'hdr-hlg（HDR・HLG）', unknown: 'unknown（色の情報が分からない・扱えない）'
}));

// v1 の rec709-sdr が求める値（color-interpretation.js の条件を、表示の「v1 が対応しない」の目印に写したもの。判定そのものには使わない）
const V1_REQUIRED = /** @type {Record<string, string>} */ ({ primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' });

const isObj = (/** @type {any} */ v) => v !== null && typeof v === 'object';
/** @param {any} v @returns {string|null} 名前として安全な短い文字列だけ通す */
const name = v => (typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{0,23}$/.test(v) ? v : null);

/**
 * @param {{index?: any, evidence?: any}} input index: colorMetadata・colorDecision を持つ時刻表。evidence: diagnostics.color（無くてもよい）。
 */
export function summarizeColor(input) {
  const index = (input && input.index) || {};
  const ev = isObj(input && input.evidence) ? input.evidence : null;
  const cm = isObj(index.colorMetadata) ? index.colorMetadata : {};
  const cd = isObj(index.colorDecision) ? index.colorDecision : {};
  const spsErrors = ev && Array.isArray(ev.spsErrors) ? ev.spsErrors : [];
  const unreadableColr = ev && Array.isArray(ev.unreadableColr) ? ev.unreadableColr : [];
  const conflicts = ev && Array.isArray(ev.conflicts) ? ev.conflicts : [];
  const colrEv = ev && isObj(ev.colr) ? ev.colr : {};
  const spsEv = ev && isObj(ev.sps) ? ev.sps : {};

  /** @type {Record<string, any>} */
  const fields = {};
  for (const k of ['primaries', 'transfer', 'matrix', 'range']) {
    const value = typeof cm[k] === 'string' ? cm[k] : 'unknown';
    const colrV = ev ? (colrEv[k] === undefined ? null : colrEv[k]) : undefined;
    const spsV = ev ? (spsEv[k] === undefined ? null : spsEv[k]) : undefined;
    /** @type {string} */ let state;
    /** @type {string|null} */ let detail = null;
    if (!ev) {
      state = value === 'unknown' ? 'no-evidence' : 'written';
    } else if (conflicts.some((/** @type {any} */ c) => c && c.field === k)) {
      state = 'conflict';
    } else if (value === 'unknown') {
      if (colrV === null && spsV === null && (spsErrors.length > 0 || unreadableColr.length > 0)) state = 'unreadable';
      else { state = 'not-written'; if (colrV === 'unknown' || spsV === 'unknown') detail = 'unspecified-code'; }
    } else if (value.startsWith('code-') || (k !== 'range' && value !== V1_REQUIRED[k])) {
      state = 'unsupported';
    } else {
      state = 'written';
    }
    fields[k] = { value: name(value), state, detail, colr: ev ? name(colrV) : null, sps: ev ? name(spsV) : null };
  }

  // ビット深度
  const bd = typeof cm.bitDepth === 'number' && Number.isSafeInteger(cm.bitDepth) && cm.bitDepth > 0 ? cm.bitDepth : null;
  /** @type {string} */ let bdState;
  /** @type {string|null} */ let bdSource = null;
  if (!ev) bdState = bd === null ? 'no-evidence' : 'written';
  else if (bd !== null) { bdSource = ev.bitDepthSource === 'profile-implied' ? 'profile-implied' : 'sps-explicit'; bdState = bdSource === 'profile-implied' ? 'implied' : 'written'; }
  else bdState = spsErrors.length > 0 ? 'unreadable' : 'not-written';
  fields.bitDepth = { value: bd, state: bdState, detail: bd === null && ev && spsErrors.length === 0 ? 'no-sps-or-mismatch' : null, source: bdSource };

  const colrRead = ev ? ['primaries', 'transfer', 'matrix', 'range'].some(k => colrEv[k] !== null && colrEv[k] !== undefined) : null;
  const interpretation = colorInterpretationFromIndex(index);
  return {
    format: COLOR_SUMMARY_FORMAT,
    evidenceAvailable: !!ev,
    fields,
    decision: typeof cd.decision === 'string' ? cd.decision : null,
    colorInterpretation: interpretation,
    unknownClass: interpretation === 'unknown' ? classifyUnknownColor(index) : null,
    sourceMetadataPresent: typeof cm.sourceMetadataPresent === 'boolean' ? cm.sourceMetadataPresent : null,
    sources: ev ? {
      colr: unreadableColr.length > 0 ? (colrRead ? 'nclx-and-unreadable' : 'unreadable') : (colrRead ? 'nclx' : 'absent'),
      colrUnreadableTypes: unreadableColr.map((/** @type {any} */ t) => (typeof t === 'string' && /^[A-Za-z0-9 ]{4}$/.test(t) ? t : '?')).slice(0, 8),
      sps: spsErrors.length > 0 ? 'unreadable' : (['primaries', 'transfer', 'matrix', 'range'].some(k => spsEv[k] !== null && spsEv[k] !== undefined) ? 'color-written' : 'no-color'),
      spsErrorCount: spsErrors.length,
      conflictFields: conflicts.map((/** @type {any} */ c) => c && c.field).filter((/** @type {any} */ f) => typeof f === 'string' && COLOR_FIELDS.includes(/** @type {any} */ (f))).slice(0, 5)
    } : null
  };
}

/** 記録（JSON）に入れる形（許可リスト）。知らない項目・不正な値は入らない。 @param {any} s */
export function pickColorSummary(s) {
  if (!isObj(s) || !isObj(s.fields)) return null;
  const f = s.fields;
  /** @type {Record<string, any>} */ const fields = {};
  for (const k of COLOR_FIELDS) {
    const x = isObj(f[k]) ? f[k] : {};
    fields[k] = {
      value: k === 'bitDepth' ? (Number.isSafeInteger(x.value) && x.value > 0 && x.value < 100 ? x.value : null) : name(x.value),
      state: COLOR_STATES.includes(x.state) ? x.state : null,
      detail: x.detail === 'unspecified-code' || x.detail === 'no-sps-or-mismatch' ? x.detail : null,
      ...(k === 'bitDepth' ? { source: x.source === 'sps-explicit' || x.source === 'profile-implied' ? x.source : null } : { colr: name(x.colr), sps: name(x.sps) })
    };
  }
  const src = isObj(s.sources) ? s.sources : null;
  return {
    format: COLOR_SUMMARY_FORMAT,
    evidenceAvailable: s.evidenceAvailable === true,
    fields,
    decision: ['metadata-confirmed', 'user-assigned', 'unresolved'].includes(s.decision) ? s.decision : null,
    colorInterpretation: ['rec709-sdr', 'hdr-pq', 'hdr-hlg', 'unknown'].includes(s.colorInterpretation) ? s.colorInterpretation : null,
    unknownClass: s.unknownClass === 'unknown' || s.unknownClass === 'unsupported' ? s.unknownClass : null,
    sourceMetadataPresent: typeof s.sourceMetadataPresent === 'boolean' ? s.sourceMetadataPresent : null,
    sources: src ? {
      colr: ['absent', 'nclx', 'unreadable', 'nclx-and-unreadable'].includes(src.colr) ? src.colr : null,
      colrUnreadableTypes: Array.isArray(src.colrUnreadableTypes) ? src.colrUnreadableTypes.filter((/** @type {any} */ t) => typeof t === 'string' && /^[A-Za-z0-9 ?]{1,4}$/.test(t)).slice(0, 8) : [],
      sps: ['unreadable', 'color-written', 'no-color'].includes(src.sps) ? src.sps : null,
      spsErrorCount: Number.isSafeInteger(src.spsErrorCount) && src.spsErrorCount >= 0 ? Math.min(src.spsErrorCount, 1000) : null,
      conflictFields: Array.isArray(src.conflictFields) ? src.conflictFields.filter((/** @type {any} */ t) => COLOR_FIELDS.includes(t)).slice(0, 5) : []
    } : null
  };
}

const SRC_COLR = /** @type {Record<string, string>} */ ({ absent: 'colr ボックスなし', nclx: 'colr（nclx）あり', unreadable: 'colr はあるが nclx ではなく読めない', 'nclx-and-unreadable': 'colr（nclx）あり＋読めない colr もあり' });
const SRC_SPS = /** @type {Record<string, string>} */ ({ unreadable: 'SPS を読めなかった', 'color-written': 'SPS に色の記載あり', 'no-color': 'SPS に色の記載なし' });

/**
 * 画面の表の行。
 * @param {any} s summarizeColor か pickColorSummary の結果
 * @returns {{field: string, label: string, valueText: string, stateText: string, state: string, detailText: string}[]}
 */
export function colorSummaryRows(s) {
  if (!s || !s.fields) return [];
  return COLOR_FIELDS.map(k => {
    const x = s.fields[k] || {};
    const valueText = x.value === null || x.value === undefined ? '-' : String(x.value) + (k === 'bitDepth' ? ' ビット' : '');
    const parts = [];
    if (k !== 'bitDepth') { parts.push('colr: ' + (x.colr ?? (s.evidenceAvailable ? '（なし）' : '-')), 'SPS: ' + (x.sps ?? (s.evidenceAvailable ? '（なし）' : '-'))); }
    else if (x.source) parts.push(x.source === 'profile-implied' ? 'プロファイルの規定による値（SPS に書かれた値ではない）' : 'SPS に明記');
    if (x.detail === 'unspecified-code') parts.push('値 2（指定なし）が書かれている');
    if (x.detail === 'no-sps-or-mismatch') parts.push('SPS が無い、または輝度と色差・SPS 同士で食い違い');
    return { field: k, label: FIELD_LABELS[k], valueText, state: x.state, stateText: STATE_LABELS[x.state] || '-', detailText: parts.join('／') };
  });
}

/** 表の下に出す 1 行の説明（出所・判定）。 @param {any} s */
export function colorSummaryNotes(s) {
  if (!s) return [];
  const out = [];
  if (!s.evidenceAvailable) out.push('出所（colr・SPS）の情報が無いため、値と状態だけの要約です。');
  else if (s.sources) out.push((SRC_COLR[s.sources.colr] || '-') + '／' + (SRC_SPS[s.sources.sps] || '-') + (s.sources.conflictFields.length ? '／食い違い: ' + s.sources.conflictFields.join('・') : ''));
  out.push('判定: ' + (INTERPRETATION_LABELS[s.colorInterpretation] || '-') + '／decision: ' + (s.decision || '-') + (s.unknownClass ? '／unknown の分類: ' + (s.unknownClass === 'unsupported' ? 'unsupported（値は分かるが v1 が対応しない）' : 'unknown（値が無い・食い違う・読めない）') : ''));
  return out;
}
