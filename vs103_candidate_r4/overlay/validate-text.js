// 文字のクリップ（TextClip）の検査。形は docs/design/proposals/project-model-v1.1-draft.md §3・§4。純粋な関数。
// 入っていない字の検査は別（glyphs.js の findMissingGlyphs）。message に、入れた文は入れない。
import { TEXT_DECOR_KEYS } from '../project/text-rules.js';
import { TEXT_DETAIL_KEYS, textDetailProblems } from '../project/text-details.js';
import { userFontOf } from '../project/v5.js';
import { ALIGNS, DEFAULT_TRANSFORM, FONT_ID, FONT_SIZE, LINE_HEIGHT, POSITION_ABS_MAX, STROKE_WIDTH, TEXT_MAX } from './constants.js';

/**
 * @typedef {{fontId: string, fontSizePx: number, color: string, strokeColor: string, strokeWidthPx: number, align: 'left'|'center'|'right', lineHeight: number,
 *   vertical?: true, charSpacing?: number, shadow?: {color: string, opacity: number, offsetX: number, offsetY: number, blurPx: number}}} TextStyle
 * @typedef {{positionX: number, positionY: number, scaleX: number, scaleY: number, rotationDeg: number, opacity: number, anchorX: number, anchorY: number}} TextTransform
 * @typedef {{kind: 'text', id: string, timelineStartUs: number, timelineEndUs: number, text: string, style: TextStyle, transform: TextTransform}} TextClip
 * @typedef {{code: string, path: string, message: string}} TextIssue
 */

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @param {number} min @param {number} max */
const within = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** @param {unknown} clip @returns {{valid: boolean, errors: TextIssue[]}} */
export function validateTextClip(clip) {
  /** @type {TextIssue[]} */
  const errors = [];
  /** @param {string} code @param {string} path @param {string} message */
  const err = (code, path, message) => { errors.push({ code, path, message }); };
  /** @param {Record<string, any>} o @param {string[]} names @param {string} path */
  const keys = (o, names, path) => {
    for (const k of Object.keys(o)) if (!names.includes(k)) err('UNKNOWN_KEY', path, '知らない項目がある');
  };
  if (!isObj(clip)) { err('VALUE_INVALID', '', '文字のクリップがない'); return { valid: false, errors }; }
  keys(clip, ['kind', 'id', 'timelineStartUs', 'timelineEndUs', 'text', 'style', 'transform'], '');
  if (clip.kind !== 'text') err('VALUE_INVALID', 'kind', 'kind は text');
  if (typeof clip.id !== 'string' || !clip.id) err('VALUE_INVALID', 'id', 'id は空でない文字列');
  const { timelineStartUs: a, timelineEndUs: b } = clip;
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b <= a) err('RANGE_INVALID', 'timelineStartUs', '時刻は 0 以上の整数マイクロ秒で、始まり < 終わり');

  if (typeof clip.text !== 'string') err('VALUE_INVALID', 'text', '文が文字列でない');
  else if (clip.text.trim() === '') err('TEXT_EMPTY', 'text', '文が空（空白と改行だけも含む）');
  else if (clip.text.length > TEXT_MAX && [...clip.text].length > TEXT_MAX) err('TEXT_TOO_LONG', 'text', '文が長すぎる（' + TEXT_MAX + ' 字まで）');

  const s = clip.style;
  if (!isObj(s)) err('VALUE_INVALID', 'style', 'style がない');
  else {
    keys(s, ['fontId', 'fontSizePx', 'color', 'strokeColor', 'strokeWidthPx', 'align', 'lineHeight', 'vertical', ...TEXT_DECOR_KEYS, ...TEXT_DETAIL_KEYS], 'style');
    if (s.vertical !== undefined && s.vertical !== true) err('VALUE_INVALID', 'style.vertical', 'vertical は true だけ');
    for (const p of textDetailProblems(s)) err('VALUE_INVALID', 'style.' + p.key, p.message);
    for (const k of TEXT_DECOR_KEYS) if (s[k] !== undefined && (typeof s[k] !== 'string' || !/^#[0-9a-f]{6}$/i.test(s[k]))) err('VALUE_INVALID', 'style.' + k, '色は #rrggbb');
    // 取り込んだフォント（user-font:<sha256>）は、形だけを見る。端末にあるか・字があるかは、描く所（layer.js）が調べる
    if (s.fontId !== FONT_ID && !/^[0-9a-f]{64}$/.test(userFontOf(s) || '')) err('FONT_UNKNOWN', 'style.fontId', '知らないフォント');
    if (!within(s.fontSizePx, FONT_SIZE.min, FONT_SIZE.max)) err('VALUE_INVALID', 'style.fontSizePx', '大きさは ' + FONT_SIZE.min + '〜' + FONT_SIZE.max);
    if (!within(s.strokeWidthPx, STROKE_WIDTH.min, STROKE_WIDTH.max)) err('VALUE_INVALID', 'style.strokeWidthPx', '縁取りの太さは ' + STROKE_WIDTH.min + '〜' + STROKE_WIDTH.max);
    if (!within(s.lineHeight, LINE_HEIGHT.min, LINE_HEIGHT.max)) err('VALUE_INVALID', 'style.lineHeight', '行の高さは ' + LINE_HEIGHT.min + '〜' + LINE_HEIGHT.max);
    for (const k of ['color', 'strokeColor']) if (typeof s[k] !== 'string' || !/^#[0-9a-f]{6}$/i.test(s[k])) err('VALUE_INVALID', 'style.' + k, '色は #rrggbb');
    if (!ALIGNS.includes(s.align)) err('VALUE_INVALID', 'style.align', 'そろえは left・center・right');
  }

  const t = clip.transform;
  if (!isObj(t)) err('VALUE_INVALID', 'transform', 'transform がない');
  else {
    keys(t, Object.keys(DEFAULT_TRANSFORM), 'transform');
    for (const k of ['positionX', 'positionY']) if (!within(t[k], -POSITION_ABS_MAX, POSITION_ABS_MAX)) err('VALUE_INVALID', 'transform.' + k, '位置は ±' + POSITION_ABS_MAX + ' まで');
    // 拡大・回転・透明度は、まだ描けない。黙って無視せずに断る
    for (const k of /** @type {const} */ (['scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY'])) {
      if (t[k] !== DEFAULT_TRANSFORM[k]) err('TRANSFORM_UNSUPPORTED', 'transform.' + k, '文字で変えられるのは位置だけ');
    }
  }
  return { valid: errors.length === 0, errors };
}
