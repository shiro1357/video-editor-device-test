// 番号 8（v1.8: 速度カーブ speedCurve）の検査。仕様: docs/design/project-model-v1.8.md
// speedCurve を確かめて外し、残りは番号 7 の検査にかける（段の番号 lane は、あってもなくてもよい）。
import { curveFits, curveProblem } from './speed-curve.js';
import { validateProjectV7, validateAnyProject as validateUpToV7 } from './validate-project-v7.js';

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV8(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 8) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 8' }] };
  /** @type {{code: string, path: string, message: string}[]} */
  const own = [];
  const err = (/** @type {string} */ path, /** @type {string} */ message, code = 'VALUE_INVALID') => { if (own.length < 1000) own.push({ code, path, message }); };
  if (project.renderSemanticsVersion !== 8) err('$.renderSemanticsVersion', 'renderSemanticsVersion は 8');
  const each = (/** @type {any} */ v, /** @type {(x: any, i: number) => any} */ fn) => (Array.isArray(v) ? v.map((x, i) => (isObj(x) ? fn(x, i) : x)) : v);
  const sequences = each(project.sequences, (s, i) => {
    /** カーブのある映像の組の印。組の音のクリップは持てない @type {Set<string>} */
    const curved = new Set();
    const videoTracks = each(s.videoTracks, (t, j) => ({ ...t, clips: each(t.clips, (c, k) => {
      if (!('speedCurve' in c)) return c;
      const path = '$.sequences[' + i + '].videoTracks[' + j + '].clips[' + k + ']', { speedCurve, ...rest } = c;
      const problem = c.kind !== 'video' ? '速度カーブは、動画だけ' : curveProblem(speedCurve);
      if (problem) err(path + '.speedCurve', problem);
      else if ([c.sourceInUs, c.sourceOutUs, c.timelineStartUs, c.timelineEndUs].every(Number.isSafeInteger) && c.sourceOutUs > c.sourceInUs && !curveFits(c)) err(path, '帯の長さが、速度カーブと合わない', 'SPEED_CURVE_MISMATCH');
      // 長さが元の範囲とたまたま同じでも、1 倍の場面として組の音を求めないように、組の印は外して渡す
      if (rest.linkedGroupId !== undefined) { if (typeof rest.linkedGroupId === 'string' && !curved.has(rest.linkedGroupId)) curved.add(rest.linkedGroupId); else err(path + '.linkedGroupId', '組の印が正しくない'); delete rest.linkedGroupId; }
      return rest;
    }) }));
    const others = [...(Array.isArray(videoTracks) ? videoTracks : []), ...(Array.isArray(s.audioTracks) ? s.audioTracks : [])];
    others.forEach(t => { if (isObj(t) && Array.isArray(t.clips)) for (const c of t.clips) if (isObj(c) && curved.has(c.linkedGroupId)) err('$.sequences[' + i + ']', '組 ' + c.linkedGroupId + ' の映像に速度カーブがあるのに、同じ組のクリップがある', 'LINKED_SPEED_UNSUPPORTED'); });
    return { ...s, videoTracks };
  });
  const base = validateProjectV7({ ...project, schemaVersion: 7, renderSemanticsVersion: 7, sequences }, options).errors;
  const errors = [...base, ...own].slice(0, 1000);
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜8 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 8 ? validateProjectV8(project, options) : validateUpToV7(project, options);
}
