// 画面の背景の色。'black'（既定・書かない）と 'transparent' は番号 5 から。'#rrggbb'（小文字）の色は番号 13 から。
export const BACKGROUND_COLOR = /^#[0-9a-f]{6}$/;
/** @param {unknown} v @returns {v is string} */
export const isBackgroundColor = v => typeof v === 'string' && BACKGROUND_COLOR.test(v);
/** 絵の下地を塗る色。透明は、動画に透明が無いので黒。 @param {{background?: string}|null|undefined} sequence */
export const fillOf = sequence => (sequence && isBackgroundColor(sequence.background) ? sequence.background : '#000');
/** 番号 13 の値を使っているか。 @param {any} project */
export const usesBackgroundColor = project => (Array.isArray(project?.sequences) ? project.sequences : []).some((/** @type {any} */ s) => isBackgroundColor(s?.background));
