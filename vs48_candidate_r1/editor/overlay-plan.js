// 重ねた写真（D-091）の大きさ・位置の計算。純粋な関数（DOM に触らない）。数値はどれも「実験的な初期値」。
// 大きさは、編集データでは「比率を保って画面に収まる大きさ」を 1 倍とする倍率。画面では「画面の横幅に対する、写真の横幅の %」で見せる。

/** 足したとき: 横幅は画面の 3 分の 1。縦長の写真が大きくなりすぎないように、高さは画面の半分まで。画面の端との間は、横幅の 3 %。 */
export const NEW_OVERLAY = Object.freeze({ widthRatio: 1 / 3, maxHeightRatio: 1 / 2, marginRatio: 0.03 });
/** 大きさのつまみの範囲（画面の横幅に対する %）。 */
export const OVERLAY_PERCENT = Object.freeze([5, 100]);

const TURNED = new Set(['transpose', 'rotate-90', 'transverse', 'rotate-270']);

/** 倍率 1 のときの大きさ（編集の画面の画素）。向きを当てたあとの縦横で決める。 @param {any} asset 写真の素材 @param {{width: number, height: number}} screen */
export function fittedSize(asset, screen) {
  const turned = TURNED.has(asset.sourceOrientation), w = turned ? asset.height : asset.width, h = turned ? asset.width : asset.height;
  const k = Math.min(screen.width / w, screen.height / h);
  return { width: w * k, height: h * k };
}
/** 今の大きさ（画面の横幅に対する %）。 @param {number} scale @param {any} asset @param {{width: number, height: number}} screen */
export const percentOf = (scale, asset, screen) => Math.round(scale * fittedSize(asset, screen).width / screen.width * 100);
/** % から倍率。 @param {number} percent @param {any} asset @param {{width: number, height: number}} screen */
export const scaleOf = (percent, asset, screen) => percent / 100 * screen.width / fittedSize(asset, screen).width;

/** 足すときの見せ方: 右上。 @param {any} asset @param {{width: number, height: number}} screen */
export function newOverlayTransform(asset, screen) {
  const fit = fittedSize(asset, screen), scale = Math.min(screen.width * NEW_OVERLAY.widthRatio / fit.width, screen.height * NEW_OVERLAY.maxHeightRatio / fit.height);
  const margin = screen.width * NEW_OVERLAY.marginRatio, w = fit.width * scale, h = fit.height * scale;
  return { positionX: Math.round(screen.width / 2 - margin - w / 2), positionY: Math.round(margin + h / 2 - screen.height / 2), scaleX: scale, scaleY: scale };
}
