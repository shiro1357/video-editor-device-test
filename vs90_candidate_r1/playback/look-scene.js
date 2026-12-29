// 番号 5 の見た目（VS-64）を描く。再生（video-engine.js）と書き出し（app/export/run-export.js）が、同じこれを使う。
// - 見た目の値がある編集だけ、WebGL2 の部品（app/gpu）で場面と重ねた写真を描き、できた絵を今までの 2D の canvas に写す。値が無ければ、この道は通らない（今と同じ描き方）。
// - 文字は、いつも写真より手前なので、2D の canvas に直接描く（変形・動きがある文字だけ、別の canvas に描いてから当てる）。
// - 時刻 atUs は、編集のコマの始まり。失敗は GpuRenderError のまま投げる（自動でやり直さない。呼ぶ側が理由を出して止める）。
import { createRenderer } from '../gpu/renderer.js';
import { layerState, maskState } from '../gpu/animation.js';
import { POSITION_ABS_MAX, DEFAULT_TRANSFORM as TEXT_DEFAULT } from '../overlay/constants.js';
import { textBox } from '../overlay/layout.js';
import { decorMargin } from '../overlay/decor.js';
import { advanceOf } from '../overlay/glyphs.js';
import { sharedFontLibrary } from '../fonts/shared.js';
import { userFontOf } from '../project/v5.js';
import { charCells, charParts, charStates, textLines } from '../text/char-animation.js';
import { sceneBrightness, sceneMix } from './draw-scene.js';
import { overlaysAtUs } from './overlay-at.js';

/** 場面・重ねた写真に、2D では描かない値があるか。 @param {any} c */
const hasValues = c => !!(c.cover || c.look || c.keyframes || c.animation || c.transitionType || (c.transform && ('opacity' in c.transform || 'anchorX' in c.transform || 'anchorY' in c.transform)));
/** この再生リストの絵は、GPU の部品で描くか。 @param {any} playlist */
export const needsGpu = playlist => playlist.fit === 'cover' || !!playlist.belowTextTracks || playlist.clips.some(hasValues) || (playlist.overlays || []).some((/** @type {any} */ o) => !!o.below || hasValues(o));

/** 場面の一部だけのモザイク・ぼかし（cover）を、同じ絵にもう一度重ねて描くときのクリップ。見た目・動きは場面と同じで、マスクと効果だけを差し替える。 @param {any} c */
function coverClip(c) {
  const { keyframes: own, ...effect } = c.cover, { mask, mosaic, blur, ...keep } = c.look || {};
  const { maskPosition, maskScale, maskRotation, ...rest } = c.keyframes || {};
  return { ...c, cover: undefined, look: { ...keep, ...effect }, keyframes: { ...rest, ...own } };
}

/** 時間で見せ方が変わるか。 @param {any} c */
const moves = c => !!(c.keyframes || c.animation || (c.motion && (c.motion.keyframes || c.motion.animation)));
/** 文字の motion（再生リストの形）を、layerState が読む形に戻す。 @param {any} c */
const whole = c => (c.motion ? { ...c, transform: { ...c.transform, ...c.motion.transform }, keyframes: c.motion.keyframes, animation: c.motion.animation } : c);
/**
 * 時間で動くものの、今の見せ方を 1 つの文字列にする（同じなら描き直さない）。動くものが無ければ空。
 * @param {any} playlist @param {number} atUs @param {number} clipIndex 今の場面（隙間は -1） @param {readonly any[]} texts 出ている文字
 */
export function motionKey(playlist, atUs, clipIndex, texts) {
  let key = '';
  const add = (/** @type {any} */ c) => {
    if (moves(c)) key += JSON.stringify(layerState(c, atUs, playlist)) + JSON.stringify(maskState(c, atUs));
    if (c.cover?.keyframes) key += JSON.stringify(maskState(coverClip(c), atUs));
  };
  if (clipIndex >= 0) {
    add(playlist.clips[clipIndex]);
    if (clipIndex > 0 && sceneMix(playlist.clips[clipIndex], atUs) !== null) add(playlist.clips[clipIndex - 1]);
  }
  for (const o of overlaysAtUs(playlist.overlays, atUs)) add(o);
  for (const t of texts) {
    const c = whole(t);
    add(c);
    const parts = charParts(c, atUs);
    if (parts.length) key += JSON.stringify(charStates(parts, textLines(c.text)));
  }
  return key;
}

/**
 * GPU で場面を描くもの。作れなければ GpuRenderError。片付けは dispose。
 * @param {{createCanvas: () => any, onLost?: () => void}} o
 */
