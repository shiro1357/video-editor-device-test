// 場面の絵を描く関数（VS-40）。再生（video-engine.js）と書き出し（app/export/run-export.js）が、同じこれを使う。文字は、このあとに呼ぶ側が描く。
// - 1 倍の大きさは「比率を保って画面に収まる大きさ」（中央）。そこから、大きさ → 回転（時計回り）→ 位置（画面の中央からのずれ。編集の画面の画素）の順に当てる（Render Plan §5.2）。
// - 見せ方が既定（transform が無い）なら、変える前とまったく同じ描き方。元の動画の向き（回転）は VideoSample.draw が 1 回だけ当てる。
// - 暗くなる切り替え（clip.fadeInUs・fadeOutUs。番号 3）は、絵の上に黒を重ねて作る。編集のコマの始まりの時刻で決める（再生と書き出しで同じ）。
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';
import { drawStill } from '../image/still.js';
import { fillOf } from '../project/background.js';

/** @typedef {{positionX: number, positionY: number, scaleX: number, scaleY: number, rotationDeg: number}} SceneTransform */

/**
 * 時刻 tUs（編集のコマの始まり）での、場面の明るさ（0 は黒、1 はそのまま）。直線（Render Plan §2.4 の例外）。
 * @param {{timelineStartUs: number, timelineEndUs: number, fadeInUs?: number, fadeOutUs?: number}} clip @param {number} tUs
 */
export function sceneBrightness(clip, tUs) {
  const len = clip.timelineEndUs - clip.timelineStartUs, u = Math.max(0, Math.min(len - 1, tUs - clip.timelineStartUs)), fadeIn = clip.fadeInUs || 0, fadeOut = clip.fadeOutUs || 0;
  return (u < fadeIn ? u / fadeIn : 1) * (u >= len - fadeOut ? (len - u) / fadeOut : 1);
}
/** 時刻 tUs を含むコマでの明るさ。 @param {Parameters<typeof sceneBrightness>[0]} clip @param {number} tUs @param {{num: number, den: number}} frameRate */
export const sceneBrightnessAt = (clip, tUs, frameRate) => (clip.fadeInUs || clip.fadeOutUs ? sceneBrightness(clip, frameToUs(usToFrame(tUs, frameRate), frameRate)) : 1);

/**
 * 時刻 tUs（編集のコマの始まり）が、この場面と前の場面の混ざる時間の中なら、この場面の濃さ（0〜1）。外なら null。直線（番号 4。再生と書き出しで同じ）。
 * @param {{timelineStartUs: number, crossfadeInUs?: number}} clip この場面（後ろの場面） @param {number} tUs
 */
export function sceneMix(clip, tUs) {
  const d = clip.crossfadeInUs || 0, u = tUs - clip.timelineStartUs;
  return d && u < d ? Math.max(0, u) / d : null;
}
/** 時刻 tUs を含むコマでの濃さ。 @param {Parameters<typeof sceneMix>[0]} clip @param {number} tUs @param {{num: number, den: number}} frameRate */
export const sceneMixAt = (clip, tUs, frameRate) => (clip.crossfadeInUs ? sceneMix(clip, frameToUs(usToFrame(tUs, frameRate), frameRate)) : null);

/** 混ぜるときに、後ろの場面を一度描く画面の外の canvas。 @param {any} canvas 描き先（同じ大きさで使う） */
export function createScratch(canvas) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(canvas.width, canvas.height);
  return canvas.ownerDocument.createElement('canvas');
}

/**
 * 前の場面の絵の上に、後ろの場面の絵全体（黒の余りを含む。見せ方を当てたあと）を、濃さ alpha で重ねる。
 * @param {any} g @param {{width: number, height: number}} canvas @param {any} scratch createScratch で作ったもの @param {number} alpha
 * @param {(g: any, canvas: any) => void} below 前の場面を描く @param {(g: any, canvas: any) => void} above 後ろの場面を描く
 */
export function drawMixed(g, canvas, scratch, alpha, below, above) {
  below(g, canvas);
  if (scratch.width !== canvas.width) scratch.width = canvas.width;
  if (scratch.height !== canvas.height) scratch.height = canvas.height;
  above(scratch.getContext('2d', { alpha: false }), scratch);
  g.globalAlpha = alpha;
  g.drawImage(scratch, 0, 0);
  g.globalAlpha = 1;
}

