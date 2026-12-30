// 番号 15（v1.15: 美肌 look.effects.skin）の決まり。純粋な関数。仕様: docs/design/project-model-v1.15.md

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 美肌を使っているか。 @param {any} project */
export const usesSkin = project => (project?.sequences || []).some((/** @type {any} */ s) => (s.videoTracks || []).some((/** @type {any} */ t) => (t.clips || []).some((/** @type {any} */ c) => isObj(c?.look?.effects) && 'skin' in c.look.effects)));
