// 番号 6（v1.5）の編集データの検査と、番号 1〜6 を見分ける入口。仕様: docs/design/project-model-v1.5.md
// 番号 6 で足した項目だけをここで調べ、それを外した写しを番号 5 の検査に渡す（規則を 2 か所に書かない）。編集データは変更しない。
// 範囲の数値は、どれも「実験的な初期値」。

import { validateProjectV5, validateAnyProject as validateUpToV5 } from './validate-project-v5.js';
import { TEXT_RANGES } from './text-rules.js';
import {
  AUDIO_EFFECTS, AUDIO_EFFECT_LIMIT, EQ_BAND_LIMIT, EQ_BAND_RANGES, EQ_BAND_TYPES,
  MASK_KEYFRAME_PROPERTIES, PEN_MASK_KEYS, PEN_POINT_KEYS, PEN_POINT_LIMITS, PEN_SHAPE
} from './v6.js';

/** @typedef {import('./validate-project.js').ProjectValidationResult} ProjectValidationResult */
/** @typedef {import('./validate-project.js').ProjectValidationOptions} ProjectValidationOptions */

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const inRange = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isInt = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isSafeInteger(v);
/** @param {Record<string, any>} o @param {readonly string[]} drop */
const without = (o, drop) => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k)));
/** 配列なら 1 つずつ fn を当て、配列でなければそのまま（番号 5 の検査が断る）。 @param {unknown} v @param {(x: any, i: number) => any} fn */
const each = (v, fn) => (Array.isArray(v) ? v.map(fn) : v);

/**
 * 番号 6 の編集データを検査する（番号 6 だけを受け入れる）。
 * @param {unknown} project @param {ProjectValidationOptions} [options]
 * @returns {ProjectValidationResult}
 */
