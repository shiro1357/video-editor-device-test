// 番号 5（v1.4）の編集データの検査と、番号 1〜5 を見分ける入口。仕様: docs/design/project-model-v1.4.md
// 番号 5 で足した項目だけをここで調べ、それを外した写しを番号 4 の検査に渡す（規則を 2 か所に書かない）。編集データは変更しない。
// 範囲の数値は、どれも「実験的な初期値」。

import { tachieSettingErrors } from './tachie-setting.js';
import { validateProject } from './validate-project.js';
import { validateProjectV2, validateProjectV3, validateProjectV4 } from './validate-project-v2.js';
import { DEFAULT_TEXT_TRANSFORM, TEXT_ALIGNS, TEXT_DECOR_KEYS, TEXT_FONT_ID, TEXT_RANGES } from './text-rules.js';
import {
  AUDIO_CHANNELS, AUDIO_EXTRA_KEYS, BACKGROUNDS, BLEND_MODES, COLOR_KEYS, FRAME_FITS, KEYFRAME_PROPERTIES, PICTURE_EXTRA_KEYS,
  OTHER_TRACK_EXTRA_KEYS, PROJECT_EXTRA_KEYS, SEQUENCE_EXTRA_KEYS, SPEED_LIMITS, TEXT_EXTRA_KEYS, USER_FONT_PREFIX, VIDEO_TRACK_EXTRA_KEYS, userFontOf
} from './v5.js';

/** @typedef {import('./validate-project.js').ProjectValidationResult} ProjectValidationResult */
/** @typedef {import('./validate-project.js').ProjectValidationOptions} ProjectValidationOptions */

/** 効果・動き・切り替え・図形の「種類の名前」の形。名前の一覧は、まだ決めない。 */
export const TYPE_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const TRANSFORM_KEYS = Object.keys(DEFAULT_TEXT_TRANSFORM);

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const inRange = (/** @type {unknown} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isInt = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isSafeInteger(v);
/** @param {Record<string, any>} o @param {readonly string[]} drop */
const without = (o, drop) => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k)));
/** 配列なら 1 つずつ fn を当て、配列でなければそのまま（番号 4 の検査が断る）。 @param {unknown} v @param {(x: any, i: number) => any} fn */
const each = (v, fn) => (Array.isArray(v) ? v.map(fn) : v);

/**
 * 番号 5 の編集データを検査する（番号 5 だけを受け入れる）。
 * @param {unknown} project @param {ProjectValidationOptions} [options]
 * @returns {ProjectValidationResult}
 */
