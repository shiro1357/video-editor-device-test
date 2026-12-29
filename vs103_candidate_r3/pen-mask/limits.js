// 上限と操作の数値。すべて実験的な初期値（ユーザーの承認済みの値ではない。実機では未確認）。

/** 1 つの形の点の数の上限。 */
export const MAX_POINTS = 64;
/** 閉じるのに要る点の数。 */
export const MIN_CLOSED_POINTS = 3;
/** つまみ（点からのずれ）の 1 成分の大きさの上限（素材の割合）。 */
export const MAX_HANDLE = 1;
/** 指の当たり判定の半径（画面の画素 = CSS px）。直径 44 px。 */
export const HIT_RADIUS = 22;
/** これより小さい指の動きは、ドラッグではなくタップ（画面の画素）。 */
export const DRAG_SLOP = 6;
/** 型の 1 辺の上限（画素）。 */
export const MAX_RASTER_SIDE = 4096;
