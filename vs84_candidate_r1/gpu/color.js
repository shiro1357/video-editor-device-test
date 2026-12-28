// 画素 1 つの計算の手本（色の調整・背景を抜く・混合）。shaders.js の GLSL と同じ式。試験は GPU の結果をこれと比べる。
// 式と係数は、どれも実験的な初期値。値は 0〜1 の sRGB のまま計算する（今の 2D の描き方と同じ。linear light ではない）。

export const LUMA = Object.freeze([0.2126, 0.7152, 0.0722]);
/** 係数: 色温度・色合いは成分に足す量、明るさは足す量、ハイライト・影は足す量の上限。 */
export const COLOR = Object.freeze({ temperature: 0.2, tint: 0.2, brightness: 0.5, tone: 0.4 });
/** 背景を抜く: strength・softness を CbCr の距離に直す係数。 */
export const KEY = Object.freeze({ near: 0.4, soft: 0.2 });
/** 明瞭度の下地のぼかし（素材の短い辺に対する割合を sigma にする）。 */
export const CLARITY_SIGMA_RATIO = 0.01;

const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));
const luma = (/** @type {number[]} */ c) => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** CSS の hue-rotate と同じ行列（行の順）。 @param {number} deg @returns {number[]} 9 個 */
export function hueMatrix(deg) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072
  ];
}

/**
 * 色の調整（明瞭度を除く。明瞭度は周りの画素が要るので shaders.js だけ）。順: 色温度・色合い → 明るさ → コントラスト → ハイライト・影 → 色相 → 彩度 → 自然な彩度。
 * @param {number[]} rgb @param {Record<string, number>} [color] -100〜100（hue は -180〜180）
 */
export function adjustColor(rgb, color = {}) {
  const n = (/** @type {string} */ k) => (color[k] || 0) / 100;
  let c = [rgb[0] + COLOR.temperature * n('temperature'), rgb[1] - COLOR.tint * n('tint'), rgb[2] - COLOR.temperature * n('temperature')].map(clamp01);
  c = c.map(v => clamp01(v + COLOR.brightness * n('brightness')));
  c = c.map(v => clamp01((v - 0.5) * (1 + n('contrast')) + 0.5));
  const y = luma(c);
  c = c.map(v => clamp01(v + COLOR.tone * (n('shadows') * (1 - y) ** 2 + n('highlights') * y ** 2)));
  if (color.hue) {
    const m = hueMatrix(color.hue);
    c = [0, 1, 2].map(i => clamp01(m[i * 3] * c[0] + m[i * 3 + 1] * c[1] + m[i * 3 + 2] * c[2]));
  }
  const gray = luma(c);
  c = c.map(v => clamp01(gray + (v - gray) * (1 + n('saturation'))));
  const g2 = luma(c), spread = Math.max(...c) - Math.min(...c);
  return c.map(v => clamp01(g2 + (v - g2) * (1 + n('vibrance') * (1 - spread))));
}

/** @param {number[]} c */
export const cbcr = c => { const y = luma(c); return [(c[2] - y) / 1.8556, (c[0] - y) / 1.5748]; };
/** '#rrggbb' → 0〜1。 @param {string} hex */
export const hexRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** 背景を抜いたあとに残る濃さ（0 は抜く）。 @param {number[]} rgb @param {{color?: string, strength?: number, softness?: number}} key */
export function keyAlpha(rgb, key) {
  const a = cbcr(rgb), b = cbcr(hexRgb(key.color || '#00ff00')), near = KEY.near * (key.strength ?? 0.5), soft = Math.max(1e-4, KEY.soft * (key.softness ?? 0.25));
  return smooth(near, near + soft, Math.hypot(a[0] - b[0], a[1] - b[1]));
}

/** 混合（W3C Compositing の式。1 成分ずつ）。 @param {string} mode @param {number} b 下 @param {number} s 上 */
export function blendChannel(mode, b, s) {
  const hard = (/** @type {number} */ x, /** @type {number} */ y) => (y <= 0.5 ? x * 2 * y : x + (2 * y - 1) - x * (2 * y - 1));
  switch (mode) {
    case 'darken': return Math.min(b, s);
    case 'multiply': return b * s;
    case 'color-burn': return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case 'lighten': return Math.max(b, s);
    case 'screen': return b + s - b * s;
    case 'overlay': return hard(s, b);
    case 'soft-light': return s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b);
    case 'hard-light': return hard(b, s);
    case 'difference': return Math.abs(b - s);
    default: return s;
  }
}
