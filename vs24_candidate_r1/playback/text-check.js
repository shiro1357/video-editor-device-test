// 再生リストの文字（textTracks）の検査。描く部品（app/overlay）と同じ検査を使い、描けないものは断る（黙って落とさない）。純粋な関数。
import { findMissingGlyphs } from '../overlay/glyphs.js';
import { validateTextClip } from '../overlay/validate-text.js';
import { PlaybackError } from './errors.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 文字のトラックを検査し、写しを返す。1 つ以上の文字があること。 @param {unknown} input */
export function checkTextTracks(input) {
  const bad = (/** @type {string} */ why, /** @type {any} */ d) => { throw new PlaybackError('TEXT_UNSUPPORTED', '文字を描けない: ' + why, d); };
  if (!Array.isArray(input) || !input.length) return bad('文字のトラックの並びが無い', {});
  return input.map((t, i) => {
    if (!isObj(t) || Object.keys(t).sort().join() !== 'clips,enabled,zOrder' || !Number.isSafeInteger(t.zOrder) || t.enabled !== true || !Array.isArray(t.clips) || !t.clips.length) return bad('トラックの形', { track: i });
    return {
      zOrder: t.zOrder, enabled: true,
      clips: t.clips.map((/** @type {any} */ c, /** @type {number} */ j) => {
        const v = validateTextClip(c);
        if (!v.valid) bad(v.errors[0].code + ' ' + v.errors[0].path, { track: i, index: j });
        if (findMissingGlyphs(c.text).length) bad('同梱していない字がある', { track: i, index: j });
        return JSON.parse(JSON.stringify(c));
      })
    };
  });
}
