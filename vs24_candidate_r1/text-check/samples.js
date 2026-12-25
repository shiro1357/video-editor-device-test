// 確認ページの見本の文と、画面の大きさ。
export const SAMPLES = Object.freeze([
  { id: 'mixed', label: '漢字・かな', text: '今日の一枚　夕方の海' },
  { id: 'kana', label: 'ひらがな・カタカナ', text: 'がんばった、ぴょんとジャンプ！' },
  { id: 'latin', label: '英数字', text: 'Hello, World! 2026/12/23 Ag 0123' },
  { id: 'symbols', label: '記号', text: '「あ」、。・ー～…★☆♪①②％￥→' },
  { id: 'long', label: '長い文（1 行）', text: 'この文はとても長いので、自動では折り返さずに画面の外まで続いていくことを確かめるための見本です。' },
  { id: 'three', label: '3 行', text: '一行目は短い\n二行目はすこし長い文です\n三行目 ABC 123' }
].map(s => Object.freeze(s)));

export const SHAPES = Object.freeze({ landscape: Object.freeze({ width: 1920, height: 1080 }), portrait: Object.freeze({ width: 1080, height: 1920 }) });
/** 描く先の、短い辺の画素 */
export const TARGETS = Object.freeze({ sd: 480, hd: 720, fhd: 1080, uhd: 2160 });

/** 画面の形と名前から、描く先の大きさ（偶数）。 @param {keyof typeof SHAPES} shape @param {keyof typeof TARGETS} target */
export function targetSize(shape, target) {
  const short = TARGETS[target], long = 2 * Math.round(short * 16 / 9 / 2);
  return shape === 'portrait' ? { width: short, height: long } : { width: long, height: short };
}
