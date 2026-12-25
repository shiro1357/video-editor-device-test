// HEVC（H.265）の設定（hvcC）と SPS を読み、開ける動画（8 ビット・4:2:0・SDR）かを決める（D-075）。解読はしない。
// SPS の読み方は H.265 §7.3.2.2.1・§7.3.3・§7.3.4・§7.3.7 と Annex E。色に関係する項目まで。
import { BitReader, readSquare, unescapeRbsp } from './h264-color.js';

export const HEVC_ENTRY_TYPES = new Set(['hvc1', 'hev1']);
const NAL_SPS = 33;

/**
 * @typedef {{entryTypes: string[], hvcC: Uint8Array|null, colr: {colour_type: string, colour_primaries?: number, transfer_characteristics?: number, matrix_coefficients?: number, full_range_flag?: number}[], dolbyVision: boolean, squarePixels: boolean}} VideoFormat
 *   readVideoFormat（mp4-direct-reader.js）の結果
 */

/** hvcC の中身。読めない・SPS が無いときは null。 @param {Uint8Array|null} b */
export function parseHvcC(b) {
  if (!b || b.length < 23 || b[0] !== 1) return null;
  const spsList = [];
  let o = 23;
  for (let i = 0; i < b[22]; i++) {
    if (o + 3 > b.length) return null;
    const type = b[o] & 63, count = b[o + 1] * 256 + b[o + 2];
    o += 3;
    for (let k = 0; k < count; k++) {
      const n = o + 2 <= b.length ? b[o] * 256 + b[o + 1] : -1;
      if (n < 0 || o + 2 + n > b.length) return null;
      if (type === NAL_SPS) spsList.push(b.slice(o + 2, o + 2 + n));
      o += 2 + n;
    }
  }
  return spsList.length ? { chromaFormatIdc: b[16] & 3, bitDepthLuma: 8 + (b[17] & 7), bitDepthChroma: 8 + (b[18] & 7), spsList } : null;
}

/** @param {BitReader} br @param {number} n */
const skip = (br, n) => { for (; n > 0; n -= 16) br.u(Math.min(16, n)); };
/** ue(v)。上限を超えたら壊れているとみなす。 @param {BitReader} br @param {number} max */
function limited(br, max) { const v = br.ue(); if (v > max) throw new Error('SPS の値が大きすぎる（' + v + '）'); return v; }

/** @param {BitReader} br @param {number} subLayers sps_max_sub_layers_minus1 */
function skipProfileTierLevel(br, subLayers) {
  skip(br, 96);
  const has = [];
  for (let i = 0; i < subLayers; i++) has.push([br.u(1), br.u(1)]);
  if (subLayers > 0) skip(br, 2 * (8 - subLayers));
  for (const [profile, level] of has) skip(br, (profile ? 88 : 0) + (level ? 8 : 0));
}
/** @param {BitReader} br */
function skipScalingLists(br) {
  for (let size = 0; size < 4; size++) for (let m = 0; m < 6; m += size === 3 ? 3 : 1) {
    if (!br.u(1)) { br.ue(); continue; }
    if (size > 1) br.se();
    for (let i = Math.min(64, 1 << (4 + 2 * size)); i > 0; i--) br.se();
  }
}
/** 参照の組（§7.3.7、式 7-61・7-62）。次の組が前の組の数に頼るため、中身まで求める。 @param {BitReader} br @param {number} count */
function skipRefPicSets(br, count) {
  /** @type {{neg: number[], pos: number[]}} */ let prev = { neg: [], pos: [] };
  for (let idx = 0; idx < count; idx++) {
    /** @type {number[]} */ const neg = [], pos = [];
    if (idx > 0 && br.u(1)) {
      const sign = br.u(1), d = (sign ? -1 : 1) * (br.ue() + 1), all = [...prev.neg, ...prev.pos, 0], use = all.map(() => (br.u(1) ? 1 : br.u(1)));
      const N = prev.neg.length, moved = all.map((x, i) => (use[i] ? x + d : 0)), last = moved[all.length - 1];
      const n = moved.slice(0, N), p = moved.slice(N, -1);
      neg.push(...[...p.reverse(), last, ...n].filter(x => x < 0));
      p.reverse(); // 元の並びに戻す
      pos.push(...[...n.reverse(), last, ...p].filter(x => x > 0));
    } else {
      const a = limited(br, 16), b = limited(br, 16);
      for (let i = 0, x = 0; i < a; i++) { x -= br.ue() + 1; br.u(1); neg.push(x); }
      for (let i = 0, x = 0; i < b; i++) { x += br.ue() + 1; br.u(1); pos.push(x); }
    }
    if (neg.length + pos.length > 32) throw new Error('参照の数が多すぎる');
    prev = { neg, pos };
  }
}

