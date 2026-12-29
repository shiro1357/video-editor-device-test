// 図形（VS-94）の形と色。透ける正方形の画像 1 枚に描く（どの形も同じ大きさなので、形を替えても位置と大きさが変わらない）。
// 形と色は、素材の元の名前（originalFileName）に入れて、あとで読み戻す。編集データの形は変えない。
// 数値（形の座標・線の太さ）は、実験的な初期値。

/** @typedef {'rect'|'circle'|'arrow'|'line'|'balloon'|'star'|'rounded'|'triangle'|'diamond'|'heart'|'hexagon'|'burst'} ShapeKind */
/** @typedef {{shape: ShapeKind, fill: string, stroke: string, strokeWidth: number}} ShapeSpec fill・stroke: '#rrggbb'。fill が 'none' なら塗らない。strokeWidth: 0〜STROKE_MAX（画像の幅の %） */

/** 画像の 1 辺の画素。 */
export const SHAPE_PX = 2048;
export const STROKE_MAX = 10;
/** @type {ShapeSpec} */
export const DEFAULT_SHAPE = { shape: 'rect', fill: '#ff5a5f', stroke: '#ffffff', strokeWidth: 2 };

const star = () => Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 17 : 42, a = -Math.PI / 2 + i * Math.PI / 5; return [i ? 'L' : 'M', 50 + r * Math.cos(a), 53 + r * Math.sin(a)]; });
const burst = () => Array.from({ length: 24 }, (_, i) => { const r = i % 2 ? 34 : 43, a = i * Math.PI / 12; return [i ? 'L' : 'M', 50 + r * Math.cos(a), 50 + r * Math.sin(a)]; });
/** 形の道（100×100 の目盛り）。C は円（中心と半径）、Q は曲線。端から 5 以上離す（太い線がはみ出さない）。 @type {Record<ShapeKind, {name: string, path: () => any[][]}>} */
export const SHAPES = {
  rect: { name: '矩形', path: () => [['M', 7, 22], ['L', 93, 22], ['L', 93, 78], ['L', 7, 78], ['Z']] },
  circle: { name: '円', path: () => [['C', 50, 50, 42]] },
  arrow: { name: '矢印', path: () => [['M', 7, 42], ['L', 56, 42], ['L', 56, 24], ['L', 93, 50], ['L', 56, 76], ['L', 56, 58], ['L', 7, 58], ['Z']] },
  line: { name: 'ライン', path: () => [['M', 7, 48], ['L', 93, 48], ['L', 93, 52], ['L', 7, 52], ['Z']] },
  balloon: { name: '吹き出し', path: () => [['M', 17, 18], ['L', 83, 18], ['Q', 93, 18, 93, 28], ['L', 93, 60], ['Q', 93, 70, 83, 70], ['L', 46, 70], ['L', 26, 88], ['L', 28, 70], ['L', 17, 70], ['Q', 7, 70, 7, 60], ['L', 7, 28], ['Q', 7, 18, 17, 18], ['Z']] },
  star: { name: '星', path: () => [...star(), ['Z']] },
  rounded: { name: '角丸', path: () => [['M', 19, 26], ['L', 81, 26], ['Q', 93, 26, 93, 38], ['L', 93, 62], ['Q', 93, 74, 81, 74], ['L', 19, 74], ['Q', 7, 74, 7, 62], ['L', 7, 38], ['Q', 7, 26, 19, 26], ['Z']] },
  triangle: { name: '三角', path: () => [['M', 50, 12], ['L', 90, 84], ['L', 10, 84], ['Z']] },
  diamond: { name: 'ひし形', path: () => [['M', 50, 8], ['L', 88, 50], ['L', 50, 92], ['L', 12, 50], ['Z']] },
  heart: { name: 'ハート', path: () => [['M', 50, 86], ['Q', 8, 58, 9, 34], ['Q', 10, 14, 29, 14], ['Q', 43, 14, 50, 29], ['Q', 57, 14, 71, 14], ['Q', 90, 14, 91, 34], ['Q', 92, 58, 50, 86], ['Z']] },
  hexagon: { name: '六角形', path: () => [['M', 29, 13], ['L', 71, 13], ['L', 92, 50], ['L', 71, 87], ['L', 29, 87], ['L', 8, 50], ['Z']] },
  burst: { name: 'ギザギザ', path: () => [...burst(), ['Z']] }
};

