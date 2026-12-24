// 文字を描く部品（overlay）の決まった値。範囲と初めの値は「実験的な初期値」で、ユーザーの承認済みの値ではない。

/** 編集データに書くフォントの名前（版つき）。形を差し替えるときは、版を上げて別の名前にする。 */
export const FONT_ID = 'noto-sans-jp-bold/1';
/** canvas で使う名前。端末に入っている「Noto Sans JP」と取り違えないように、専用の名前にする。 */
export const FONT_FAMILY = 'overlay-noto-sans-jp-bold-1';
export const FONT_WEIGHT = '700';

export const TEXT_MAX = 500;                       // 字数の上限（改行も数える）
export const FONT_SIZE = Object.freeze({ min: 8, max: 1000 });      // 編集の画面の画素
export const STROKE_WIDTH = Object.freeze({ min: 0, max: 100 });    // 編集の画面の画素。字の外側に見える太さ
export const LINE_HEIGHT = Object.freeze({ min: 0.8, max: 3 });     // 字の大きさに対する倍率
export const POSITION_ABS_MAX = 32768;             // 画面の中央からのずれの上限
export const ALIGNS = Object.freeze(['left', 'center', 'right']);
export const SIZE_MAX = 16384;                     // 描く先・編集の画面の 1 辺の上限

/** 使い回す文字の絵の上限（数と、画素の合計。4K の画面 2 枚分 = 約 66 MB）。 */
export const CACHE_MAX_ENTRIES = 16;
export const CACHE_MAX_PIXELS = 3840 * 2160 * 2;

/** 初めの値（設計案 §2）。大きさは高さ 1080 の画面のとき。 */
export const DEFAULT_STYLE = Object.freeze({
  fontId: FONT_ID, fontSizePx: 80, color: '#ffffff', strokeColor: '#000000', strokeWidthPx: 6, align: 'center', lineHeight: 1.3
});
/** Project Model v1 の変形の既定値。文字で変えられるのは位置だけ（今回）。 */
export const DEFAULT_TRANSFORM = Object.freeze({
  positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5
});
