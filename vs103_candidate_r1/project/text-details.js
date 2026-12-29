// 文字の細かい調整（字間・影。VS-93、番号 10）の値の決まり。純粋な関数。仕様: docs/design/project-model-v1.10.md
// 編集データの検査・命令・描く部品・自分の設定が、同じこれを使う。範囲は、どれも実験的な初期値で、ユーザーの承認済みの値ではない。

/** 文字の見た目に足した項目。どれも省ける（省くと、今までと同じ見た目）。 */
export const TEXT_DETAIL_KEYS = Object.freeze(['charSpacing', 'shadow']);
export const TEXT_DETAIL_RANGES = Object.freeze({
  charSpacing: Object.freeze([-0.1, 0.5]),  // 字間。字の大きさに対する倍率
  shadowOpacity: Object.freeze([0, 1]),
  shadowOffset: Object.freeze([-200, 200]), // 影のずれ（右・下が正）。編集の画面の画素
  shadowBlurPx: Object.freeze([0, 100])     // 影のぼかし。編集の画面の画素
});
const SHADOW_KEYS = ['color', 'opacity', 'offsetX', 'offsetY', 'blurPx'];

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
const within = (/** @type {unknown} */ v, /** @type {readonly number[]} */ r) => typeof v === 'number' && Number.isFinite(v) && v >= r[0] && v <= r[1];

/** 足した項目の誤り（無ければ空）。 @param {Record<string, any>} style @returns {{key: string, message: string}[]} key は style の中の場所 */
export function textDetailProblems(style) {
  const out = [], R = TEXT_DETAIL_RANGES;
  if ('charSpacing' in style && !within(style.charSpacing, R.charSpacing)) out.push({ key: 'charSpacing', message: '字間は ' + R.charSpacing.join('〜') });
  if ('shadow' in style) {
    const s = style.shadow;
    if (!isObj(s) || Object.keys(s).length !== SHADOW_KEYS.length || !SHADOW_KEYS.every(k => k in s)) out.push({ key: 'shadow', message: '影は ' + SHADOW_KEYS.join('・') });
    else {
      if (typeof s.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(s.color)) out.push({ key: 'shadow.color', message: '色は #rrggbb' });
      for (const [k, r] of /** @type {const} */ ([['opacity', R.shadowOpacity], ['offsetX', R.shadowOffset], ['offsetY', R.shadowOffset], ['blurPx', R.shadowBlurPx]])) if (!within(s[k], r)) out.push({ key: 'shadow.' + k, message: r.join('〜') + ' の数' });
    }
  }
  return out;
}

/** 足した項目を外した写し（古い番号の検査に渡す）。 @param {Record<string, any>} style */
export const withoutTextDetails = style => Object.fromEntries(Object.entries(style).filter(([k]) => !TEXT_DETAIL_KEYS.includes(k)));

/** 効いていない値（null・字間 0・見えない影）を消す（style を書き換える）。 @param {any} style */
export function cleanTextDetails(style) {
  if (!isObj(style)) return;
  if (style.charSpacing === null || style.charSpacing === 0) delete style.charSpacing;
  if (style.shadow === null || (isObj(style.shadow) && style.shadow.opacity === 0)) delete style.shadow;
}

/** 編集データの中の、文字の見た目の全部（文字のクリップと、キャラクターの字幕）。 @param {any} project @returns {any[]} */
const stylesOf = project => [
  ...list(project && project.characters).map(c => c && c.subtitleStyle),
  ...list(project && project.sequences).flatMap(s => list(s && s.textTracks)).flatMap(t => list(t && t.clips)).map(c => c && c.style)
].filter(isObj);

/** 番号 10 でしか書けない項目があるか。 @param {any} project */
export const usesTextDetails = project => stylesOf(project).some(s => TEXT_DETAIL_KEYS.some(k => k in s));
/** 命令のあとの始末。 @param {any} draft */
export const pruneTextDetails = draft => { for (const s of stylesOf(draft)) cleanTextDetails(s); };

/** 影の色と濃さを、canvas の色（#rrggbbaa）にする。 @param {{color: string, opacity: number}} shadow */
export const shadowColorOf = shadow => shadow.color + Math.round(shadow.opacity * 255).toString(16).padStart(2, '0');
