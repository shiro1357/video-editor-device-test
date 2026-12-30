// 再生リストの文字（textTracks）の検査。描く部品（app/overlay）と同じ検査を使い、描けないものは断る（黙って落とさない）。純粋な関数。
import { findMissingGlyphs } from '../overlay/glyphs.js';
import { validateTextClip } from '../overlay/validate-text.js';
import { DEFAULT_TRANSFORM } from '../overlay/constants.js';
import { ALL_ANIMATION_TYPES } from '../gpu/names.js';
import { userFontOf } from '../project/v5.js';
import { PlaybackError } from './errors.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

const MOTION_KEYS = /** @type {const} */ (['scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY']);
/**
 * 編集データの文字（番号 5 の変形・キーフレーム・アニメーションがあるもの）を、再生リストの形（VS-64）にする。
 * 描く部品に渡せる transform（位置だけ）と、motion（scale などの変形・keyframes・animation）に分ける。何も無ければ、そのまま返す。
 * @param {any} c
 */
export function splitTextMotion(c) {
  if (!isObj(c) || !isObj(c.transform)) return c;
  const changed = MOTION_KEYS.filter(k => c.transform[k] !== (/** @type {any} */ (DEFAULT_TRANSFORM))[k]);
  if (!changed.length && c.keyframes === undefined && c.animation === undefined) return c;
  const { keyframes, animation, ...rest } = c;
  return {
    ...rest, transform: { ...c.transform, ...Object.fromEntries(changed.map(k => [k, (/** @type {any} */ (DEFAULT_TRANSFORM))[k]])) },
    motion: { ...(changed.length ? { transform: Object.fromEntries(changed.map(k => [k, c.transform[k]])) } : {}), ...(keyframes !== undefined ? { keyframes } : {}), ...(animation !== undefined ? { animation } : {}) }
  };
}

/** motion の値を確かめて、外した形（描く部品と同じ検査にかける）を返す。 @param {any} c @param {(why: string) => void} bad */
function withoutMotion(c, bad) {
  if (!isObj(c) || c.motion === undefined) return c;
  const { motion, ...rest } = c;
  const unit = (/** @type {any} */ v) => Number.isFinite(v) && v >= 0 && v <= 1;
  if (!isObj(motion) || Object.keys(motion).some(k => k !== 'transform' && k !== 'keyframes' && k !== 'animation')) bad('motion の形');
  const t = motion.transform || {}, k = motion.keyframes, a = motion.animation;
  if (!Object.entries(t).every(([n, v]) => (n === 'scaleX' || n === 'scaleY' ? Number.isFinite(v) && /** @type {number} */ (v) > 0 : n === 'rotationDeg' ? Number.isFinite(v) : (n === 'opacity' || n === 'anchorX' || n === 'anchorY') && unit(v)))) bad('変形の値');
  if (k !== undefined && !(isObj(k) && Object.values(k).every(v => Array.isArray(v) && v.length))) bad('キーフレームの形');
  if (a !== undefined && !(isObj(a) && Object.values(a).every((/** @type {any} */ x) => isObj(x) && ALL_ANIMATION_TYPES.includes(x.type) && x.durationUs > 0))) bad('知らないアニメーション');
  return rest;
}

/** 文字のトラックを検査し、写しを返す。1 つ以上の文字があること。 @param {unknown} input */
export function checkTextTracks(input) {
  const bad = (/** @type {string} */ why, /** @type {any} */ d) => { throw new PlaybackError('TEXT_UNSUPPORTED', '文字を描けない: ' + why, d); };
  if (!Array.isArray(input) || !input.length) return bad('文字のトラックの並びが無い', {});
  return input.map((t, i) => {
    if (!isObj(t) || Object.keys(t).sort().join() !== 'clips,enabled,zOrder' || !Number.isSafeInteger(t.zOrder) || t.enabled !== true || !Array.isArray(t.clips) || !t.clips.length) return bad('トラックの形', { track: i });
    return {
      zOrder: t.zOrder, enabled: true,
      clips: t.clips.map((/** @type {any} */ c, /** @type {number} */ j) => {
        const v = validateTextClip(withoutMotion(c, why => bad(why, { track: i, index: j })));
        if (!v.valid) bad(v.errors[0].code + ' ' + v.errors[0].path, { track: i, index: j });
        // 取り込んだフォントの字は、ここ（端末に触らない）では分からない。描く前に layer.js が調べる
        if (userFontOf(c.style) === null && findMissingGlyphs(c.text).length) bad('同梱していない字がある', { track: i, index: j });
        return JSON.parse(JSON.stringify(c));
      })
    };
  });
}
