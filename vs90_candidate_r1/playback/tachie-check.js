// 再生リストの tachie の形を確かめて、写しを返す。
import { validateMapping } from '../project/tachie-mapping.js';

const isTime = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isKey = (/** @type {unknown} */ v) => typeof v === 'string' && v.length >= 1 && v.length <= 1024;

/** @param {any} list @param {(why: string) => never} bad */
export function tachieListOf(list, bad) {
  if (!Array.isArray(list)) bad('tachie は配列');
  return list.map((/** @type {any} */ e) => {
    if (!e || !isKey(e.characterId) || !isKey(e.packSha256) || !['always', 'speaking'].includes(e.show) || !['left', 'center', 'right'].includes(e.side)
      || !isTime(e.slot) || !(e.size > 0) || typeof e.flip !== 'boolean' || typeof e.lipSync !== 'boolean' || !Array.isArray(e.voices) || validateMapping(e.mapping).length) bad('tachie が正しくない');
    for (const v of e.voices) if (!isTime(v.startUs) || !isTime(v.endUs) || !(v.startUs < v.endUs) || !isTime(v.sourceInUs) || ('sourceKey' in v && !isKey(v.sourceKey))) bad('tachie の声が正しくない');
    return JSON.parse(JSON.stringify(e));
  });
}