export function validateProjectV5(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 5) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 5' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  /** @param {string} path @param {string} message @param {string} [code] */
  const err = (path, message, code = 'VALUE_INVALID') => { if (own.length < 1000) own.push({ code, path, message }); };
  if (project.renderSemanticsVersion !== 5) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 5');

  /** 必須と任意の項目を調べる。オブジェクトでなければ false。 @param {unknown} v @param {readonly string[]} req @param {readonly string[]} opt @param {string} path @returns {v is Record<string, any>} */
  const shape = (v, req, opt, path) => {
    if (!isObj(v)) { err(path, 'オブジェクトでない', 'NOT_OBJECT'); return false; }
    for (const k of req) if (!(k in v)) err(path + '.' + k, k + ' がない', 'MISSING_FIELD');
    for (const k of Object.keys(v)) if (!req.includes(k) && !opt.includes(k)) err(path + '.' + k, '仕様に無い項目 ' + k, 'UNKNOWN_FIELD');
    return true;
  };
  /** @param {Record<string, any>} o @param {string} k @param {number} lo @param {number} hi @param {string} path */
  const num = (o, k, lo, hi, path) => { if (k in o && !inRange(o[k], lo, hi)) err(path + '.' + k, lo + '〜' + hi + ' の数'); };
  /** @param {unknown} v @param {string} path @param {number} [max] @param {number} [min] */
  const str = (v, path, max = 256, min = 1) => { if (typeof v !== 'string' || [...v].length < min || [...v].length > max) err(path, min + '〜' + max + ' 文字の文字列'); };
  /** @param {unknown} v @param {readonly string[]} values @param {string} path */
  const oneOf = (v, values, path) => { if (typeof v !== 'string' || !values.includes(v)) err(path, values.join(' / ') + ' のどれか'); };
  /** @param {unknown} v @param {string} path */
  const typeName = (v, path) => { if (typeof v !== 'string' || !TYPE_NAME.test(v)) err(path, '種類の名前（小文字・数字・ハイフン、64 文字まで）'); };
  /** @param {unknown} v @param {string} path */
  const color = (v, path) => { if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/.test(v)) err(path, '#rrggbb（小文字の 16 進）'); };
  /** 配列の中の印の重複を調べる。 @param {Set<unknown>} seen @param {unknown} v @param {string} path */
  const unique = (seen, v, path) => { if (seen.has(v)) err(path, '重複している', 'DUPLICATE_ID'); seen.add(v); };

  // ---- 取り込んだフォント ----
  /** @type {Set<unknown>} */
  const fonts = new Set();
  if ('fonts' in project) {
    if (!Array.isArray(project.fonts)) err('$.fonts', '配列');
    else project.fonts.forEach((/** @type {unknown} */ f, /** @type {number} */ i) => {
      const p = '$.fonts[' + i + ']';
      if (!shape(f, ['sha256', 'displayName'], [], p)) return;
      if (typeof f.sha256 !== 'string' || !SHA256.test(f.sha256)) err(p + '.sha256', '小文字の 16 進 64 桁');
      unique(fonts, f.sha256, p + '.sha256');
      str(f.displayName, p + '.displayName', 1024);
    });
  }
  /** 文字の見た目の fontId。取り込んだフォントは一覧にあることを調べ、番号 4 の検査には同梱の名前で渡す。 @param {any} style @param {string} path */
  const fontStyle = (style, path) => {
    const sha = userFontOf(style);
    if (sha === null) return style;
    if (!fonts.has(sha)) err(path + '.fontId', 'fonts に無いフォント', 'FONT_UNKNOWN');
    return { ...style, fontId: TEXT_FONT_ID };
  };

  // ---- キャラクター ----
  /** @type {Set<unknown>} */
  const characters = new Set();
  if ('characters' in project) {
    if (!Array.isArray(project.characters)) err('$.characters', '配列');
    else project.characters.forEach((/** @type {unknown} */ c, /** @type {number} */ i) => {
      const p = '$.characters[' + i + ']';
      if (!shape(c, ['id', 'name'], ['subtitleStyle', 'voice', 'tachie'], p)) return;
      if ('tachie' in c) for (const m of tachieSettingErrors(c.tachie)) err(p + '.tachie', m);
      str(c.id, p + '.id'); str(c.name, p + '.name');
      unique(characters, c.id, p + '.id');
      if ('subtitleStyle' in c) {
        const q = p + '.subtitleStyle';
        const s = isObj(c.subtitleStyle) ? fontStyle(c.subtitleStyle, q) : c.subtitleStyle;
        if (shape(s, ['fontId', 'fontSizePx', 'color', 'strokeColor', 'strokeWidthPx', 'align', 'lineHeight'], [], q)) {
          if (s.fontId !== TEXT_FONT_ID) err(q + '.fontId', '知らない fontId', 'FONT_UNKNOWN');
          for (const k of /** @type {const} */ (['fontSizePx', 'strokeWidthPx', 'lineHeight'])) num(s, k, TEXT_RANGES[k][0], TEXT_RANGES[k][1], q);
          color(s.color, q + '.color'); color(s.strokeColor, q + '.strokeColor');
          oneOf(s.align, TEXT_ALIGNS, q + '.align');
        }
      }
      if ('voice' in c && shape(c.voice, ['engine', 'speaker'], [], p + '.voice')) { str(c.voice.engine, p + '.voice.engine'); str(c.voice.speaker, p + '.voice.speaker'); }
    });
  }

  // ---- クリップの項目 ----
  /** @param {unknown} v @param {string} path */
  const look = (v, path) => {
    if (!shape(v, [], ['flipHorizontal', 'flipVertical', 'crop', 'blendMode', 'color', 'mask', 'chromaKey', 'mosaic', 'blur'], path)) return;
    for (const k of ['flipHorizontal', 'flipVertical']) if (k in v && typeof v[k] !== 'boolean') err(path + '.' + k, '真偽値');
    if ('blendMode' in v) oneOf(v.blendMode, BLEND_MODES, path + '.blendMode');
    if ('crop' in v && shape(v.crop, [], ['left', 'right', 'top', 'bottom', 'tiltDeg'], path + '.crop')) {
      const c = v.crop, p = path + '.crop';
      for (const k of ['left', 'right', 'top', 'bottom']) num(c, k, 0, 1, p);
      num(c, 'tiltDeg', -45, 45, p);
      if ((c.left || 0) + (c.right || 0) >= 1 || (c.top || 0) + (c.bottom || 0) >= 1) err(p, '向かい合う 2 辺の合計は 1 より小さくする');
    }
    if ('color' in v && shape(v.color, [], COLOR_KEYS, path + '.color')) for (const k of COLOR_KEYS) num(v.color, k, k === 'hue' ? -180 : -100, k === 'hue' ? 180 : 100, path + '.color');
    if ('mask' in v && shape(v.mask, ['shape'], ['feather', 'cornerRadius', 'centerX', 'centerY', 'width', 'height', 'rotationDeg', 'invert'], path + '.mask')) {
      const m = v.mask, p = path + '.mask';
      if ('shape' in m) typeName(m.shape, p + '.shape');
      num(m, 'feather', 0, 1, p); num(m, 'cornerRadius', 0, 1, p); num(m, 'centerX', -2, 2, p); num(m, 'centerY', -2, 2, p);
      num(m, 'width', 0, 4, p); num(m, 'height', 0, 4, p); num(m, 'rotationDeg', -360, 360, p);
      if ('invert' in m && typeof m.invert !== 'boolean') err(p + '.invert', '真偽値');
    }
    if ('chromaKey' in v && shape(v.chromaKey, ['color', 'strength', 'softness'], [], path + '.chromaKey')) {
      const p = path + '.chromaKey';
      if ('color' in v.chromaKey) color(v.chromaKey.color, p + '.color');
      num(v.chromaKey, 'strength', 0, 1, p); num(v.chromaKey, 'softness', 0, 1, p);
    }
    if ('mosaic' in v && shape(v.mosaic, ['blockPx'], [], path + '.mosaic')) num(v.mosaic, 'blockPx', 1, 1000, path + '.mosaic');
    if ('blur' in v && shape(v.blur, ['radiusPx'], [], path + '.blur')) num(v.blur, 'radiusPx', 0, 1000, path + '.blur');
  };
  /** @param {unknown} v @param {string} path @param {number} len クリップの長さ */
  const animation = (v, path, len) => {
    if (!shape(v, [], ['in', 'loop', 'out'], path)) return;
    for (const k of ['in', 'loop', 'out']) {
      if (!(k in v) || !shape(v[k], ['type', 'durationUs'], k === 'loop' ? ['phaseUs'] : [], path + '.' + k)) continue;
      const a = v[k], p = path + '.' + k;
      typeName(a.type, p + '.type');
      if (!isInt(a.durationUs) || a.durationUs < 1) err(p + '.durationUs', '1 以上の安全な整数（マイクロ秒）');
      if ('phaseUs' in a && !(isInt(a.phaseUs) && a.phaseUs >= 0 && a.phaseUs < a.durationUs)) err(p + '.phaseUs', '0 以上、durationUs より小さい整数');
    }
    const edge = (/** @type {any} */ a) => (isObj(a) && isInt(a.durationUs) ? a.durationUs : 0);
    if (edge(v.in) + edge(v.out) > len) err(path, 'in と out の長さの合計が、クリップの長さを超える');
  };
  /** @param {unknown} v @param {string} path */
  const keyframes = (v, path) => {
    if (!shape(v, [], KEYFRAME_PROPERTIES, path)) return;
    for (const prop of KEYFRAME_PROPERTIES) {
      if (!(prop in v)) continue;
      const points = v[prop], p = path + '.' + prop;
      if (!Array.isArray(points) || points.length < 1 || points.length > 1000) { err(p, '点は 1〜1000 個の配列'); continue; }
      const pair = prop === 'position' || prop === 'scale';
      let last = -Infinity;
      points.forEach((point, i) => {
        const q = p + '[' + i + ']';
        if (!shape(point, pair ? ['timeUs', 'x', 'y'] : ['timeUs', 'value'], prop === 'position' ? ['ease', 'path'] : ['ease'], q)) return;
        if (!isInt(point.timeUs)) err(q + '.timeUs', '安全な整数（マイクロ秒。クリップの始まりから）');
        else if (point.timeUs <= last) err(q + '.timeUs', '点は時刻の順（同じ時刻は置けない）');
        else last = point.timeUs;
        if (prop === 'position') { num(point, 'x', TEXT_RANGES.position[0], TEXT_RANGES.position[1], q); num(point, 'y', TEXT_RANGES.position[0], TEXT_RANGES.position[1], q); }
        else if (prop === 'scale') { for (const k of ['x', 'y']) if (!inRange(point[k], 0, 100) || point[k] === 0) err(q + '.' + k, '0 より大きく 100 以下の数'); }
        else if (prop === 'rotation') num(point, 'value', -360000, 360000, q);
        else num(point, 'value', 0, 1, q);
        if ('ease' in point && point.ease !== 'hold') {
          const e = point.ease;
          if (!Array.isArray(e) || e.length !== 4 || !inRange(e[0], 0, 1) || !inRange(e[2], 0, 1) || !inRange(e[1], -10, 10) || !inRange(e[3], -10, 10)) err(q + '.ease', "'hold' か、3 次ベジェの 4 つの数 [x1, y1, x2, y2]（x は 0〜1）");
        }
        if ('path' in point && shape(point.path, ['x1', 'y1', 'x2', 'y2'], [], q + '.path')) for (const k of ['x1', 'y1', 'x2', 'y2']) num(point.path, k, -65536, 65536, q + '.path');
      });
    }
  };

  // ---- 外した写しを作りながら、足した項目を調べる ----
  const sequences = each(project.sequences, (s, i) => {
    if (!isObj(s)) return s;
    const sp = '$.sequences[' + i + ']';
    if ('fit' in s) oneOf(s.fit, FRAME_FITS, sp + '.fit');
    if ('background' in s) oneOf(s.background, BACKGROUNDS, sp + '.background');
    const length = (/** @type {any} */ c) => c.timelineEndUs - c.timelineStartUs;
    /** 段の消音・ロック。外した写しを返す。 @param {Record<string, any>} t @param {readonly string[]} keys @param {string} path */
    const trackExtras = (t, keys, path) => {
      for (const k of keys) if (k in t && typeof t[k] !== 'boolean') err(path + '.' + k, '真偽値');
      return without(t, keys);
    };
    if ('markers' in s) markers(s.markers, sp + '.markers');
    const videoTracks = each(s.videoTracks, (t, j) => (!isObj(t) ? t : { ...trackExtras(t, t.id === s.primaryVideoTrackId ? OTHER_TRACK_EXTRA_KEYS : VIDEO_TRACK_EXTRA_KEYS, sp + '.videoTracks[' + j + ']'), clips: each(t.clips, (c, k) => {
      if (!isObj(c)) return c;
      const p = sp + '.videoTracks[' + j + '].clips[' + k + ']', main = t.id === s.primaryVideoTrackId;
      if ('look' in c) look(c.look, p + '.look');
      if ('animation' in c) animation(c.animation, p + '.animation', length(c));
      if ('keyframes' in c) keyframes(c.keyframes, p + '.keyframes');
      if ('transitionType' in c) {
        typeName(c.transitionType, p + '.transitionType');
        if (!main || !(c.crossfadeInUs > 0)) err(p + '.transitionType', '前の場面と混ざる場面（crossfadeInUs が 0 より大きい）だけに付けられる');
      }
      if (c.kind === 'video' && isInt(c.sourceInUs) && isInt(c.sourceOutUs) && length(c) > 0) {
        const source = c.sourceOutUs - c.sourceInUs;
        // 丸めの 1 マイクロ秒までは許す
        if (source < length(c) * SPEED_LIMITS.min - 1 || source > length(c) * SPEED_LIMITS.max + SPEED_LIMITS.max) err(p, '速さは 10 %〜10000 %', 'SPEED_OUT_OF_RANGE');
      }
      // 番号 6 の項目は、番号 6 の検査が先に外して渡す。ここに来るのは古い番号に書かれたものだけ
      for (const k of ['reversed', 'cover', 'speedCurve', 'keyframeLoop', 'noiseReduction']) if (k in c) err(p + '.' + k, '知らない項目', 'UNKNOWN_FIELD');
      return without(c, PICTURE_EXTRA_KEYS);
    }) }));
    const audioTracks = each(s.audioTracks, (t, j) => (!isObj(t) ? t : { ...trackExtras(t, OTHER_TRACK_EXTRA_KEYS, sp + '.audioTracks[' + j + ']'), clips: each(t.clips, (c, k) => {
      if (!isObj(c)) return c;
      const p = sp + '.audioTracks[' + j + '].clips[' + k + ']';
      num(c, 'gainDb', -60, 24, p);
      if ('channel' in c) oneOf(c.channel, AUDIO_CHANNELS, p + '.channel');
      return without(c, AUDIO_EXTRA_KEYS);
    }) }));
    const textTracks = each(s.textTracks, (t, j) => (!isObj(t) ? t : { ...trackExtras(t, OTHER_TRACK_EXTRA_KEYS, sp + '.textTracks[' + j + ']'), clips: each(t.clips, (c, k) => {
      if (!isObj(c)) return c;
      const p = sp + '.textTracks[' + j + '].clips[' + k + ']';
      if ('animation' in c) animation(c.animation, p + '.animation', length(c));
      if ('keyframes' in c) keyframes(c.keyframes, p + '.keyframes');
      const o = without(c, TEXT_EXTRA_KEYS);
      if (isObj(o.style)) {
        for (const key of TEXT_DECOR_KEYS) if (key in o.style) color(o.style[key], p + '.style.' + key);
        o.style = without(fontStyle(o.style, p + '.style'), TEXT_DECOR_KEYS);
      }
      // 文字の位置のほかの変形は、番号 5 では持てる。番号 4 の検査には既定の値で渡す
      const x = o.transform;
      if (isObj(x) && TRANSFORM_KEYS.every(key => key in x)) {
        const q = p + '.transform';
        for (const key of ['scaleX', 'scaleY']) if (!inRange(x[key], 0, 100) || x[key] === 0) err(q + '.' + key, '0 より大きく 100 以下の数');
        num(x, 'rotationDeg', -360000, 360000, q);
        for (const key of ['opacity', 'anchorX', 'anchorY']) num(x, key, 0, 1, q);
        o.transform = { ...x, ...without(DEFAULT_TEXT_TRANSFORM, ['positionX', 'positionY']) };
      }
      return o;
    }) }));
    if ('voiceGroups' in s) voiceGroups(s, sp + '.voiceGroups');
    return { ...without(s, SEQUENCE_EXTRA_KEYS), videoTracks, audioTracks, textTracks };
  });

  /** マーカー。 @param {unknown} v @param {string} path */
  function markers(v, path) {
    if (!Array.isArray(v) || v.length > 1000) { err(path, '1000 個までの配列'); return; }
    /** @type {Set<unknown>} */ const ids = new Set();
    v.forEach((m, i) => {
      const p = path + '[' + i + ']';
      if (!shape(m, ['id', 'timeUs'], ['name', 'color'], p)) return;
      str(m.id, p + '.id');
      unique(ids, m.id, p + '.id');
      if (!isInt(m.timeUs) || m.timeUs < 0) err(p + '.timeUs', '0 以上の安全な整数（マイクロ秒）');
      if ('name' in m) str(m.name, p + '.name', 256, 0);
      if ('color' in m) color(m.color, p + '.color');
    });
  }

  /** 声と字幕の組。 @param {Record<string, any>} s @param {string} path */
  function voiceGroups(s, path) {
    if (!Array.isArray(s.voiceGroups)) { err(path, '配列'); return; }
    /** @param {unknown} tracks @returns {Map<unknown, {clip: any, track: any}>} */
    const clips = tracks => new Map((Array.isArray(tracks) ? tracks : []).filter(isObj).flatMap(t => (Array.isArray(t.clips) ? t.clips.filter(isObj).map(c => /** @type {[unknown, {clip: any, track: any}]} */ ([c.id, { clip: c, track: t }])) : [])));
    const texts = clips(s.textTracks), audios = clips(s.audioTracks);
    /** @type {Set<unknown>} */ const ids = new Set();
    /** @type {Set<unknown>} */ const used = new Set();
    s.voiceGroups.forEach((/** @type {unknown} */ g, /** @type {number} */ i) => {
      const p = path + '[' + i + ']';
      if (!shape(g, ['id', 'textClipId', 'audioClipId', 'voice'], ['characterId'], p)) return;
      str(g.id, p + '.id');
      unique(ids, g.id, p + '.id');
      const text = texts.get(g.textClipId), audio = audios.get(g.audioClipId);
      if (!text) err(p + '.textClipId', '文字のクリップが無い', 'VOICE_GROUP_INVALID');
      if (!audio || audio.clip.linkedGroupId !== undefined) err(p + '.audioClipId', '音のクリップが無い（動画の音は組にできない）', 'VOICE_GROUP_INVALID');
      for (const [k, v] of [['textClipId', g.textClipId], ['audioClipId', g.audioClipId]]) unique(used, v, p + '.' + k);
      if (text && audio) {
        if (text.clip.timelineStartUs !== audio.clip.timelineStartUs || text.clip.timelineEndUs !== audio.clip.timelineEndUs) err(p, '組の文字と音は、始まりと終わりが同じ', 'VOICE_GROUP_INVALID');
        if (text.track.followMode !== audio.track.followMode) err(p, '組の文字と音のトラックは、followMode が同じ', 'VOICE_GROUP_INVALID');
      }
      if ('characterId' in g && !characters.has(g.characterId)) err(p + '.characterId', 'キャラクターが無い', 'VOICE_GROUP_INVALID');
      const q = p + '.voice';
      if (!shape(g.voice, ['version', 'engine', 'speaker', 'line'], ['reading', 'speed', 'pitch', 'intonation', 'volume', 'expression'], q)) return;
      const v = g.voice;
      if (!isInt(v.version) || v.version < 1) err(q + '.version', '1 以上の整数');
      str(v.engine, q + '.engine'); str(v.speaker, q + '.speaker'); str(v.line, q + '.line', 500);
      if ('reading' in v) str(v.reading, q + '.reading', 2000, 0);
      if ('expression' in v) str(v.expression, q + '.expression');
      for (const k of ['speed', 'pitch', 'intonation', 'volume']) num(v, k, -100, 100, q);
    });
  }

  const base = validateProjectV4({ ...without(project, PROJECT_EXTRA_KEYS), schemaVersion: 4, renderSemanticsVersion: 4, sequences }, options).errors;
  const errors = [...base, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/**
 * 番号 1〜5 を見分けて検査する入口。文字・BGM を扱える部品だけが使う（扱えない部品は validateProject のまま）。
 * 番号 1 の結果は validateProject とまったく同じ。知らない番号は validateProject が断る。
 * @param {unknown} project @param {ProjectValidationOptions} [options]
 * @returns {ProjectValidationResult}
 */
export function validateAnyProject(project, options = {}) {
  if (isObj(project) && project.schemaVersion === 5) return validateProjectV5(project, options);
  if (isObj(project) && project.schemaVersion === 4) return validateProjectV4(project, options);
  if (isObj(project) && project.schemaVersion === 3) return validateProjectV3(project, options);
  return isObj(project) && project.schemaVersion === 2 ? validateProjectV2(project, options) : validateProject(project, options);
}

export { USER_FONT_PREFIX };
