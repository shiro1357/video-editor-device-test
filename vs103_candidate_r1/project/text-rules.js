// 文字（TextClip）の範囲・初めの値の、ただ 1 つの置き場。編集データの検査（validate-project-v2.js）と、描く部品（app/overlay）の両方がここを使う。
// 2 か所に別々に書くと「保存できるのに描けない」ものができるため、狭い方（描ける範囲）にそろえた。どれも「実験的な初期値」で、ユーザーの承認済みの値ではない。

/** 編集データに書くフォントの名前（版つき）。 */
export const TEXT_FONT_ID = 'noto-sans-jp-bold/1';
/** 使える範囲 [最小, 最大]。大きさ・太さ・位置は、編集の画面の画素。 */
export const TEXT_RANGES = Object.freeze({
  textLength: Object.freeze([1, 500]),          // 字数（改行も数える）
  fontSizePx: Object.freeze([8, 1000]),
  strokeWidthPx: Object.freeze([0, 100]),       // 字の外側に見える太さ
  lineHeight: Object.freeze([0.8, 3]),          // 字の大きさに対する倍率
  position: Object.freeze([-32768, 32768])      // 画面の中央からのずれ
});
/** 文字の飾りの色（背景の四角・光・色の移り変わりの 2 色目。VS-86）。どれも省ける。番号 5 以上だけ。 */
export const TEXT_DECOR_KEYS = Object.freeze(['backgroundColor', 'glowColor', 'gradientColor']);
export const TEXT_ALIGNS = Object.freeze(['left', 'center', 'right']);
/** 初めの見た目。大きさは、短い辺が 1080 の画面のとき。 */
export const DEFAULT_TEXT_STYLE = Object.freeze({
  fontId: TEXT_FONT_ID, fontSizePx: 80, color: '#ffffff', strokeColor: '#000000', strokeWidthPx: 6, align: 'center', lineHeight: 1.3
});
/** 変形の既定値。文字で変えられるのは位置だけ（拡大・回転・透明度は、まだ描けない）。 */
export const DEFAULT_TEXT_TRANSFORM = Object.freeze({
  positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5
});
