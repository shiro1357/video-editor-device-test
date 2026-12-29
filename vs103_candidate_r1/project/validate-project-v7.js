// 番号 7（v1.7: 段の番号 lane）の検査。仕様: docs/design/project-model-v1.7.md
// lane を確かめて外し、残りは番号 6 の検査にかける。
import { LANE_LIMIT, laneTracks } from './lanes.js';
import { validateProjectV6, validateAnyProject as validateUpToV6 } from './validate-project-v6.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV7(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 7) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 7' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message) => { if (own.length < 1000) own.push({ code: 'VALUE_INVALID', path, message }); };
  if (project.renderSemanticsVersion !== 7) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 7');
  const shapeOk = Array.isArray(project.sequences) && project.sequences.every((/** @type {any} */ s) => isObj(s) && ['videoTracks', 'audioTracks', 'textTracks'].every(k => Array.isArray(s[k]) && s[k].every((/** @type {any} */ t) => isObj(t) && Array.isArray(t.clips) && t.clips.every(isObj))));
  let sequences = project.sequences;
  if (shapeOk) {
    sequences = project.sequences.map((/** @type {any} */ s, /** @type {number} */ i) => {
      const main = s.videoTracks.find((/** @type {any} */ t) => t.id === s.primaryVideoTrackId);
      const allowed = new Set(laneTracks(s).map(x => x.track));
      const strip = (/** @type {string} */ kind) => s[kind].map((/** @type {any} */ t, /** @type {number} */ j) => {
        if (!('lane' in t)) return t;
        const path = '$.sequences[' + i + '].' + kind + '[' + j + '].lane';
        if (!allowed.has(t)) err(path, 'このトラックは段の番号を持てない');
        else if (!Number.isSafeInteger(t.lane) || t.lane === 0 || Math.abs(t.lane) > LANE_LIMIT) err(path, '段の番号は 0 でない ±' + LANE_LIMIT + ' の整数');
        else if (kind !== 'audioTracks' && main && (t.lane > 0) !== (t.zOrder > main.zOrder)) err(path, '段の上下と zOrder が合わない');
        const { lane: _lane, ...rest } = t;
        return rest;
      });
      // 映像と文字は、上の段ほど手前
      const visual = [...s.videoTracks, ...s.textTracks].filter((/** @type {any} */ t) => Number.isSafeInteger(t.lane)).sort((/** @type {any} */ a, /** @type {any} */ b) => a.zOrder - b.zOrder);
      if (visual.some((/** @type {any} */ t, /** @type {number} */ n) => n > 0 && t.lane < visual[n - 1].lane)) err('$.sequences[' + i + ']', '段の順と zOrder の順が合わない');
      return { ...s, videoTracks: strip('videoTracks'), audioTracks: strip('audioTracks'), textTracks: strip('textTracks') };
    });
  }
  const base = validateProjectV6({ ...project, schemaVersion: 6, renderSemanticsVersion: 6, sequences }, options).errors;
  const errors = [...base, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜7 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 7 ? validateProjectV7(project, options) : validateUpToV6(project, options);
}
