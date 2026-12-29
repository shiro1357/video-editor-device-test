// 文字の飾り（背景の四角・光・色の移り変わり。VS-86）の描き方。同梱の字体（renderer.js）と取り込んだフォント（app/fonts/draw.js）が同じこれを使う。
// 大きさは字の大きさに対する割合で、どれも実験的な初期値。色だけを編集データに持つ（text-rules.js の TEXT_DECOR_KEYS）。
// 影（VS-93）は text-details.js の shadow。背景の四角には付けず、字だけに付ける。
import { shadowColorOf } from '../project/text-details.js';

const PAD_X = 0.3, PAD_Y = 0.08, RADIUS = 0.2, BLUR = 0.35;

/** かたまりの外へ、飾りがはみ出す分（画素）。 @param {any} style @param {number} size 字の大きさ（画素） */
export const decorMargin = (style, size) => Math.ceil(Math.max(style.backgroundColor ? PAD_X * size : 0, style.glowColor ? BLUR * size * 1.5 : 0));

/** 背景の四角（角は丸い）。(0, 0) は、かたまりの左上。 @param {any} g @param {any} style @param {number} width @param {number} height @param {number} size */
export function paintBackground(g, style, width, height, size) {
  if (!style.backgroundColor) return;
  const x = -PAD_X * size, y = -PAD_Y * size, w = width + 2 * PAD_X * size, h = height + 2 * PAD_Y * size, r = Math.min(RADIUS * size, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
  g.fillStyle = style.backgroundColor;
  g.fill();
}

/**
 * 影の値を、描く先の画素にする。無ければ null。reach は、影が絵の外へ出る最大の長さ（ぼかしの裾まで）。
 * @param {any} style @param {number} k 編集の画面 → 描く先の倍率
 */
export function shadowAt(style, k) {
  const s = style.shadow;
  if (!s) return null;
  const x = s.offsetX * k, y = s.offsetY * k, blur = s.blurPx * k, soft = Math.ceil(blur * 1.5) + 1;
  return { color: shadowColorOf(s), x, y, blur, soft, reach: Math.ceil(Math.max(Math.abs(x), Math.abs(y))) + soft };
}
/**
 * 字だけを描いた絵を、影を付けて置く（縁取りと中の色を 1 枚にしてから 1 回だけ。中の色の影が、縁取りに重ならない）。
 * @param {any} g 変形していない canvas（影のずれとぼかしは、変形の影響を受けないため） @param {any} image @param {number} x @param {number} y @param {{color: string, x: number, y: number, blur: number}} shadow
 */
export function drawWithShadow(g, image, x, y, shadow) {
  g.save();
  g.shadowColor = shadow.color; g.shadowOffsetX = shadow.x; g.shadowOffsetY = shadow.y; g.shadowBlur = shadow.blur;
  g.drawImage(image, x, y);
  g.restore();
}

/**
 * 縁取り → 中の色の順に、字を描く。光があるときは、先に光の付いた字を描いてから、上に字を描き直す。
 * @param {any} g @param {any} style @param {number} stroke 縁の太さ（画素） @param {number} size @param {readonly (readonly [string, number, number, ({x: number, y: number}|undefined)?])[]} at 字と、基準の点。4 つ目があれば、そこを中心に右へ 90 度回す（点は中心から）
 */
export function paintGlyphs(g, style, stroke, size, at) {
  /** @param {{x: number, y: number}|undefined} turn @param {() => void} fn */
  const turned = (turn, fn) => {
    if (!turn) { fn(); return; }
    g.save(); g.translate(turn.x, turn.y); g.rotate(Math.PI / 2); fn(); g.restore();
  };
  const draw = () => {
    if (stroke > 0) {
      g.strokeStyle = style.strokeColor; g.lineJoin = 'round'; g.lineCap = 'round';
      g.lineWidth = stroke * 2; // 線は輪郭の両側に付く。内側は中の色で隠れる
      for (const [ch, x, y, turn] of at) turned(turn, () => g.strokeText(ch, x, y));
    }
    /** 行ごとの塗り（色の移り変わりは、行の上・中ほど・下） @type {Map<number, any>} */
    const fills = new Map();
    for (const [ch, x, y, turn] of at) turned(turn, () => {
      if (style.gradientColor) {
        let fill = fills.get(y);
        if (!fill) {
          fill = g.createLinearGradient(0, y - 0.85 * size, 0, y + 0.1 * size);
          fill.addColorStop(0, style.color); fill.addColorStop(0.55, style.gradientColor); fill.addColorStop(1, style.color);
          fills.set(y, fill);
        }
        g.fillStyle = fill;
      } else g.fillStyle = style.color;
      g.fillText(ch, x, y);
    });
  };
  if (style.glowColor) {
    g.save();
    g.shadowColor = style.glowColor; g.shadowBlur = BLUR * size; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
    draw();
    g.restore();
  }
  draw();
}
