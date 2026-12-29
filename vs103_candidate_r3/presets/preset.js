// 「自分の設定（プリセット）」の形・作る・適用する値・ファイル。純粋な関数。編集データは変えない。
// 編集データとは別に保存する（docs/design/project-model-v1.4.md §10）。フォント本体は入れない（中身の SHA-256 と表示名だけ）。
// 値の範囲は validate-project-v5.js と同じ。どれも「実験的な初期値」。
import { TEXT_ALIGNS, TEXT_FONT_ID, TEXT_RANGES } from '../project/text-rules.js';
import { TEXT_DETAIL_KEYS, textDetailProblems } from '../project/text-details.js';
import { COLOR_KEYS, KEYFRAME_PROPERTIES, USER_FONT_PREFIX, userFontOf } from '../project/v5.js';

export const PRESET_FORMAT = 'next-preset/1';
export const FILE_FORMAT = 'next-preset-file/1';
/** 素材の種類。同じ種類にだけ適用できる。 */
export const PRESET_KINDS = Object.freeze(['video', 'image', 'text']);
/**
 * 保存する項目。textStyle: 文字の字体・大きさ・縁取りの太さ・そろえ・行間・字間・影。color: 文字は字と縁取りの色、映像・画像は色の調整。
 * position・scale: 位置・拡大。keyframes: 点の時刻と値。curves: 点の間の進み方（ease）と通り道（path）。
 */
export const PRESET_ITEMS = Object.freeze(['textStyle', 'color', 'position', 'scale', 'keyframes', 'curves']);
export const NAME_LIMIT = 60;
export const MAX_PRESET_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PRESETS_PER_FILE = 500;

const STYLE_KEYS = Object.freeze(['fontId', 'fontSizePx', 'strokeWidthPx', 'align', 'lineHeight', ...TEXT_DETAIL_KEYS]);
const COLOR_STYLE_KEYS = Object.freeze(['color', 'strokeColor', 'backgroundColor', 'glowColor', 'gradientColor']);

