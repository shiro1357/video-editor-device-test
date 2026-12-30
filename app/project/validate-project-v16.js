// 番号 16（v1.16: コンパウンド）の検査。仕様: docs/design/project-model-v1.16.md
// sequences[].compounds を確かめて外し、残りは 1 つ前の番号の検査にかける。
import { validateProjectV15 as validateInner, validateAnyProject as validateUpToInner } from './validate-project-v15.js';
import { allClips } from './linked-audio.js';
import { canJoin } from './compound.js';
const INNER = 15;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (/** @type {unknown} */ v) => typeof v === 'string' && v.length >= 1 && [...v].length <= 256;

/** @param {unknown} project @param {any} [options] @returns {{valid: boolean, errors: {code: string, path: string, message: string}[]}} */
export function validateProjectV16(project, options = {}) {
  if (!isObj(project)) return { valid: false, errors: [{ code: 'NOT_OBJECT', path: '$', message: '編集データがオブジェクトでない' }] };
  if (project.schemaVersion !== 16) return { valid: false, errors: [{ code: 'VALUE_INVALID', path: '$.schemaVersion', message: 'schemaVersion は 16' }] };
  const sequences = Array.isArray(project.sequences) ? project.sequences.map((/** @type {any} */ s) => { if (!isObj(s)) return s; const { compounds: _, ...rest } = s; return rest; }) : project.sequences;
  const errors = [...validateInner({ ...project, schemaVersion: INNER, renderSemanticsVersion: INNER, sequences }, options).errors];
  const bad = (/** @type {string} */ path, /** @type {string} */ message) => { if (errors.length < 1000) errors.push({ code: 'VALUE_INVALID', path, message }); };
  if (project.renderSemanticsVersion !== 16) bad('$.renderSemanticsVersion', 'renderSemanticsVersion は 16');
  if (errors.length === 0) {
    project.sequences.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
      if (!('compounds' in s)) return;
      const at = '$.sequences[' + i + '].compounds';
      if (!Array.isArray(s.compounds) || !s.compounds.length || s.compounds.length > 1000) return bad(at, 'compounds は 1〜1000 個の配列');
      const known = new Set(allClips(s).filter(canJoin).map(c => c.id)), used = new Set(), names = new Set();
      s.compounds.forEach((/** @type {any} */ g, /** @type {number} */ j) => {
        const p = at + '[' + j + ']';
        if (!isObj(g) || Object.keys(g).some(k => k !== 'id' && k !== 'clipIds') || !isId(g.id) || names.has(g.id)) return bad(p, 'id（重ならない文字列）と clipIds だけを持つ');
        names.add(g.id);
        if (!Array.isArray(g.clipIds) || g.clipIds.length < 2) return bad(p + '.clipIds', '2 つ以上');
        for (const id of g.clipIds) {
          if (!known.has(id) || used.has(id)) bad(p + '.clipIds', '無い物か、2 回入っている物がある');
          used.add(id);
        }
      });
    });
  }
  return { valid: errors.length === 0, errors };
}

/** 番号 1〜16 を見分けて検査する入口。 @param {unknown} project @param {any} [options] */
export function validateAnyProject(project, options = {}) {
  return isObj(project) && project.schemaVersion === 16 ? validateProjectV16(project, options) : validateUpToInner(project, options);
}
