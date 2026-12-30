// 絵のカードで選ぶテンプレートの中身。値だけ（画像・動画は持たない）。カードの絵は、端末の中でそのつど描く（template-thumbs.js）。
// だから種類を増やしても、増えるのはこの数行の字だけで、最初に読み込む量はほとんど変わらない。数値は、どれも実験的な初期値。
import { COLOR_KEYS } from '../project/v5.js';
import { PICTURE_EFFECTS } from '../project/effects-v9.js';

/** @typedef {{id: string, name: string, color?: Record<string, number>, effects?: Record<string, any>}} EffectTemplate */
const s = (/** @type {number} */ strength) => ({ strength });
const t = (/** @type {string} */ id, /** @type {string} */ name, /** @type {Record<string, number>} */ color, /** @type {Record<string, any>} */ effects = {}) => ({ id, name, color, effects });

/** @type {[string, EffectTemplate[]][]} */
export const EFFECT_TEMPLATES = [
  ['色あい', [
    t('vivid', 'くっきり', { contrast: 20, saturation: 25, clarity: 30 }),
    t('soft', 'やわらか', { contrast: -15, brightness: 8, saturation: -8 }),
    t('warm', 'あたたかい', { temperature: 40, saturation: 10 }),
    t('cool', 'すずしい', { temperature: -40, tint: -5 }),
    t('mono', '白黒', { saturation: -100, contrast: 10 }),
    t('sepia', 'セピア', { saturation: -100, temperature: 55, tint: 8 }),
    t('pastel', 'パステル', { brightness: 14, contrast: -20, saturation: 12 }),
    t('tasty', 'おいしそう', { temperature: 18, saturation: 22, brightness: 6, vibrance: 25 }),
    t('sky', '青空', { temperature: -15, vibrance: 45, contrast: 8 }),
    t('dusk', '夕焼け', { temperature: 55, tint: 18, shadows: -15, saturation: 20 }),
    t('night', '夜', { brightness: -18, temperature: -35, contrast: 15 }),
    t('cyber', 'サイバー', { hue: -25, saturation: 40, contrast: 25, tint: 25 })
  ]],
  ['フィルム', [
    t('cinema', 'シネマ', { contrast: 18, saturation: -15, temperature: -8, shadows: -10 }, { vignette: s(45) }),
    t('film', 'フィルム', { contrast: 8, temperature: 10 }, { grain: s(35), vignette: s(30) }),
    t('retro', 'レトロ', { saturation: -15, temperature: 25 }, { vintage: s(70), grain: s(30) }),
    t('eightmm', '8ミリ', { contrast: 15, temperature: 30 }, { vintage: s(85), grain: s(65), vignette: s(70) }),
    t('oldmono', '古い白黒', { saturation: -100, contrast: 20 }, { grain: s(60), vignette: s(55) })
  ]],
  ['光とふんい気', [
    t('dream', '夢の中', { brightness: 8, contrast: -10 }, { bloom: s(70) }),
    t('glow', 'きらきら', { brightness: 6, vibrance: 30 }, { bloom: s(45), vignette: s(15) }),
    t('spot', '注目', { contrast: 10 }, { vignette: s(85) }),
    t('water', '水の中', { temperature: -45, hue: -8 }, { wave: s(35) }),
    t('action', 'スピード', { contrast: 12 }, { motionBlur: { strength: 35, angleDeg: 0 } }),
    t('fish', 'アクションカメラ', { saturation: 15, contrast: 10 }, { fisheye: s(55) })
  ]],
  ['枠と分割', [
    t('polaroid', '白い枠', { temperature: 10 }, { frame: { strength: 45, color: '#ffffff' } }),
    t('blackframe', '黒い枠', { contrast: 10 }, { frame: { strength: 35, color: '#000000' } }),
    t('album', 'アルバム', { saturation: -10, temperature: 15 }, { frame: { strength: 55, color: '#f3ead7' }, vintage: s(35) }),
    t('twin', '2つに分割', {}, { split: { count: 2 } }),
    t('four', '4つに分割', {}, { split: { count: 4 } })
  ]]
];

/** テンプレートを当てる setLook の値。色と効果は、まるごと入れ替える（前のテンプレートを残さない）。 @param {EffectTemplate|null} template null は「なし」 */
export function templateLook(template) {
  return {
    color: Object.fromEntries(COLOR_KEYS.map(k => [k, template?.color?.[k] ?? null])),
    effects: Object.fromEntries(Object.keys(PICTURE_EFFECTS).map(k => [k, template?.effects?.[k] ?? null]))
  };
}
/** 今の見た目が、このテンプレートそのものか。 @param {any} look @param {EffectTemplate} template */
export function usesTemplate(look, template) {
  const same = (/** @type {any} */ a, /** @type {any} */ b) => Object.keys({ ...a, ...b }).every(k => JSON.stringify(a?.[k]) === JSON.stringify(b?.[k]));
  const color = Object.fromEntries(Object.entries(template.color || {}).filter(([, v]) => v));
  return same(look?.color || {}, color) && same(look?.effects || {}, template.effects || {});
}

/** 図形のテンプレート: [id, 名前, 形, 塗り, 線の色, 線の太さ]。 @type {[string, [string, string, string, string, string, number][]][]} */
export const SHAPE_TEMPLATES = [
  ['囲む・指す', [
    ['ring-red', '赤い丸囲み', 'circle', 'none', '#ff3b30', 5],
    ['ring-yellow', '黄色の丸囲み', 'circle', 'none', '#ffd60a', 5],
    ['box-red', '赤い四角囲み', 'rect', 'none', '#ff3b30', 4],
    ['arrow-red', '赤い矢印', 'arrow', '#ff3b30', '#ffffff', 3],
    ['arrow-yellow', '黄色の矢印', 'arrow', '#ffd60a', '#000000', 2],
    ['line-marker', 'マーカー線', 'line', '#ffd60a', '#ffd60a', 6]
  ]],
  ['吹き出し・札', [
    ['balloon-white', '白い吹き出し', 'balloon', '#ffffff', '#000000', 2],
    ['balloon-pink', 'ピンク吹き出し', 'balloon', '#ffd1e0', '#ff4f8b', 3],
    ['balloon-black', '黒い吹き出し', 'balloon', '#111111', '#ffffff', 2],
    ['plate-white', '白い札', 'rounded', '#ffffff', '#1f4fd8', 3],
    ['plate-navy', '紺の札', 'rounded', '#14213d', '#ffffff', 2],
    ['band-black', '黒い帯', 'rect', '#000000', '#000000', 0]
  ]],
  ['かざり', [
    ['star-gold', '金の星', 'star', '#ffd60a', '#ffffff', 2],
    ['star-white', '白い星', 'star', '#ffffff', '#ff9f0a', 3],
    ['heart-red', '赤いハート', 'heart', '#ff375f', '#ffffff', 3],
    ['heart-pink', 'ピンクハート', 'heart', '#ffc2d4', '#ff375f', 3],
    ['burst-yellow', 'お知らせ', 'burst', '#ffd60a', '#ff3b30', 3],
    ['burst-red', 'セール', 'burst', '#ff3b30', '#ffffff', 3],
    ['gem', 'ひし形', 'diamond', '#64d2ff', '#ffffff', 3],
    ['warn', '注意', 'triangle', '#ffd60a', '#111111', 4],
    ['hex', '六角', 'hexagon', '#30d158', '#ffffff', 3]
  ]]
];
