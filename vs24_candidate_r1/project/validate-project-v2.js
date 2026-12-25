// 編集データ v1.1（schemaVersion 2）の検査。仕様: docs/design/project-model-v1.1.md
// v1 と同じ部分は、v2 で足した項目を外した写しを validateProject に渡して調べる（規則を 2 か所に書かない）。足した項目だけをここで調べる。
// validateProject（番号 1 だけ）は、番号 2 を今までどおり断る。両方を受け入れるのは validateAnyProject だけ。編集データは変更しない。

import { validateProject } from './validate-project.js';
import { linkedAudioTimes } from './linked-audio.js';
import { DEFAULT_TEXT_TRANSFORM, TEXT_ALIGNS, TEXT_FONT_ID, TEXT_RANGES } from './text-rules.js';

/** @typedef {import('./validate-project.js').ProjectValidationResult} ProjectValidationResult */
/** @typedef {import('./validate-project.js').ProjectValidationOptions} ProjectValidationOptions */

export const FOLLOW_MODES = Object.freeze(['follow-main', 'fixed']);
/** 使える文字の形（版つき）。知らないものは断る（別の形で代わりに描かない）。 */
export const FONT_IDS = Object.freeze([TEXT_FONT_ID]);
export { TEXT_ALIGNS };
/** 機械の仕様（project-model-v1.1.schema.json）に書いてある範囲。検査に使うのは、これより狭い TEXT_RANGES（text-rules.js。実際に描ける範囲）。仕様の値を直すまでの間だけ、2 つある。 */
export const TEXT_LIMITS = Object.freeze({
  textLength: Object.freeze([1, 500]), fontSizePx: Object.freeze([1, 4096]), strokeWidthPx: Object.freeze([0, 512]), lineHeight: Object.freeze([0.5, 3])
});

const TRANSFORM_KEYS = ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY'];
const STYLE_KEYS = ['fontId', 'fontSizePx', 'color', 'strokeColor', 'strokeWidthPx', 'align', 'lineHeight'];

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v @param {number} lo @param {number} hi */
const inRange = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** @param {unknown} v @returns {v is number} */
const isUs = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** @param {Record<string, any>} o @param {string[]} drop */
const without = (o, drop) => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k)));

/**
 * 文字の中身の誤り。無ければ null（中身そのものは、誤りの説明に入れない）。
 * @param {unknown} text @returns {'TEXT_EMPTY'|'TEXT_TOO_LONG'|'TEXT_INVALID'|null}
 */
export function textProblem(text) {
  // 目に見えない文字（空白・書式用の文字・ハングルや点字の空白）だけなら、空とみなす
  if (typeof text !== 'string' || text.replace(/[\s\p{Cc}\p{Cf}\p{Z}\u115f\u1160\u2800\u3164\uffa0]/gu, '') === '') return 'TEXT_EMPTY';
  if ([...text].length > TEXT_RANGES.textLength[1]) return 'TEXT_TOO_LONG';
  return /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(text) || /[\ud800-\udfff]/u.test(text) ? 'TEXT_INVALID' : null;
}

/** v2 で足した項目を外した、番号 1 の形の写し（検査用。並びの番号は変わらないので、誤りの場所もそのまま使える）。 @param {Record<string, any>} P */
function asV1(P) {
  /** @param {unknown} list */
  const tracks = list => (Array.isArray(list) ? list.map(t => (isObj(t) ? without(t, ['followMode']) : t)) : list);
  /** @param {unknown} s */
  const seq = s => {
    if (!isObj(s)) return s;
    const o = without(s, ['primaryVideoTrackId', 'textTracks']);
    if ('videoTracks' in o) o.videoTracks = tracks(o.videoTracks);
    if ('audioTracks' in o) o.audioTracks = tracks(o.audioTracks);
    return o;
  };
  return { ...P, schemaVersion: 1, renderSemanticsVersion: 1, ...(Array.isArray(P.sequences) ? { sequences: P.sequences.map(seq) } : {}) };
}

/**
 * 番号 2 の編集データを検査する（番号 2 だけを受け入れる）。
 * @param {unknown} project @param {ProjectValidationOptions} [options]
 * @returns {ProjectValidationResult}
 */