export function createLookScene(o) {
  const out = o.createCanvas(), renderer = createRenderer(out, { onLost: o.onLost });
  /** 動画のコマを、向きを直した絵にする canvas（今の場面・前の場面） @type {any[]} */
  const slots = [];
  /** @param {any} picture コマ（sample）か写真（still） @param {number} slot */
  function sourceOf(picture, slot) {
    if (picture.still) return picture.still.canvas;
    const sample = picture.sample, c = slots[slot] || (slots[slot] = o.createCanvas());
    if (c.width !== sample.displayWidth) c.width = sample.displayWidth;
    if (c.height !== sample.displayHeight) c.height = sample.displayHeight;
    sample.draw(c.getContext('2d', { alpha: false }), 0, 0, c.width, c.height); // 向き（回転）は、ここで 1 回だけ当たる
    return c;
  }
  return {
    /**
     * canvas を黒にしてから、場面 → 重ねた写真を描く。
     * @param {any} g 2D の描画先 @param {{width: number, height: number}} canvas @param {any} playlist
     * @param {{atUs: number, scene?: {clip: any, picture: any}|null, under?: {clip: any, picture: any}|null, mix?: number|null,
     *   overlays?: readonly {item: any, still?: any, frame?: any, transform: any}[], belowTexts?: readonly {zOrder: number, canvas: any}[]}} f
     *   overlays: 写真（still）か動画のコマ（frame）。item.below があるものは場面より奥。belowTexts: 場面より奥の文字を描いた透明の canvas
     */
    paint(g, canvas, playlist, f) {
      if (out.width !== canvas.width) out.width = canvas.width;
      if (out.height !== canvas.height) out.height = canvas.height;
      const layer = (/** @type {{clip: any, picture: any}} */ s, /** @type {number} */ slot) => ({ source: sourceOf(s.picture, slot), look: s.clip.look, transform: layerState(s.clip, f.atUs, playlist), fade: sceneBrightness(s.clip, f.atUs), maskMotion: maskState(s.clip, f.atUs) });
      // 場面と、その一部だけのモザイク・ぼかし（同じ絵を重ねるので、解読は増えない。切り替えの中でも一緒に動く）
      const layers = (/** @type {{clip: any, picture: any}} */ s, /** @type {number} */ slot) => {
        const base = layer(s, slot);
        if (!s.clip.cover) return [base];
        const top = coverClip(s.clip);
        return [base, { ...base, look: top.look, transform: layerState(top, f.atUs, playlist), maskMotion: maskState(top, f.atUs) }];
      };
      // 重ねたものは、切り替えに混ぜず、はめ込み（contain）で置く。塗りつぶし（cover）は場面だけ（実験的な決まり）
      const overlayLayer = (/** @type {any} */ x, /** @type {number} */ n) => ({ source: x.still ? x.still.canvas : sourceOf(x.frame, 2 + n), look: x.item.look, transform: layerState({ ...x.item, transform: x.transform }, f.atUs, playlist), fit: 'contain', maskMotion: maskState(x.item, f.atUs) });
      const over = (f.overlays || []).map((x, n) => ({ x, n }));
      // 場面より奥: 重ねた絵と文字を、段の番号の順に
      const below = [...over.filter(o => o.x.item.below).map(o => ({ z: o.x.item.below, layer: () => overlayLayer(o.x, o.n) })),
        ...(f.belowTexts || []).filter(t => t.zOrder < 0).map(t => ({ z: t.zOrder, layer: () => ({ source: t.canvas, fit: 'contain' }) }))].sort((a, b) => a.z - b.z);
      // 場面より手前: ふつうは重ねた絵だけ（並びのまま）。文字が間に入るときは、段の番号の順に
      const front = [...over.filter(o => !o.x.item.below).map(o => ({ z: o.x.item.above || 0, layer: () => overlayLayer(o.x, o.n) })),
        ...(f.belowTexts || []).filter(t => t.zOrder > 0).map(t => ({ z: t.zOrder, layer: () => ({ source: t.canvas, fit: 'contain' }) }))].sort((a, b) => a.z - b.z);
      /** @type {any[]} */
      const items = below.map(b => b.layer());
      if (f.scene) {
        const to = layers(f.scene, 0);
        if (f.under && f.mix !== null && f.mix !== undefined) items.push({ transition: { type: f.scene.clip.transitionType || 'mix', progress: f.mix, from: layers(f.under, 1), to } });
        else items.push(...to);
      }
      items.push(...front.map(b => b.layer()));
      renderer.render({ width: playlist.width, height: playlist.height, fit: playlist.fit, background: playlist.background, items });
      // 動画には透明が無いので、透明の背景は黒の上に重ねる
      g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(out, 0, 0);
    },
    dispose() { renderer.dispose(); for (const c of [out, ...slots]) { c.width = 1; c.height = 1; } }
  };
}

/**
 * 場面より奥の文字を、段ごとに透明の canvas へ描く（GPU の部品で、場面の下に重ねる）。
 * @param {any[]} pool 使い回す canvas の入れ物 @param {{width: number, height: number}} target @param {any} playlist @param {any} painter
 * @param {readonly {zOrder: number, texts: readonly any[]}[]} groups @param {number} atUs @param {() => any} createCanvas
 */
export function paintBelowTexts(pool, target, playlist, painter, groups, atUs, createCanvas) {
  return groups.map((group, i) => {
    const canvas = pool[2 * i] || (pool[2 * i] = createCanvas()), scratch = () => pool[2 * i + 1] || (pool[2 * i + 1] = createCanvas());
    if (canvas.width !== target.width) canvas.width = target.width;
    if (canvas.height !== target.height) canvas.height = target.height;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    paintTextsWithMotion(g, target, playlist, painter, group.texts, atUs, scratch);
    return { zOrder: group.zOrder, canvas };
  });
}

