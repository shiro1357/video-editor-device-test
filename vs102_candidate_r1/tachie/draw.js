// 対応表と状態から、重ねる順を決めて canvas に描く。
// - 立ち絵は、まず自分の大きさの canvas に重ねてから、描き先へ 1 枚で描く（半透明にしても、下の部品が透けて見えない）。
import { withoutOrientation } from '../image/header.js';
import { TachieError } from './errors.js';
import { MAX_COMPOSED, MAX_MAPPED_PIXELS } from './limits.js';
import { mappedFiles } from './mapping.js';
import { readPsdLayer } from './psd.js';

/**
 * 重ねる部品（下から順）: 体 → 目 → 口 → 眉 → 表情だけの部品 → 手前。
 * 目・口は、その表情の指定を先に使う。その開き方が無ければ、同じ表情の近いもの、それも無ければ、ふだんの表情のものを使う
 * （口を閉じた所だけは、半開き・開きで代えない）。知らない表情の id は、ふだんの表情にする。
 * @param {import('./mapping.js').Mapping} m @param {import('./calc.js').State} state
 * @returns {{file: string, x: number, y: number}[]}
 */
export function layersFor(m, state) {
  const base = m.expressions[0], e = m.expressions.find(x => x.id === state.expressionId) || base;
  const eye = state.eyes === 'open' ? e.eyes.open ?? base.eyes.open : e.eyes[state.eyes] ?? e.eyes.open ?? base.eyes[state.eyes] ?? base.eyes.open;
  const lip = state.mouth === 'closed' ? e.mouth.closed ?? base.mouth.closed
    : state.mouth === 'half' ? e.mouth.half ?? e.mouth.open ?? base.mouth.half ?? base.mouth.open ?? base.mouth.closed
      : e.mouth.open ?? e.mouth.half ?? base.mouth.open ?? base.mouth.half ?? e.mouth.closed ?? base.mouth.closed;
  return [...m.body, eye, lip, e.brows ?? base.brows, ...e.extra, ...m.front]
    .filter(f => f !== null)
    .map(file => ({ file: /** @type {string} */ (file), ...(m.offsets[/** @type {string} */ (file)] || { x: 0, y: 0 }) }));
}

/**
 * 対応表で使う画像を解読する。終わったら closeImages で閉じる。
 * @param {import('./pack.js').Pack} pack @param {import('./mapping.js').Mapping} m
 * @param {{createImageBitmap?: (b: any) => Promise<any>}} [env] 試験で差し替える
 * @returns {Promise<Map<string, any>>}
 */
export async function loadImages(pack, m, env = {}) {
  const decode = env.createImageBitmap || ((/** @type {any} */ b) => createImageBitmap(b));
  const parts = mappedFiles(m).map(f => {
    const p = pack.parts.get(f);
    if (!p) throw new TachieError('MAPPING_INVALID', '素材に無い画像: ' + f);
    return p;
  });
  if (parts.reduce((n, p) => n + p.width * p.height, 0) > MAX_MAPPED_PIXELS) throw new TachieError('PACK_TOO_LARGE', '使う画像の画素の数が多すぎる');
  /** @type {Map<string, any>} */ const images = new Map();
  for (const p of parts) {
    try {
      images.set(p.name, await decode('psd' in p ? imageData(await readPsdLayer(p)) : new Blob([/** @type {any} */ (withoutOrientation(p.bytes, p.header))], { type: 'image/png' })));
    } catch (_) {
      closeImages(images);
      throw new TachieError('PACK_DECODE_FAILED', '画像を解読できない', { name: p.name });
    }
  }
  return images;
}
/** @param {{data: Uint8ClampedArray, width: number, height: number}} d */
const imageData = d => (typeof ImageData === 'undefined' ? d : new ImageData(/** @type {any} */ (d.data), d.width, d.height));
/** 素材が持っている、画像の置き場所（PSD のレイヤーの位置。ZIP には無い）。 @param {import('./pack.js').Pack} pack @param {import('./mapping.js').Mapping} m */
export function originsOf(pack, m) {
  /** @type {Map<string, {x: number, y: number}>} */ const origins = new Map();
  for (const f of mappedFiles(m)) { const p = pack.parts.get(f); if (p && 'psd' in p) origins.set(f, { x: p.x, y: p.y }); }
  return origins;
}
/** @param {Map<string, any>} images */
export function closeImages(images) {
  for (const i of images.values()) i.close?.();
  images.clear();
}

/**
 * @param {{mapping: import('./mapping.js').Mapping, images: Map<string, any>, origins?: Map<string, {x: number, y: number}>, createCanvas?: () => any}} o origins: 素材が持っている位置（対応表の offsets は、そこからのずれ）。対応表を直したら、作り直す
 */
export function createTachieRenderer({ mapping, images, origins, createCanvas = () => document.createElement('canvas') }) {
  /** 重ねた結果（使った順。後ろが新しい） @type {Map<string, any>} */
  const cache = new Map();
  /** @param {any} c */
  const release = c => { c.width = 1; c.height = 1; };
  /** @param {import('./calc.js').State} state */
  function compose(state) {
    const layers = layersFor(mapping, state), key = JSON.stringify(layers.map(l => l.file));
    let canvas = cache.get(key);
    if (canvas) { cache.delete(key); cache.set(key, canvas); return canvas; }
    for (const l of layers) if (!images.has(l.file)) throw new TachieError('PART_NOT_LOADED', '読み込んでいない画像: ' + l.file);
    canvas = createCanvas();
    canvas.width = mapping.canvas.width; canvas.height = mapping.canvas.height;
    const g = canvas.getContext('2d');
    if (!g) throw new TachieError('PACK_DECODE_FAILED', '絵を作れない');
    for (const l of layers) { const o = origins?.get(l.file); g.drawImage(images.get(l.file), l.x + (o ? o.x : 0), l.y + (o ? o.y : 0)); }
    cache.set(key, canvas);
    if (cache.size > MAX_COMPOSED) { const [old, c] = /** @type {[string, any]} */ (cache.entries().next().value); cache.delete(old); release(c); }
    return canvas;
  }
  return {
    compose,
    /**
     * 描き先に重ねる（描き先は消さない）。x・y は立ち絵の左上、scale は等倍が 1。
     * @param {any} g 2D の描画先 @param {import('./calc.js').State} state
     * @param {{x?: number, y?: number, scale?: number, flipHorizontal?: boolean, opacity?: number}} [at]
     */
    draw(g, state, { x = 0, y = 0, scale = 1, flipHorizontal = false, opacity = 1 } = {}) {
      const source = compose(state), w = mapping.canvas.width * scale, h = mapping.canvas.height * scale;
      g.save();
      g.globalAlpha *= opacity;
      g.translate(flipHorizontal ? x + w : x, y);
      if (flipHorizontal) g.scale(-1, 1);
      g.drawImage(source, 0, 0, w, h);
      g.restore();
    },
    close() { for (const c of cache.values()) release(c); cache.clear(); }
  };
}