export function validateProjectV2(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 2) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 2' }] };
  const errors = validateProject(asV1(project), options).errors.slice();
  /** @param {string} code @param {string} path @param {string} message */
  const err = (code, path, message) => { if (errors.length < 1000) errors.push({ code, path, message }); };
  if (project.renderSemanticsVersion !== 2) err('VALUE_INVALID', '$.renderSemanticsVersion', 'renderSemanticsVersion は 2');
  /** @param {Record<string, any>} o @param {string[]} req @param {string} path */
  const keys = (o, req, path) => {
    for (const k of req) if (!(k in o)) err('MISSING_FIELD', path + '.' + k, k + ' がない');
    for (const k of Object.keys(o)) if (!req.includes(k)) err('UNKNOWN_FIELD', path + '.' + k, '仕様に無い項目 ' + k);
  };
  /** @param {unknown} v @param {string} path @param {Set<unknown>} seen @param {string} what */
  const uniqueId = (v, path, seen, what) => {
    if (typeof v !== 'string' || [...v].length < 1 || [...v].length > 256) { err('ID_INVALID', path, 'ID は 1〜256 文字の文字列'); return; }
    if (seen.has(v)) err('DUPLICATE_ID', path, what + ' ID ' + v + ' が重複（範囲: この Sequence の全種類）');
    seen.add(v);
  };
  const assets = new Map((Array.isArray(project.assets) ? project.assets : []).filter(isObj).map(a => [a.id, a]));

  /** @param {Record<string, any>} c @param {string} p */
  const textBody = (c, p) => {
    const problem = textProblem(c.text);
    if (problem) err(problem, p + '.text', '文字が、空・長すぎる・使えない制御文字や壊れた文字を含む、のどれか（改行は \\n だけ）');
    if (!isObj(c.style)) err('VALUE_INVALID', p + '.style', 'style がない');
    else {
      const s = c.style, q = p + '.style';
      keys(s, STYLE_KEYS, q);
      if (!FONT_IDS.includes(s.fontId)) err('FONT_UNKNOWN', q + '.fontId', '知らない fontId');
      for (const k of /** @type {const} */ (['fontSizePx', 'strokeWidthPx', 'lineHeight'])) {
        const [lo, hi] = TEXT_RANGES[k];
        if (!inRange(s[k], lo, hi)) err('VALUE_INVALID', q + '.' + k, lo + '〜' + hi + ' の数');
      }
      for (const k of ['color', 'strokeColor']) if (typeof s[k] !== 'string' || !/^#[0-9a-f]{6}$/.test(s[k])) err('VALUE_INVALID', q + '.' + k, '#rrggbb（小文字の 16 進）');
      if (!TEXT_ALIGNS.includes(s.align)) err('VALUE_INVALID', q + '.align', TEXT_ALIGNS.join(' / '));
    }
    if (!isObj(c.transform)) err('VALUE_INVALID', p + '.transform', 'transform がない');
    else {
      const t = c.transform, q = p + '.transform';
      keys(t, TRANSFORM_KEYS, q);
      for (const k of ['positionX', 'positionY']) if (!inRange(t[k], TEXT_RANGES.position[0], TEXT_RANGES.position[1])) err('VALUE_INVALID', q + '.' + k, TEXT_RANGES.position.join('〜') + ' の数');
      // 拡大・回転・透明度は、まだ描けない。描けないものを保存できないように、既定の値だけを通す
      for (const k of /** @type {const} */ (['scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY'])) if (t[k] !== DEFAULT_TEXT_TRANSFORM[k]) err('VALUE_INVALID', q + '.' + k, '文字で変えられるのは位置だけ（既定は ' + DEFAULT_TEXT_TRANSFORM[k] + '）');
    }
  };

  (Array.isArray(project.sequences) ? project.sequences : []).forEach((/** @type {unknown} */ s, /** @type {number} */ i) => {
    if (!isObj(s)) return;
    const p = '$.sequences[' + i + ']';
    const videoTracks = (Array.isArray(s.videoTracks) ? s.videoTracks : []), audioTracks = (Array.isArray(s.audioTracks) ? s.audioTracks : []);
    /** @param {unknown[]} list @returns {Record<string, any>[]} */
    const clipsIn = list => list.filter(isObj).flatMap(t => (Array.isArray(t.clips) ? t.clips.filter(isObj) : []));

    // 主の映像トラックと followMode
    if (!('primaryVideoTrackId' in s)) err('MISSING_FIELD', p + '.primaryVideoTrackId', 'primaryVideoTrackId がない');
    else if (typeof s.primaryVideoTrackId !== 'string' || !videoTracks.some(t => isObj(t) && t.id === s.primaryVideoTrackId)) err('PRIMARY_TRACK_NOT_FOUND', p + '.primaryVideoTrackId', '主の映像トラックが無い');
    /** @param {unknown[]} list @param {string} name */
    const follow = (list, name) => list.forEach((t, j) => {
      if (!isObj(t)) return;
      const q = p + '.' + name + '[' + j + '].followMode';
      if (name === 'videoTracks' && t.id === s.primaryVideoTrackId) { if ('followMode' in t) err('FOLLOW_MODE_INVALID', q, '主の映像トラックは followMode を持たない'); }
      else if (!FOLLOW_MODES.includes(t.followMode)) err('FOLLOW_MODE_INVALID', q, FOLLOW_MODES.join(' / ') + ' のどれか');
    });
    follow(videoTracks, 'videoTracks'); follow(audioTracks, 'audioTracks');

    // 文字
    const trackIds = new Set([...videoTracks, ...audioTracks].filter(isObj).map(t => t.id));
    const clipIds = new Set([...clipsIn(videoTracks), ...clipsIn(audioTracks)].map(c => c.id));
    const zOrders = new Set(videoTracks.filter(isObj).map(t => t.zOrder));
    if (!Array.isArray(s.textTracks)) err('VALUE_INVALID', p + '.textTracks', 'textTracks は配列');
    else {
      follow(s.textTracks, 'textTracks');
      s.textTracks.forEach((/** @type {unknown} */ t, /** @type {number} */ j) => {
        const tp = p + '.textTracks[' + j + ']';
        if (!isObj(t)) { err('NOT_OBJECT', tp, 'オブジェクトでない'); return; }
        keys(t, ['id', 'name', 'zOrder', 'enabled', 'followMode', 'clips'], tp);
        uniqueId(t.id, tp + '.id', trackIds, 'Track');
        if (typeof t.name !== 'string' || t.name === '') err('VALUE_INVALID', tp + '.name', '1 文字以上の文字列');
        if (typeof t.zOrder !== 'number' || !Number.isSafeInteger(t.zOrder)) err('VALUE_INVALID', tp + '.zOrder', '安全な整数');
        else if (zOrders.has(t.zOrder)) err('DUPLICATE_Z_ORDER', tp + '.zOrder', 'zOrder ' + t.zOrder + ' が映像・文字のトラックで重複');
        zOrders.add(t.zOrder);
        if (typeof t.enabled !== 'boolean') err('VALUE_INVALID', tp + '.enabled', '真偽値');
        if (!Array.isArray(t.clips)) { err('VALUE_INVALID', tp + '.clips', 'clips は配列'); return; }
        /** @type {Record<string, any>[]} */
        const ranges = [];
        t.clips.forEach((/** @type {unknown} */ c, /** @type {number} */ k) => {
          const cp = tp + '.clips[' + k + ']';
          if (!isObj(c)) { err('NOT_OBJECT', cp, 'オブジェクトでない'); return; }
          keys(c, ['kind', 'id', 'timelineStartUs', 'timelineEndUs', 'text', 'style', 'transform'], cp);
          if (c.kind !== 'text') err('VALUE_INVALID', cp + '.kind', '文字トラックのクリップは text');
          uniqueId(c.id, cp + '.id', clipIds, 'Clip');
          textBody(c, cp);
          let ok = true;
          for (const f of ['timelineStartUs', 'timelineEndUs']) if (!isUs(c[f])) { err('VALUE_INVALID', cp + '.' + f, '0 以上の安全な整数（マイクロ秒）'); ok = false; }
          if (ok && c.timelineStartUs >= c.timelineEndUs) { err('CLIP_RANGE_INVALID', cp, 'timelineStartUs < timelineEndUs でない'); ok = false; }
          if (ok) ranges.push(c);
        });
        ranges.sort((a, b) => a.timelineStartUs - b.timelineStartUs || a.timelineEndUs - b.timelineEndUs);
        for (let k = 1; k < ranges.length; k++) if (ranges[k].timelineStartUs < ranges[k - 1].timelineEndUs) err('TEXT_CLIP_OVERLAP', tp, '文字 ' + ranges[k - 1].id + ' と ' + ranges[k].id + ' が重なっている');
      });
    }

    // 映像と音の組: 1 つの組に絵は 1 つ、音は高々 1 つ。音の形は映像から決まる形とちょうど同じ
    /** @type {Map<string, Record<string, any>>} */
    const pictures = new Map(), sounds = new Map();
    for (const [list, map] of /** @type {const} */ ([[clipsIn(videoTracks), pictures], [clipsIn(audioTracks), sounds]])) {
      for (const c of list) {
        if (typeof c.linkedGroupId !== 'string') continue;
        if (map.has(c.linkedGroupId)) err('LINKED_GROUP_INVALID', p, '組 ' + c.linkedGroupId + ' に同じ種類のクリップが 2 つ以上ある');
        map.set(c.linkedGroupId, c);
      }
    }
    for (const g of new Set([...pictures.keys(), ...sounds.keys()])) {
      const v = pictures.get(g), a = sounds.get(g);
      if (!v || v.kind !== 'video') { if (a) err('LINKED_GROUP_INVALID', p, '組 ' + g + ' の音に、映像が無い'); continue; }
      if (v.sourceOutUs - v.sourceInUs !== v.timelineEndUs - v.timelineStartUs) { err('LINKED_SPEED_UNSUPPORTED', p, '組 ' + g + ' の映像が 1 倍の速さでない'); continue; }
      const want = linkedAudioTimes(v, assets.get(v.assetId));
      const same = a && want ? a.assetId === v.assetId && /** @type {const} */ (['streamId', 'timelineStartUs', 'timelineEndUs', 'sourceInUs', 'sourceOutUs']).every(k => a[k] === want[k]) : !a && !want;
      if (!same) err('LINKED_AUDIO_MISMATCH', p, '組 ' + g + ' の音が、映像の区間から決まる形と違う');
    }
  });
  return { valid: errors.length === 0, errors };
}

/**
 * 番号 1 と 2 を見分けて検査する入口。文字・BGM を扱える部品だけが使う（扱えない部品は validateProject のまま）。
 * 番号 1 の結果は validateProject とまったく同じ。
 * @param {unknown} project @param {ProjectValidationOptions} [options]
 * @returns {ProjectValidationResult}
 */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 2 ? validateProjectV2(project, options) : validateProject(project, options);
}