export function validateProjectV6(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 6) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 6' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  /** @param {string} path @param {string} message @param {string} [code] */
  const err = (path, message, code = 'VALUE_INVALID') => { if (own.length < 1000) own.push({ code, path, message }); };
  if (project.renderSemanticsVersion !== 6) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 6');

  /** 必須と任意の項目を調べる。オブジェクトでなければ false。 @param {unknown} v @param {readonly string[]} req @param {readonly string[]} opt @param {string} path @returns {v is Record<string, any>} */
  const shape = (v, req, opt, path) => {
    if (!isObj(v)) { err(path, 'オブジェクトでない', 'NOT_OBJECT'); return false; }
    for (const k of req) if (!(k in v)) err(path + '.' + k, k + ' がない', 'MISSING_FIELD');
    for (const k of Object.keys(v)) if (!req.includes(k) && !opt.includes(k)) err(path + '.' + k, '仕様に無い項目 ' + k, 'UNKNOWN_FIELD');
    return true;
  };
  /** @param {Record<string, any>} o @param {string} k @param {readonly number[]} range @param {string} path */
  const num = (o, k, range, path) => { if (k in o && !inRange(o[k], range[0], range[1])) err(path + '.' + k, range[0] + '〜' + range[1] + ' の数'); };

  /** ペンの形の点。 @param {unknown} points @param {string} path */
  const penPoints = (points, path) => {
    if (!Array.isArray(points) || points.length < PEN_POINT_LIMITS.min || points.length > PEN_POINT_LIMITS.max) { err(path, '点は ' + PEN_POINT_LIMITS.min + '〜' + PEN_POINT_LIMITS.max + ' 個の配列'); return; }
    points.forEach((point, i) => {
      const p = path + '[' + i + ']';
      if (!shape(point, PEN_POINT_KEYS, [], p)) return;
      if ('mode' in point && point.mode !== 'corner' && point.mode !== 'smooth') err(p + '.mode', 'corner か smooth');
      for (const k of ['x', 'y']) num(point, k, [0, 1], p);
      for (const k of ['inX', 'inY', 'outX', 'outY']) num(point, k, [-1, 1], p);
    });
  };
  /** 見た目。外した写しを返す（番号 5 の検査は points を知らない）。 @param {unknown} look @param {string} path */
  const stripLook = (look, path) => {
    if (!isObj(look) || !isObj(look.mask)) return look;
    const m = look.mask, p = path + '.mask';
    if (m.shape !== PEN_SHAPE) { if ('points' in m) err(p + '.points', 'points は、shape が pen のときだけ', 'UNKNOWN_FIELD'); }
    else {
      if (!('points' in m)) err(p + '.points', 'points がない', 'MISSING_FIELD'); else penPoints(m.points, p + '.points');
      for (const k of Object.keys(m)) if (!PEN_MASK_KEYS.includes(k)) err(p + '.' + k, 'ペンの形には使わない項目 ' + k, 'UNKNOWN_FIELD');
    }
    return { ...look, mask: without(m, ['points']) };
  };
  /** マスクの動きの点。 @param {string} property @param {unknown} points @param {string} path */
  const maskKeyframes = (property, points, path) => {
    if (!Array.isArray(points) || points.length < 1 || points.length > 1000) { err(path, '点は 1〜1000 個の配列'); return; }
    const pair = property !== 'maskRotation';
    let last = -Infinity;
    points.forEach((point, i) => {
      const q = path + '[' + i + ']';
      if (!shape(point, pair ? ['timeUs', 'x', 'y'] : ['timeUs', 'value'], ['ease'], q)) return;
      if (!isInt(point.timeUs)) err(q + '.timeUs', '安全な整数（マイクロ秒。クリップの始まりから）');
      else if (point.timeUs <= last) err(q + '.timeUs', '点は時刻の順（同じ時刻は置けない）');
      else last = point.timeUs;
      if (property === 'maskPosition') { num(point, 'x', TEXT_RANGES.position, q); num(point, 'y', TEXT_RANGES.position, q); }
      else if (property === 'maskScale') { for (const k of ['x', 'y']) if (!inRange(point[k], 0, 100) || point[k] === 0) err(q + '.' + k, '0 より大きく 100 以下の数'); }
      else num(point, 'value', [-360000, 360000], q);
      if ('ease' in point && point.ease !== 'hold') {
        const e = point.ease;
        if (!Array.isArray(e) || e.length !== 4 || !inRange(e[0], 0, 1) || !inRange(e[2], 0, 1) || !inRange(e[1], -10, 10) || !inRange(e[3], -10, 10)) err(q + '.ease', "'hold' か、3 次ベジェの 4 つの数 [x1, y1, x2, y2]（x は 0〜1）");
      }
    });
  };
  /** 音の加工の並び。 @param {unknown} v @param {string} path */
  const effects = (v, path) => {
    if (!Array.isArray(v) || v.length < 1 || v.length > AUDIO_EFFECT_LIMIT) { err(path, '1〜' + AUDIO_EFFECT_LIMIT + ' 個の配列'); return; }
    v.forEach((effect, i) => {
      const p = path + '[' + i + ']';
      if (!isObj(effect)) { err(p, 'オブジェクトでない', 'NOT_OBJECT'); return; }
      if (typeof effect.type !== 'string' || !Object.prototype.hasOwnProperty.call(AUDIO_EFFECTS, effect.type)) { err(p + '.type', '知らない種類'); return; }
      const rule = AUDIO_EFFECTS[effect.type];
      shape(effect, ['type', ...(rule.required || [])], [...Object.keys(rule.ranges), ...(effect.type === 'equalizer' ? ['bands'] : [])], p);
      for (const [k, range] of Object.entries(rule.ranges)) num(effect, k, /** @type {number[]} */ (range), p);
      if (effect.type !== 'equalizer' || !('bands' in effect)) return;
      const bands = effect.bands;
      if (!Array.isArray(bands) || bands.length < 1 || bands.length > EQ_BAND_LIMIT) { err(p + '.bands', '1〜' + EQ_BAND_LIMIT + ' 本の配列'); return; }
      bands.forEach((band, j) => {
        const q = p + '.bands[' + j + ']';
        if (!shape(band, ['frequency', 'gainDb'], ['type', 'q'], q)) return;
        if ('type' in band && !EQ_BAND_TYPES.includes(band.type)) err(q + '.type', EQ_BAND_TYPES.join(' / ') + ' のどれか');
        for (const [k, range] of Object.entries(EQ_BAND_RANGES)) num(band, k, /** @type {number[]} */ (range), q);
      });
    });
  };

  // ---- 外した写しを作りながら、足した項目を調べる ----
  /** @type {{sequence: number, track: number, clip: number, path: string, look: any}[]} */ const covers = [];
  const sequences = each(project.sequences, (s, i) => {
    if (!isObj(s)) return s;
    const sp = '$.sequences[' + i + ']';
    const videoTracks = each(s.videoTracks, (t, j) => (!isObj(t) ? t : { ...t, clips: each(t.clips, (c, k) => {
      if (!isObj(c)) return c;
      const p = sp + '.videoTracks[' + j + '].clips[' + k + ']';
      let o = c;
      if ('reversed' in c) {
        if (c.reversed !== true) err(p + '.reversed', 'reversed は true だけ（使わなければ書かない）');
        if (c.kind !== 'video') err(p + '.reversed', '逆再生は動画だけ');
        o = without(o, ['reversed']);
      }
      // 場面の一部だけのモザイク・ぼかし。見た目の形の検査は、下で番号 5 の検査を借りる
      if ('cover' in c) {
        const q = p + '.cover';
        if (t.id !== s.primaryVideoTrackId) err(q, '場面の一部だけのモザイク・ぼかしは、主の段の場面だけ', 'UNKNOWN_FIELD');
        if (shape(c.cover, ['mask'], ['mosaic', 'blur', 'keyframes'], q)) {
          if (!('mosaic' in c.cover) && !('blur' in c.cover)) err(q, 'mosaic か blur が要る', 'MISSING_FIELD');
          covers.push({ sequence: i, track: j, clip: k, path: q, look: stripLook(without(c.cover, ['keyframes']), q) });
          if ('keyframes' in c.cover && shape(c.cover.keyframes, [], MASK_KEYFRAME_PROPERTIES, q + '.keyframes')) {
            for (const name of MASK_KEYFRAME_PROPERTIES) if (name in c.cover.keyframes) maskKeyframes(name, c.cover.keyframes[name], q + '.keyframes.' + name);
          }
        }
        o = without(o, ['cover']);
      }
      if ('look' in o) o = { ...o, look: stripLook(o.look, p + '.look') };
      if (isObj(o.keyframes)) {
        const used = MASK_KEYFRAME_PROPERTIES.filter(name => name in o.keyframes);
        for (const name of used) maskKeyframes(name, o.keyframes[name], p + '.keyframes.' + name);
        if (used.length) {
          if (!isObj(c.look) || !isObj(c.look.mask)) err(p + '.keyframes', 'マスクの動きは、マスクのあるクリップだけ', 'MASK_REQUIRED');
          o = { ...o, keyframes: without(o.keyframes, MASK_KEYFRAME_PROPERTIES) };
        }
      }
      return o;
    }) }));
    const audioTracks = each(s.audioTracks, (t, j) => (!isObj(t) ? t : { ...t, clips: each(t.clips, (c, k) => {
      if (!isObj(c) || !('effects' in c)) return c;
      effects(c.effects, sp + '.audioTracks[' + j + '].clips[' + k + '].effects');
      return without(c, ['effects']);
    }) }));
    return { ...s, videoTracks, audioTracks };
  });

  const base = validateProjectV5({ ...project, schemaVersion: 5, renderSemanticsVersion: 5, sequences }, options).errors;
  // cover の中のマスク・モザイク・ぼかしは、見た目（look）と同じ決まり
  for (const c of covers) {
    const copied = /** @type {any} */ (JSON.parse(JSON.stringify(sequences)));
    copied[c.sequence].videoTracks[c.track].clips[c.clip].look = c.look;
    const at = '$.sequences[' + c.sequence + '].videoTracks[' + c.track + '].clips[' + c.clip + '].look';
    for (const e of validateProjectV5({ ...project, schemaVersion: 5, renderSemanticsVersion: 5, sequences: copied }, options).errors) {
      if (e.path.startsWith(at)) own.push({ ...e, path: c.path + e.path.slice(at.length) });
    }
  }
  const errors = [...base, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/**
 * 番号 1〜6 を見分けて検査する入口。文字・BGM を扱える部品だけが使う（扱えない部品は validateProject のまま）。
 * @param {unknown} project @param {ProjectValidationOptions} [options]
 * @returns {ProjectValidationResult}
 */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 6 ? validateProjectV6(project, options) : validateUpToV5(project, options);
}
