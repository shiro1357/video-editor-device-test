// 文字の飾り（背景の四角・光・色の移り変わり。VS-86）の描き方。同梱の字体（renderer.js）と取り込んだフォント（app/fonts/draw.js）が同じこれを使う。
// 大きさは字の大きさに対する割合で、どれも実験的な初期値。色だけを編集データに持つ（text-rules.js の TEXT_DECOR_KEYS）。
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
 * 縁取り → 中の色の順に、字を描く。光があるときは、先に光の付いた字を描いてから、上に字を描き直す。
 * @param {any} g @param {any} style @param {number} stroke 縁の太さ（画素） @param {number} size @param {readonly (readonly [string, number, number])[]} at 字と、基準の点
 */
export function paintGlyphs(g, style, stroke, size, at) {
  const draw = () => {
    if (stroke > 0) {
      g.strokeStyle = style.strokeColor; g.lineJoin = 'round'; g.lineCap = 'round';
      g.lineWidth = stroke * 2; // 線は輪郭の両側に付く。内側は中の色で隠れる
      for (const [ch, x, y] of at) g.strokeText(ch, x, y);
    }
    /** 行ごとの塗り（色の移り変わりは、行の上・中ほど・下） @type {Map<number, any>} */
    const fills = new Map();
    for (const [ch, x, y] of at) {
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
    }
  };
  if (style.glowColor) {
    g.save();
    g.shadowColor = style.glowColor; g.shadowBlur = BLUR * size; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
    draw();
    g.restore();
  }
  draw();
}