const COLOR = /^#[0-9a-f]{6}$/;
/** 使える値にそろえる。塗りも線も無い（何も見えない）ものは、細い線を付ける。 @param {ShapeSpec} s @returns {ShapeSpec} */
export function normalizeShape(s) {
  const fill = String(s.fill).toLowerCase(), stroke = String(s.stroke).toLowerCase(), width = Math.round(Number(s.strokeWidth));
  const out = {
    shape: Object.hasOwn(SHAPES, s.shape) ? s.shape : DEFAULT_SHAPE.shape, fill: fill === 'none' || COLOR.test(fill) ? fill : DEFAULT_SHAPE.fill,
    stroke: COLOR.test(stroke) ? stroke : DEFAULT_SHAPE.stroke, strokeWidth: Number.isFinite(width) ? Math.max(0, Math.min(STROKE_MAX, width)) : DEFAULT_SHAPE.strokeWidth
  };
  if (out.fill === 'none' && !out.strokeWidth) out.strokeWidth = 1;
  return out;
}
/** 素材に付ける名前。originalFileName が、形と色の覚え書き。 @param {ShapeSpec} spec */
export function shapeNames(spec) {
  const s = normalizeShape(spec);
  return { displayName: '図形（' + SHAPES[s.shape].name + '）', originalFileName: ['shape-1', s.shape, s.fill.replace('#', ''), s.stroke.slice(1), s.strokeWidth].join('_') + '.png' };
}
/** 素材から、形と色を読む。図形でなければ null。 @param {any} asset @returns {ShapeSpec|null} */
export function shapeOf(asset) {
  const m = asset?.kind === 'image' && /^shape-1_([a-z]+)_([0-9a-f]{6}|none)_([0-9a-f]{6})_(\d{1,2})\.png$/.exec(String(asset.originalFileName));
  if (!m || !Object.hasOwn(SHAPES, m[1]) || Number(m[4]) > STROKE_MAX) return null;
  return { shape: /** @type {ShapeKind} */ (m[1]), fill: m[2] === 'none' ? 'none' : '#' + m[2], stroke: '#' + m[3], strokeWidth: Number(m[4]) };
}

/** 透ける面に描く。 @param {any} g 2D の描画先（size×size。まだ何も描いていない） @param {ShapeSpec} spec @param {number} size */
export function drawShape(g, spec, size) {
  const s = normalizeShape(spec), k = size / 100;
  g.beginPath();
  for (const [op, ...v] of SHAPES[s.shape].path()) {
    const p = v.map(x => x * k);
    if (op === 'M') g.moveTo(p[0], p[1]);
    else if (op === 'L') g.lineTo(p[0], p[1]);
    else if (op === 'Q') g.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else if (op === 'C') { g.arc(p[0], p[1], p[2], 0, Math.PI * 2); g.closePath(); }
    else g.closePath();
  }
  if (s.fill !== 'none') { g.fillStyle = s.fill; g.fill(); }
  if (s.strokeWidth) { g.lineJoin = 'round'; g.lineWidth = s.strokeWidth * k; g.strokeStyle = s.stroke; g.stroke(); }
}

/** 図形の PNG を作る（端末の中だけ）。 @param {ShapeSpec} spec @returns {Promise<File>} */
export async function shapeFile(spec) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SHAPE_PX;
  const g = canvas.getContext('2d');
  if (!g) throw Object.assign(new Error('絵を作れない'), { code: 'IMAGE_DECODE_FAILED' });
  drawShape(g, spec, SHAPE_PX);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  canvas.width = canvas.height = 1;
  if (!blob) throw Object.assign(new Error('絵を作れない'), { code: 'IMAGE_DECODE_FAILED' });
  return new File([/** @type {Blob} */ (blob)], shapeNames(spec).originalFileName, { type: 'image/png' });
}
