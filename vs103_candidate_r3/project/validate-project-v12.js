// 番号 12（v1.12: ノイズリダクション）の検査。仕様: docs/design/project-model-v1.12.md
// noiseReduction を確かめて外し、残りは 1 つ前の番号の検査にかける（文字の細かい調整・見た目の効果などは、あってもなくてもよい）。
import { canHoldNoise, noiseProblems } from './noise-reduction.js';
import { validateProjectV11 as validateInner, validateAnyProject as validateUpToInner } from './validate-project-v11.js';
const INNER = 11;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV12(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 12) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 12' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message, code = 'VALUE_INVALID') => { if (own.length < 1000) own.push({ code, path, message }); };
  if (project.renderSemanticsVersion !== 12) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 12');
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  const tracks = (/** @type {any} */ v, /** @type {string} */ path, /** @type {boolean} */ audio) => each(v, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => {
    if (!('noiseReduction' in c)) return c;
    const { noiseReduction, ...rest } = c, p = path + '[' + j + '].clips[' + k + '].noiseReduction';
    if (!canHoldNoise(c, audio)) err(p, audio ? '動画の音のノイズリダクションは、映像のクリップが持つ' : 'ノイズリダクションは、音のある動画だけ', 'UNKNOWN_FIELD');
    for (const m of noiseProblems(noiseReduction)) err(p, m);
    return rest;
  }) }));
  const sequences = each(project.sequences, (s, i) => ({ ...s, videoTracks: tracks(s.videoTracks, '$.sequences[' + i + '].videoTracks', false), audioTracks: tracks(s.audioTracks, '$.sequences[' + i + '].audioTracks', true) }));
  const errors = [...validateInner({ ...project, schemaVersion: INNER, renderSemanticsVersion: INNER, sequences }, options).errors, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜12 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 12 ? validateProjectV12(project, options) : validateUpToInner(project, options);
}
