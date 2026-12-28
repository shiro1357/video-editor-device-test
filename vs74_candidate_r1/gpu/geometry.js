// 置き方の計算。純粋な関数。座標は左上が原点。
/**
 * 出力の画素 → 素材の箱の中の位置（0〜1）の 2×3 の行列。順: 画面の中央 + 位置 → 回転（時計回り）→ 拡大 → アンカー（Render Plan §5.2）。
 * @param {{width: number, height: number}} canvas @param {{width: number, height: number}} sequence
 * @param {{width: number, height: number}} picture 向きを直したあとの素材の大きさ @param {'contain'|'cover'} fit
 * @param {{positionX: number, positionY: number, scaleX: number, scaleY: number, rotationDeg: number, anchorX: number, anchorY: number}} t
 */
export function placement(canvas, sequence, picture, fit, t) {
  const m = Math.min(canvas.width / sequence.width, canvas.height / sequence.height);
  const ox = (canvas.width - sequence.width * m) / 2, oy = (canvas.height - sequence.height * m) / 2;
  const k = (fit === 'cover' ? Math.max : Math.min)(sequence.width / picture.width, sequence.height / picture.height);
  const w = picture.width * k, h = picture.height * k;
  const r = t.rotationDeg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const cx = sequence.width / 2 + t.positionX, cy = sequence.height / 2 + t.positionY;
  // uv = anchor + S^-1 R(-r) ((p - offset) / m - center) / (w, h)
  const a = c / (m * t.scaleX * w), b = s / (m * t.scaleX * w), d = -s / (m * t.scaleY * h), e = c / (m * t.scaleY * h);
  const px = ox + cx * m, py = oy + cy * m;
  return {
    matrix: [a, b, t.anchorX - a * px - b * py, d, e, t.anchorY - d * px - e * py],
    /** 素材 1 画素が、画面の何画素か（拡大を当てる前） */ baseScale: k,
    /** 出力の中の画面の範囲 [x0, y0, x1, y1] */ area: [ox, oy, ox + sequence.width * m, oy + sequence.height * m]
  };
}