/** 描いた絵を暗くする。文字は、このあとに描く（暗くしない）。 @param {any} g @param {{width: number, height: number}} canvas @param {number} brightness */
export function darken(g, canvas, brightness) {
  if (!(brightness < 1)) return;
  g.globalAlpha = 1 - brightness;
  g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.globalAlpha = 1;
}

/** 編集の画面を canvas の中央に収める形にして、画面の外を切る（g.save() のあとに呼ぶ）。 @param {any} g @param {{width: number, height: number}} canvas @param {{width: number, height: number}} sequence */
function intoSequence(g, canvas, sequence) {
  const { width: sw, height: sh } = sequence, m = Math.min(canvas.width / sw, canvas.height / sh);
  g.translate((canvas.width - sw * m) / 2, (canvas.height - sh * m) / 2);
  g.scale(m, m);
  g.beginPath(); g.rect(0, 0, sw, sh); g.clip(); // 編集の画面の外は黒のまま
}
/** 中央からの見せ方（位置 → 回転 → 大きさ）を当てる。 @param {any} g @param {{width: number, height: number}} sequence @param {SceneTransform} t */
function place(g, sequence, t) {
  g.translate(sequence.width / 2 + t.positionX, sequence.height / 2 + t.positionY);
  g.rotate(t.rotationDeg * Math.PI / 180);
  g.scale(t.scaleX, t.scaleY);
}

/**
 * 重ねた写真・動画を、奥 → 手前の順に描く（D-091・VS-76）。items は still（写真）か frame（動画のコマ）を持つ。主の映像と暗くなる切り替えのあと、文字の前に呼ぶ。主の映像の見せ方・暗さは、かけない。
 * @param {any} g @param {{width: number, height: number}} canvas @param {{width: number, height: number}} sequence
 * @param {readonly {still: {canvas: any, width: number, height: number}, transform: SceneTransform}[]} items
 */
export function drawOverlays(g, canvas, sequence, items) {
  for (const { still, frame, transform } of items) {
    g.save();
    intoSequence(g, canvas, sequence);
    place(g, sequence, transform);
    const pw = still ? still.width : frame.sample.displayWidth, ph = still ? still.height : frame.sample.displayHeight;
    const k = Math.min(sequence.width / pw, sequence.height / ph), w = pw * k, h = ph * k;
    if (still) g.drawImage(still.canvas, -w / 2, -h / 2, w, h); else frame.sample.draw(g, -w / 2, -h / 2, w, h);
    g.restore();
  }
}

/**
 * 背景（sequence.background。無ければ黒）で塗ってから、絵を描く。
 * @param {any} g 2D の描画先 @param {{width: number, height: number}} canvas
 * @param {{sample?: any, still?: {canvas: any, width: number, height: number}}|null|undefined} picture 無ければ黒だけ
 * @param {{width: number, height: number}} [sequence] 編集の画面の大きさ（transform があるときに要る） @param {SceneTransform} [transform]
 */
export function drawScene(g, canvas, picture, sequence, transform) {
  const still = picture && picture.still, sample = picture && picture.sample;
  const background = fillOf(/** @type {any} */ (sequence));
  if (still && !transform) { drawStill(g, canvas, still, background); return; }
  g.fillStyle = background; g.fillRect(0, 0, canvas.width, canvas.height);
  if (!still && !sample) return;
  const pw = still ? still.width : sample.displayWidth, ph = still ? still.height : sample.displayHeight;
  const put = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => { if (still) g.drawImage(still.canvas, x, y, w, h); else sample.draw(g, x, y, w, h); };
  if (!transform) {
    const k = Math.min(canvas.width / pw, canvas.height / ph), w = pw * k, h = ph * k;
    put((canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    return;
  }
  const screen = /** @type {{width: number, height: number}} */ (sequence), { width: sw, height: sh } = screen;
  const k = Math.min(sw / pw, sh / ph), w = pw * k, h = ph * k;
  g.save();
  intoSequence(g, canvas, screen);
  place(g, screen, transform);
  put(-w / 2, -h / 2, w, h);
  g.restore();
}