const isObj = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const onlyKeys = (/** @type {any} */ o, /** @type {readonly string[]} */ keys) => isObj(o) && Object.keys(o).every(k => keys.includes(k));
const exactKeys = (/** @type {any} */ o, /** @type {readonly string[]} */ keys) => onlyKeys(o, keys) && keys.every(k => Object.hasOwn(o, k));
const isHex = (/** @type {unknown} */ v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const copy = (/** @type {any} */ v) => JSON.parse(JSON.stringify(v));
const pick = (/** @type {any} */ o, /** @type {readonly string[]} */ keys) => Object.fromEntries(keys.filter(k => o && o[k] !== undefined).map(k => [k, copy(o[k])]));

const isFontId = (/** @type {unknown} */ v) => typeof v === 'string' && (v === TEXT_FONT_ID || (v.startsWith(USER_FONT_PREFIX) && /^[0-9a-f]{64}$/.test(v.slice(USER_FONT_PREFIX.length))));
const isPosition = (/** @type {any} */ p) => num(p.x, ...pair(TEXT_RANGES.position)) && num(p.y, ...pair(TEXT_RANGES.position));
const isScale = (/** @type {any} */ p) => [p.x, p.y].every(v => num(v, 0, 100) && v > 0);
/** @param {readonly number[]} r @returns {[number, number]} */
function pair(r) { return [r[0], r[1]]; }

const isEase = (/** @type {any} */ e) => e === 'hold' || (Array.isArray(e) && e.length === 4 && num(e[0], 0, 1) && num(e[2], 0, 1) && num(e[1], -10, 10) && num(e[3], -10, 10));
const isPath = (/** @type {any} */ p) => exactKeys(p, ['x1', 'y1', 'x2', 'y2']) && Object.values(p).every(v => num(v, -65536, 65536));
/** @param {string} prop @param {any} p ease・path の部分 */
const curveOk = (prop, p) => (!('ease' in p) || isEase(p.ease)) && (!('path' in p) || (prop === 'position' && isPath(p.path)));

/** @param {string} prop @param {any} points */
function pointsOk(prop, points) {
  if (!Array.isArray(points) || points.length < 1 || points.length > 1000) return false;
  const two = prop === 'position' || prop === 'scale';
  const keys = two ? ['timeUs', 'x', 'y'] : ['timeUs', 'value'];
  let last = -Infinity;
  return points.every(p => {
    if (!onlyKeys(p, [...keys, 'ease', 'path']) || !keys.every(k => k in p) || !Number.isSafeInteger(p.timeUs) || p.timeUs <= last) return false;
    last = p.timeUs;
    if (!curveOk(prop, p)) return false;
    if (prop === 'position') return isPosition(p);
    if (prop === 'scale') return isScale(p);
    return prop === 'rotation' ? num(p.value, -360000, 360000) : num(p.value, 0, 1);
  });
}

/** @param {any} preset @returns {string|null} おかしい場所。よければ null */
export function presetProblem(preset) {
  if (!exactKeys(preset, ['format', 'id', 'name', 'kind', 'createdAt', 'values', 'fonts'])) return 'preset';
  if (preset.format !== PRESET_FORMAT) return 'format';
  if (typeof preset.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(preset.id)) return 'id';
  if (typeof preset.name !== 'string' || !preset.name.trim() || [...preset.name].length > NAME_LIMIT) return 'name';
  if (!PRESET_KINDS.includes(preset.kind)) return 'kind';
  if (!num(preset.createdAt, 0, Number.MAX_SAFE_INTEGER)) return 'createdAt';
  if (!Array.isArray(preset.fonts) || !preset.fonts.every((/** @type {any} */ f) => exactKeys(f, ['sha256', 'displayName']) && /^[0-9a-f]{64}$/.test(f.sha256) && typeof f.displayName === 'string' && f.displayName.length >= 1 && f.displayName.length <= 1024)) return 'fonts';
  const v = preset.values, text = preset.kind === 'text';
  if (!onlyKeys(v, PRESET_ITEMS) || !Object.keys(v).length) return 'values';
  if ('textStyle' in v) {
    const s = v.textStyle;
    if (!text || !onlyKeys(s, STYLE_KEYS) || !Object.keys(s).length) return 'textStyle';
    if ('fontId' in s && !isFontId(s.fontId)) return 'textStyle.fontId';
    for (const k of /** @type {const} */ (['fontSizePx', 'strokeWidthPx', 'lineHeight'])) if (k in s && !num(s[k], ...pair(TEXT_RANGES[k]))) return 'textStyle.' + k;
    if ('align' in s && !TEXT_ALIGNS.includes(s.align)) return 'textStyle.align';
    const [bad] = textDetailProblems(s);
    if (bad) return 'textStyle.' + bad.key;
  }
  if ('color' in v) {
    const c = v.color;
    if (text) { if (!onlyKeys(c, COLOR_STYLE_KEYS) || !Object.values(c).every(isHex)) return 'color'; }
    else if (!onlyKeys(c, COLOR_KEYS) || !Object.entries(c).every(([k, x]) => (k === 'hue' ? num(x, -180, 180) : num(x, -100, 100)))) return 'color';
  }
  if ('position' in v && !(exactKeys(v.position, ['x', 'y']) && isPosition(v.position))) return 'position';
  if ('scale' in v && !(exactKeys(v.scale, ['x', 'y']) && isScale(v.scale))) return 'scale';
  if ('keyframes' in v) {
    const k = v.keyframes;
    if (!onlyKeys(k, KEYFRAME_PROPERTIES) || !Object.keys(k).length || !Object.entries(k).every(([prop, points]) => pointsOk(prop, points))) return 'keyframes';
  }
  if ('curves' in v) {
    const c = v.curves;
    if (!onlyKeys(c, KEYFRAME_PROPERTIES) || !Object.keys(c).length) return 'curves';
    if (!Object.entries(c).every(([prop, list]) => Array.isArray(list) && list.length >= 1 && list.length <= 1000 && list.every(p => onlyKeys(p, ['ease', 'path']) && curveOk(prop, p)))) return 'curves';
  }
  return null;
}

/** 点から進み方と通り道を外す。 @param {any} points */
const straight = points => points.map((/** @type {any} */ p) => { const { ease, path, ...rest } = p; return rest; });

/**
 * クリップ（編集データの映像・画像・文字）から、選んだ項目だけのプリセットを作る。
 * 'keyframes' だけを選ぶと直線の動き。進み方も残すには 'curves' も選ぶ。
 * @param {{clip: any, items: readonly string[], name: string, id: string, now: number, fonts?: {sha256: string, displayName: string}[]}} o
 *   fonts は編集データの fonts[]（取り込んだフォントの表示名）
 * @returns {{ok: true, preset: any} | {ok: false, code: 'INPUT_INVALID'|'NOTHING_TO_SAVE', item?: string}}
 */
export function createPreset(o) {
  const clip = o.clip, items = new Set(o.items);
  if (!isObj(clip) || !PRESET_KINDS.includes(clip.kind) || !items.size || [...items].some(i => !PRESET_ITEMS.includes(i))) return { ok: false, code: 'INPUT_INVALID' };
  const text = clip.kind === 'text', t = clip.transform || {};
  /** @type {Record<string, any>} */
  const values = {};
  const nothing = (/** @type {string} */ item) => ({ ok: /** @type {false} */ (false), code: /** @type {const} */ ('NOTHING_TO_SAVE'), item });
  if (items.has('textStyle')) { if (!text) return nothing('textStyle'); values.textStyle = pick(clip.style, STYLE_KEYS); }
  // 映像・画像で色を調整していないときは {}（適用すると、調整なしに戻る）
  if (items.has('color')) values.color = text ? pick(clip.style, COLOR_STYLE_KEYS) : copy((clip.look && clip.look.color) || {});
  if (items.has('position')) values.position = { x: t.positionX ?? 0, y: t.positionY ?? 0 };
  if (items.has('scale')) values.scale = { x: t.scaleX ?? 1, y: t.scaleY ?? 1 };
  const frames = Object.entries(clip.keyframes || {}).filter(([k, p]) => KEYFRAME_PROPERTIES.includes(k) && Array.isArray(p) && p.length);
  if (items.has('keyframes')) {
    if (!frames.length) return nothing('keyframes');
    values.keyframes = Object.fromEntries(frames.map(([k, p]) => [k, straight(copy(p))]));
  }
  if (items.has('curves')) {
    if (!frames.length) return nothing('curves');
    values.curves = Object.fromEntries(frames.map(([k, p]) => [k, /** @type {any[]} */ (p).map(x => pick(x, ['ease', 'path']))]));
  }
  const sha = values.textStyle && userFontOf(values.textStyle);
  const fonts = sha ? [{ sha256: sha, displayName: ((o.fonts || []).find(f => f.sha256 === sha) || { displayName: sha.slice(0, 8) }).displayName }] : [];
  const preset = { format: PRESET_FORMAT, id: o.id, name: String(o.name).trim(), kind: clip.kind, createdAt: o.now, values, fonts };
  return presetProblem(preset) ? { ok: false, code: 'INPUT_INVALID' } : { ok: true, preset };
}

/**
 * プリセットを同じ種類のクリップに適用するときに、書き換える値を返す（クリップは変えない）。
 * patch の style・transform・look は「その項目だけを上書き」、look.color と keyframes の各配列は「丸ごと置き換え」。
 * 進み方（curves）だけのときは、相手の点の順に当てる（点の多い方の余りは、そのまま）。
 * @param {any} preset @param {any} clip
 * @returns {{ok: true, patch: {style?: any, transform?: any, look?: any, keyframes?: any}, fonts: {sha256: string, displayName: string}[]} | {ok: false, code: 'PRESET_INVALID'|'KIND_MISMATCH'|'NOTHING_TO_APPLY'}}
 *   fonts は、この値が使う取り込みフォント。呼ぶ側は、端末にあるかを確かめ、編集データの fonts[] に足す
 */
export function presetValuesFor(preset, clip) {
  if (presetProblem(preset)) return { ok: false, code: 'PRESET_INVALID' };
  if (!isObj(clip) || clip.kind !== preset.kind) return { ok: false, code: 'KIND_MISMATCH' };
  const v = copy(preset.values), text = preset.kind === 'text';
  /** @type {any} */ const patch = {};
  if (v.textStyle) patch.style = { ...v.textStyle };
  if (v.color) { if (text) patch.style = { ...patch.style, ...v.color }; else patch.look = { color: v.color }; }
  if (v.position) patch.transform = { positionX: v.position.x, positionY: v.position.y };
  if (v.scale) patch.transform = { ...patch.transform, scaleX: v.scale.x, scaleY: v.scale.y };
  const frames = v.keyframes || {};
  for (const [prop, curves] of Object.entries(v.curves || {})) {
    const base = frames[prop] || (clip.keyframes && clip.keyframes[prop]);
    if (!base) continue;
    frames[prop] = copy(base).map((/** @type {any} */ p, /** @type {number} */ i) => {
      if (i >= /** @type {any[]} */ (curves).length) return p;
      const { ease, path, ...rest } = p;
      return { ...rest, .../** @type {any[]} */ (curves)[i] };
    });
  }
  if (Object.keys(frames).length) patch.keyframes = frames;
  if (!Object.keys(patch).length) return { ok: false, code: 'NOTHING_TO_APPLY' };
  return { ok: true, patch, fonts: copy(preset.fonts) };
}

/** patch を当てた新しいクリップ（元は変えない）。 @param {any} clip @param {{style?: any, transform?: any, look?: any, keyframes?: any}} patch */
export function applyPatch(clip, patch) {
  const next = copy(clip);
  for (const k of /** @type {const} */ (['style', 'transform', 'look', 'keyframes'])) if (patch[k]) next[k] = { ...next[k], ...copy(patch[k]) };
  return next;
}

/** ファイルに書き出す中身。 @param {any[]} presets */
export const presetFileText = presets => JSON.stringify({ format: FILE_FORMAT, presets }, null, 2) + '\n';

/**
 * ファイルを読む。1 つでもおかしければ、全部を断る。
 * @param {string} text @returns {{ok: true, presets: any[]} | {ok: false, code: 'FILE_TOO_LARGE'|'FILE_INVALID'|'FORMAT_UNKNOWN'|'PRESET_INVALID', field?: string}}
 */
export function readPresetFile(text) {
  if (typeof text !== 'string') return { ok: false, code: 'FILE_INVALID' };
  if (text.length > MAX_PRESET_FILE_BYTES || new TextEncoder().encode(text).length > MAX_PRESET_FILE_BYTES) return { ok: false, code: 'FILE_TOO_LARGE' };
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (_) { return { ok: false, code: 'FILE_INVALID' }; }
  if (!exactKeys(data, ['format', 'presets']) || data.format !== FILE_FORMAT) return { ok: false, code: 'FORMAT_UNKNOWN' };
  if (!Array.isArray(data.presets) || data.presets.length > MAX_PRESETS_PER_FILE) return { ok: false, code: 'FILE_INVALID' };
  for (const p of data.presets) { const field = presetProblem(p); if (field) return { ok: false, code: 'PRESET_INVALID', field }; }
  return { ok: true, presets: data.presets };
}
