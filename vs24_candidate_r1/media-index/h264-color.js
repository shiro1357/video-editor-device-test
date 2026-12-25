// colr（MP4 の色情報ボックス）と H.264 の SPS（VUI）から、色とビット深度を記録する。
// 書かれていない値は unknown。colr と SPS が食い違う値は unknown にし、decision は unresolved。BT.709 と推測しない。
// SPS の読み方は H.264 §7.3.2.1.1 と Annex E（tools/media_index_probe.html の調査で使った計算と同じ）。

const HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

/** エミュレーション防止バイト（00 00 03）を取り除く。HEVC（hevc-format.js）と共用。 @param {Uint8Array} u8 */
export function unescapeRbsp(u8) {
  const out = [];
  let zeros = 0;
  for (let i = 0; i < u8.length; i++) {
    const b = u8[i];
    if (zeros >= 2 && b === 3) { zeros = 0; continue; }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return Uint8Array.from(out);
}

export class BitReader {
  /** @param {Uint8Array} u8 */
  constructor(u8) { this.u8 = u8; this.pos = 0; }
  /** @param {number} n */
  u(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.pos >> 3;
      if (byte >= this.u8.length) throw new Error('SPS が途中で終わっている（ビット位置 ' + this.pos + '）');
      v = v * 2 + ((this.u8[byte] >> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v;
  }
  ue() {
    let z = 0;
    while (this.u(1) === 0) { if (++z > 31) throw new Error('Exp-Golomb 値が長すぎる'); }
    return z === 0 ? 0 : (2 ** z - 1 + this.u(z));
  }
  se() { const k = this.ue(); return (k & 1) ? (k + 1) / 2 : -(k / 2); }
}

/** 画素の形（aspect_ratio_idc）。書かれていて正方形でなければ false（0 は「指定なし」）。HEVC と共用。 @param {BitReader} br */
export function readSquare(br) {
  const idc = br.u(8);
  if (idc !== 255) return idc <= 1;
  const w = br.u(16), h = br.u(16);
  return w === h || w === 0 || h === 0;
}

/**
 * @typedef {{ok: boolean, error: string|null, profileIdc?: number, bitDepthExplicit?: boolean, bitDepthLuma?: number, bitDepthChroma?: number, squarePixels?: boolean,
 *   vuiPresent?: boolean, videoSignalTypePresent?: boolean, videoFullRangeFlag?: number, colourDescriptionPresent?: boolean,
 *   colourPrimaries?: number, transferCharacteristics?: number, matrixCoefficients?: number}} SpsInfo
 */

/**
 * SPS の NAL（先頭の NAL ヘッダー1バイトを含む）を読む。色に関係する項目まで。
 * @param {Uint8Array} nal
 * @returns {SpsInfo}
 */
export function parseSps(nal) {
  /** @type {SpsInfo} */
  const r = { ok: false, error: null };
  try {
    if (!nal || nal.length < 4) throw new Error('SPS が短すぎる');
    if ((nal[0] & 31) !== 7) throw new Error('SPS の NAL 種別ではない（' + (nal[0] & 31) + '）');
    const br = new BitReader(unescapeRbsp(nal.subarray(1)));
    r.profileIdc = br.u(8); br.u(8); br.u(8);
    br.ue(); // seq_parameter_set_id
    let chromaFormatIdc = 1;
    r.bitDepthExplicit = HIGH_PROFILES.has(r.profileIdc);
    if (r.bitDepthExplicit) {
      chromaFormatIdc = br.ue();
      if (chromaFormatIdc === 3) br.u(1);
      r.bitDepthLuma = 8 + br.ue();
      r.bitDepthChroma = 8 + br.ue();
      br.u(1);
      if (br.u(1)) { // seq_scaling_matrix_present_flag
        const n = chromaFormatIdc !== 3 ? 8 : 12;
        for (let i = 0; i < n; i++) {
          if (br.u(1)) {
            const size = i < 6 ? 16 : 64;
            let last = 8, next = 8;
            for (let j = 0; j < size; j++) {
              if (next !== 0) next = (last + br.se() + 256) % 256;
              last = next === 0 ? last : next;
            }
          }
        }
      }
    } else {
      // §7.4.2.1.1: 書かれていないとき bit_depth_*_minus8 は 0 と推定される（8 ビット）。書かれた値ではない。
      r.bitDepthLuma = 8; r.bitDepthChroma = 8;
    }
    br.ue(); // log2_max_frame_num_minus4
    const pocType = br.ue();
    if (pocType === 0) br.ue();
    else if (pocType === 1) { br.u(1); br.se(); br.se(); const n = br.ue(); for (let i = 0; i < n; i++) br.se(); }
    br.ue(); br.u(1); // max_num_ref_frames, gaps_in_frame_num_value_allowed_flag
    br.ue(); br.ue(); // pic_width_in_mbs_minus1, pic_height_in_map_units_minus1
    const frameMbsOnly = br.u(1);
    if (!frameMbsOnly) br.u(1);
    br.u(1); // direct_8x8_inference_flag
    if (br.u(1)) { br.ue(); br.ue(); br.ue(); br.ue(); } // frame cropping
    r.vuiPresent = !!br.u(1);
    r.videoSignalTypePresent = false;
    r.colourDescriptionPresent = false;
    if (r.vuiPresent) {
      if (br.u(1)) r.squarePixels = readSquare(br);
      if (br.u(1)) br.u(1); // overscan
      r.videoSignalTypePresent = !!br.u(1);
      if (r.videoSignalTypePresent) {
        br.u(3);
        r.videoFullRangeFlag = br.u(1);
        r.colourDescriptionPresent = !!br.u(1);
        if (r.colourDescriptionPresent) {
          r.colourPrimaries = br.u(8); r.transferCharacteristics = br.u(8); r.matrixCoefficients = br.u(8);
        }
      }
    }
    r.ok = true;
  } catch (e) {
    r.error = e && /** @type {any} */ (e).message ? /** @type {any} */ (e).message : String(e);
  }
  return r;
}

// ISO/IEC 23091-2（H.273）の番号 → 名前。2 は「指定なし」なので unknown。表に無い番号は code-<番号>（書かれた値として残す）。
const PRIMARIES = { 1: 'bt709', 4: 'bt470m', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 8: 'film', 9: 'bt2020', 10: 'smpte428', 11: 'smpte431', 12: 'smpte432', 22: 'ebu3213' };
const TRANSFER = { 1: 'bt709', 4: 'gamma22', 5: 'gamma28', 6: 'smpte170m', 7: 'smpte240m', 8: 'linear', 11: 'iec61966-2-4', 13: 'iec61966-2-1', 14: 'bt2020-10', 15: 'bt2020-12', 16: 'smpte2084', 18: 'arib-std-b67' };
const MATRIX = { 0: 'rgb', 1: 'bt709', 4: 'fcc', 5: 'bt470bg', 6: 'smpte170m', 7: 'smpte240m', 8: 'ycgco', 9: 'bt2020-ncl', 10: 'bt2020-cl' };
/** @param {Record<number, string>} map @param {number|undefined} code @returns {string|null} */
function codeName(map, code) {
  if (code === undefined || code === null) return null;
  if (code === 2) return 'unknown';
  return map[code] || ('code-' + code);
}

const FIELDS = /** @type {const} */ (['primaries', 'transfer', 'matrix', 'range']);

/**
 * 同じ出所の中の値を1つにまとめる。食い違えば 'conflict'。
 * @param {(string|null)[]} values @returns {string|null}
 */
function merge(values) {
  const s = new Set(values.filter(v => v !== null));
  if (s.size === 0) return null;
  if (s.size > 1) return 'conflict';
  return /** @type {string} */ ([...s][0]);
}

/**
 * @typedef {{primaries: string, transfer: string, matrix: string, range: string, bitDepth: number|null, sourceMetadataPresent: boolean}} ColorMetadata
 * @typedef {{decision: 'metadata-confirmed'|'user-assigned'|'unresolved', primaries: string, transfer: string, matrix: string, range: string, overrideNote?: string}} ColorDecision
 * @typedef {{colr: Record<string, string|null>, sps: Record<string, string|null>, conflicts: {field: string, colr: string|null, sps: string|null}[],
 *   bitDepthSource: 'sps-explicit'|'profile-implied'|'unknown', unreadableColr: string[], spsErrors: string[]}} ColorEvidence
 */

/**
 * colr と SPS から colorMetadata と colorDecision を作る。
 * @param {{colour_type: string, colour_primaries?: number, transfer_characteristics?: number, matrix_coefficients?: number, full_range_flag?: number}[]} colrList
 * @param {Uint8Array[]} spsList
 * @param {{parse?: (nal: Uint8Array) => SpsInfo, nclc?: boolean}} [opt] parse: SPS の読み方（HEVC のとき渡す）。nclc: MOV の形の colr（範囲の印が無い）も読む。
 *   H.264 の MP4 では渡さない（前から開けた動画の時刻表を変えないため）
 * @returns {{colorMetadata: ColorMetadata, colorDecision: ColorDecision, evidence: ColorEvidence}}
 */
export function analyzeColor(colrList, spsList, opt = {}) {
  const readable = (/** @type {{colour_type: string}} */ c) => c.colour_type === 'nclx' || (!!opt.nclc && c.colour_type === 'nclc');
  const nclx = colrList.filter(readable);
  const unreadableColr = colrList.filter(c => !readable(c)).map(c => c.colour_type);
  /** @type {Record<string, string|null>} */
  const fromColr = {
    primaries: merge(nclx.map(c => codeName(PRIMARIES, c.colour_primaries))),
    transfer: merge(nclx.map(c => codeName(TRANSFER, c.transfer_characteristics))),
    matrix: merge(nclx.map(c => codeName(MATRIX, c.matrix_coefficients))),
    range: merge(nclx.map(c => c.full_range_flag === 1 ? 'full' : c.full_range_flag === 0 ? 'limited' : null))
  };
  const sps = spsList.map(opt.parse || parseSps);
  const spsErrors = sps.filter(s => !s.ok).map(s => /** @type {string} */ (s.error));
  const okSps = spsErrors.length ? [] : sps; // 読めない SPS があれば SPS 由来の値は使わない
  /** @type {Record<string, string|null>} */
  const fromSps = {
    primaries: merge(okSps.map(s => s.colourDescriptionPresent ? codeName(PRIMARIES, s.colourPrimaries) : null)),
    transfer: merge(okSps.map(s => s.colourDescriptionPresent ? codeName(TRANSFER, s.transferCharacteristics) : null)),
    matrix: merge(okSps.map(s => s.colourDescriptionPresent ? codeName(MATRIX, s.matrixCoefficients) : null)),
    range: merge(okSps.map(s => s.videoSignalTypePresent ? (s.videoFullRangeFlag ? 'full' : 'limited') : null))
  };
  const conflicts = [];
  /** @type {Record<string, string>} */
  const md = {};
  for (const k of FIELDS) {
    const a = fromColr[k], b = fromSps[k];
    if (a === 'conflict' || b === 'conflict' || (a !== null && b !== null && a !== b)) {
      conflicts.push({ field: k, colr: a, sps: b });
      md[k] = 'unknown';
    } else {
      md[k] = a !== null ? a : (b !== null ? b : 'unknown');
    }
  }
  // ビット深度: 全 SPS が読めて、輝度と色差が同じ値で、SPS 同士も同じときだけ。
  let bitDepth = null;
  /** @type {'sps-explicit'|'profile-implied'|'unknown'} */
  let bitDepthSource = 'unknown';
  if (okSps.length > 0) {
    const depths = new Set(okSps.map(s => s.bitDepthLuma === s.bitDepthChroma ? s.bitDepthLuma : -1));
    const explicit = new Set(okSps.map(s => s.bitDepthExplicit));
    if (depths.size === 1 && !depths.has(-1) && explicit.size === 1) {
      bitDepth = /** @type {number} */ ([...depths][0]);
      bitDepthSource = okSps[0].bitDepthExplicit ? 'sps-explicit' : 'profile-implied';
    }
  }
  const sourceMetadataPresent = nclx.length > 0 || okSps.some(s => s.colourDescriptionPresent || s.videoSignalTypePresent);
  const allKnown = FIELDS.every(k => md[k] !== 'unknown' && !md[k].startsWith('code-'));
  const confirmed = allKnown && conflicts.length === 0 && bitDepth !== null && unreadableColr.length === 0;
  return {
    colorMetadata: { primaries: md.primaries, transfer: md.transfer, matrix: md.matrix, range: md.range, bitDepth, sourceMetadataPresent },
    colorDecision: { decision: confirmed ? 'metadata-confirmed' : 'unresolved', primaries: md.primaries, transfer: md.transfer, matrix: md.matrix, range: md.range },
    evidence: { colr: fromColr, sps: fromSps, conflicts, bitDepthSource, unreadableColr, spsErrors }
  };
}
