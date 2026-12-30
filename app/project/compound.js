// 番号 16（v1.16: コンパウンド = まとまり）の決まり。純粋な関数。仕様: docs/design/project-model-v1.16.md
// Sequence の compounds: [{ id, clipIds, transform?, look? }]。中身の形は変えない。
// transform と look は、まとまり全体にかける見せ方（まとめた絵を 1 枚にしてから当てる）。無ければ、再生と書き出しは変わらない。
import { allClips, deriveId } from './linked-audio.js';

/** @param {any} seq @returns {{id: string, clipIds: string[]}[]} */
export const compoundsOf = seq => (seq && Array.isArray(seq.compounds) ? seq.compounds : []);

/** まとまりに入れられる物（動画の組の音は、映像についていくので入れない）。 @param {any} c */
export const canJoin = c => !(c.kind === 'audio' && c.linkedGroupId !== undefined);

/** まとまり全体の見せ方の既定の値（書かないのと同じ）。 */
export const COMPOUND_TRANSFORM = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1 });
/** まとまり全体に付けられる見た目の項目。 */
export const COMPOUND_LOOK_KEYS = Object.freeze(['color', 'blur', 'mosaic', 'effects', 'blendMode', 'flipHorizontal', 'flipVertical']);

/** 使っているか。 @param {any} project */
export const usesCompounds = project => (project?.sequences || []).some((/** @type {any} */ s) => compoundsOf(s).length > 0);

/** 無くなった物を外し、2 つ未満になったまとまりを消す（draft を書き換える）。 @param {any} draft */
export function pruneCompounds(draft) {
  for (const s of draft.sequences || []) {
    if (!('compounds' in s)) continue;
    const ids = new Set(allClips(s).filter(canJoin).map(c => c.id));
    s.compounds = compoundsOf(s).map(g => ({ ...g, clipIds: g.clipIds.filter(id => ids.has(id)) })).filter(g => g.clipIds.length > 1);
    if (!s.compounds.length) delete s.compounds;
  }
}

/** fromId がまとまりに入っていれば、newId も同じまとまりに入れる（分割・フリーズで増えた物）。 @param {any} seq @param {string} fromId @param {string} newId */
export function joinCompound(seq, fromId, newId) {
  const g = compoundsOf(seq).find(x => x.clipIds.includes(fromId));
  if (g && !g.clipIds.includes(newId)) g.clipIds.push(newId);
}

/** 新しいまとまりを足す。 @param {any} seq @param {string[]} clipIds */
export function addCompound(seq, clipIds) {
  const id = deriveId('cp-' + clipIds[0], x => compoundsOf(seq).some(g => g.id === x));
  seq.compounds = [...compoundsOf(seq), { id, clipIds }];
  return id;
}
