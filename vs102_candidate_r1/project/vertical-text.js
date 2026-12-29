// 縦書き（番号 14）の値の決まり。style.vertical は true だけを持つ（横書きは、項目を持たない）。
const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
const isObj = (/** @type {unknown} */ v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 編集データの中の、文字の見た目の全部。 @param {any} project @returns {any[]} */
const stylesOf = project => [
  ...list(project && project.characters).map(c => c && c.subtitleStyle),
  ...list(project && project.sequences).flatMap(s => list(s && s.textTracks)).flatMap(t => list(t && t.clips)).map(c => c && c.style)
].filter(isObj);
/** 番号 14 の値を使っているか。 @param {any} project */
export const usesVerticalText = project => stylesOf(project).some(s => 'vertical' in s);
/** 命令のあとの始末: 横書き（false・null）は項目を消す。 @param {any} draft */
export const pruneVerticalText = draft => { for (const s of stylesOf(draft)) if (s.vertical === false || s.vertical === null) delete s.vertical; };