/** 位置のほかに何も変えていない文字か。 @param {any} c */
const isPlainText = c => !c.motion;

/** 文字 c の字ごとの四角。幅は、同梱の字体は表から、取り込んだフォントは canvas で測る。 @param {any} g @param {any} c @param {ReturnType<typeof charParts>} parts @param {number} m 編集の画面 → 描く先の倍率 */
function cellsOf(g, c, parts, m) {
  const lines = textLines(c.text), size = c.style.fontSizePx * m, sha = userFontOf(c.style);
  const family = sha === null ? null : sharedFontLibrary()?.family(sha);
  if (sha !== null && !family) return []; // まだ読んでいないフォントは、絵も出ていない
  g.save();
  if (family) g.font = size.toFixed(4) + 'px "' + family + '"';
  const measure = (/** @type {string} */ v) => (family ? g.measureText(v).width : [...v].reduce((w, ch) => w + (advanceOf(ch) || 0), 0) / 1000 * size);
  const cells = charCells({ lines, states: charStates(parts, lines), size, lineHeight: c.style.lineHeight, align: c.style.align, margin: Math.ceil(c.style.strokeWidthPx * m + size * 0.3) + decorMargin(c.style, size), measure });
  g.restore();
  return cells;
}

/**
 * 文字を描く。変形・動きが無ければ、今までどおり painter にまとめて渡す。
 * @param {any} g @param {{width: number, height: number}} target @param {any} playlist
 * @param {{draw: (g: any, target: any, edit: any, texts: any[]) => void, box?: (clip: any, edit: any) => ({width: number, height: number}|null)}} painter @param {readonly any[]} texts 奥 → 手前 @param {number} atUs
 * @param {() => any} scratchOf 変形する文字を描く canvas（使い回す）
 */
export function paintTextsWithMotion(g, target, playlist, painter, texts, atUs, scratchOf) {
  const edit = { width: playlist.width, height: playlist.height };
  if (texts.every(isPlainText)) { painter.draw(g, target, edit, /** @type {any[]} */ (texts)); return; }
  const m = Math.min(target.width / edit.width, target.height / edit.height), ox = (target.width - edit.width * m) / 2, oy = (target.height - edit.height * m) / 2;
  for (const c of texts) {
    if (isPlainText(c)) { painter.draw(g, target, edit, [c]); continue; }
    const s = layerState(whole(c), atUs, edit), parts = charParts(whole(c), atUs);
    const plain = (/** @type {number} */ x, /** @type {number} */ y) => ({ kind: c.kind, id: c.id, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs, text: c.text, style: c.style, transform: { ...TEXT_DEFAULT, positionX: x, positionY: y } });
    const moveOnly = !parts.length && s.scaleX === 1 && s.scaleY === 1 && s.rotationDeg === 0 && s.opacity === 1 && s.anchorX === 0.5 && s.anchorY === 0.5;
    if (moveOnly && Math.abs(s.positionX) <= POSITION_ABS_MAX && Math.abs(s.positionY) <= POSITION_ABS_MAX) { painter.draw(g, target, edit, [plain(s.positionX, s.positionY)]); continue; }
    if (!(s.scaleX > 0 && s.scaleY > 0 && s.opacity > 0)) continue;
    // 画面の中央に描いてから、位置・回転・大きさ・不透明度を当てる。アンカーは文字のかたまりの中の割合
    // 取り込んだフォントの文字は、枠の大きさも、そのフォントで測る
    const centered = plain(0, 0), box = (painter.box && painter.box(centered, edit)) || textBox(centered, edit), scratch = scratchOf();
    if (scratch.width !== target.width) scratch.width = target.width;
    if (scratch.height !== target.height) scratch.height = target.height;
    const sg = scratch.getContext('2d');
    sg.clearRect(0, 0, scratch.width, scratch.height);
    painter.draw(sg, target, edit, [centered]);
    g.save();
    g.translate(ox + (edit.width / 2 + s.positionX) * m, oy + (edit.height / 2 + s.positionY) * m);
    g.rotate(s.rotationDeg * Math.PI / 180);
    g.scale(s.scaleX, s.scaleY);
    const x = -(target.width / 2 + (s.anchorX - 0.5) * box.width * m), y = -(target.height / 2 + (s.anchorY - 0.5) * box.height * m);
    if (!parts.length) {
      g.globalAlpha = Math.min(1, s.opacity);
      g.drawImage(scratch, x, y);
    } else {
      // 1 字ずつの動き: まとめて描いた絵から、字ごとに切り出して置く
      for (const cell of cellsOf(sg, c, parts, m)) {
        const sx = Math.round(target.width / 2) + cell.x, sy = Math.round(target.height / 2) + cell.y;
        g.globalAlpha = Math.min(1, s.opacity) * cell.alpha;
        g.drawImage(scratch, sx, sy, cell.width, cell.height, x + sx, y + sy + cell.dy, cell.width, cell.height);
      }
    }
    g.restore();
  }
}