/**
 * HEVC の SPS（先頭の NAL ヘッダー 2 バイトを含む）。形は h264-color.js の parseSps と同じ（色の計算に、そのまま渡す）。
 * @param {Uint8Array} nal @returns {import('./h264-color.js').SpsInfo & {chromaFormatIdc?: number}}
 */
export function parseHevcSps(nal) {
  /** @type {import('./h264-color.js').SpsInfo & {chromaFormatIdc?: number}} */
  const r = { ok: false, error: null };
  try {
    if (!nal || nal.length < 16) throw new Error('SPS が短すぎる');
    if (((nal[0] >> 1) & 63) !== NAL_SPS) throw new Error('SPS の NAL 種別ではない');
    const br = new BitReader(unescapeRbsp(nal.subarray(2)));
    br.u(4);
    const subLayers = br.u(3);
    if (subLayers > 6) throw new Error('sps_max_sub_layers_minus1 が範囲外');
    br.u(1);
    skipProfileTierLevel(br, subLayers);
    br.ue(); // sps_seq_parameter_set_id
    r.chromaFormatIdc = limited(br, 3);
    if (r.chromaFormatIdc === 3) br.u(1);
    br.ue(); br.ue(); // 幅・高さ
    if (br.u(1)) { br.ue(); br.ue(); br.ue(); br.ue(); } // conformance_window
    r.bitDepthExplicit = true;
    r.bitDepthLuma = 8 + limited(br, 8);
    r.bitDepthChroma = 8 + limited(br, 8);
    const pocBits = limited(br, 12) + 4;
    for (let i = br.u(1) ? 0 : subLayers; i <= subLayers; i++) { br.ue(); br.ue(); br.ue(); }
    for (let i = 0; i < 6; i++) br.ue(); // ブロックの大きさ
    if (br.u(1) && br.u(1)) skipScalingLists(br);
    br.u(1); br.u(1); // amp、sao
    if (br.u(1)) { br.u(8); br.ue(); br.ue(); br.u(1); } // pcm
    skipRefPicSets(br, limited(br, 64));
    if (br.u(1)) for (let n = limited(br, 32); n > 0; n--) { br.u(pocBits); br.u(1); } // 長期の参照
    br.u(1); br.u(1);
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
        if (r.colourDescriptionPresent) { r.colourPrimaries = br.u(8); r.transferCharacteristics = br.u(8); r.matrixCoefficients = br.u(8); }
      }
    }
    r.ok = true;
  } catch (e) {
    r.error = e && /** @type {any} */ (e).message ? /** @type {any} */ (e).message : String(e);
  }
  return r;
}

/** 断る理由の説明（code → 記録用の文）。画面の文は app/editor/messages.js。 @type {Readonly<Record<string, string>>} */
export const HEVC_REFUSALS = Object.freeze({
  NOT_H264: 'H.264 でも HEVC でもない、または HEVC の設定（hvcC・SPS）を読めない',
  HDR_UNSUPPORTED: 'HDR（PQ・HLG）の動画',
  DOLBY_VISION_UNSUPPORTED: 'Dolby Vision の動画',
  BIT_DEPTH_UNSUPPORTED: '8 ビットでない動画',
  CHROMA_UNSUPPORTED: '4:2:0 でない動画'
});

/**
 * H.264 でない動画を開けない理由（code）。開ける HEVC なら null。時刻表づくりと、再生の入口（playback/source.js）の両方で使う。
 * iPhone・iPad の HDR は Dolby Vision・10 ビットでもあるので、直し方の分かる HDR を先に見る。
 * @param {VideoFormat|null} f @returns {string|null}
 */
export function hevcRefusal(f) {
  if (!f || f.entryTypes.length === 0) return 'NOT_H264';
  const dolby = f.dolbyVision, cfg = parseHvcC(f.hvcC);
  if (!dolby && !HEVC_ENTRY_TYPES.has(f.entryTypes[0])) return 'NOT_H264';
  const sps = cfg ? cfg.spsList.map(parseHevcSps) : [];
  const transfers = [...f.colr.map(c => c.transfer_characteristics), ...sps.map(s => s.transferCharacteristics)];
  if (transfers.some(t => t === 16 || t === 18)) return 'HDR_UNSUPPORTED';
  if (dolby) return 'DOLBY_VISION_UNSUPPORTED';
  if (!cfg) return 'NOT_H264';
  const wrong = (/** @type {number|undefined} */ v, /** @type {number} */ want) => v !== undefined && v !== want;
  if ([cfg, ...sps].some(x => wrong(x.bitDepthLuma, 8) || wrong(x.bitDepthChroma, 8))) return 'BIT_DEPTH_UNSUPPORTED';
  if ([cfg, ...sps].some(x => wrong(x.chromaFormatIdc, 1))) return 'CHROMA_UNSUPPORTED';
  return null;
}
