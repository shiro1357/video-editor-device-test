// 大きさ・数の上限。すべて実験的な初期値（ユーザーの承認済みの値ではない。実機では未確認）。

/** ZIP ファイルの大きさ。 */
export const MAX_ZIP_BYTES = 100 * 1024 * 1024;
/** PSD ファイルの大きさ（ZIP と同じ）。 */
export const MAX_PSD_BYTES = 100 * 1024 * 1024;
/** PSD のレイヤーの数（フォルダーと、その終わりの印も数える）。 */
export const MAX_PSD_LAYERS = 2000;
/** ZIP の中の項目の数（フォルダーや使わないファイルも数える）。 */
export const MAX_ZIP_ENTRIES = 2000;
/** 読み込むパーツ画像（PNG）の数。 */
export const MAX_PARTS = 500;
/** パーツ画像 1 枚の、展開した大きさ。 */
export const MAX_PART_BYTES = 10 * 1024 * 1024;
/** パーツ画像の、展開した大きさの合計。 */
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
/** 名前（フォルダーを含む）の長さ（バイト）。 */
export const MAX_NAME_BYTES = 300;
/** パーツ画像の 1 辺。重ね合わせる絵の大きさ（canvas）の上限でもある。 */
export { MAX_PART_SIDE } from '../project/tachie-mapping.js';
/** 対応表で使う（解読して持つ）画像の、画素の数の合計（1 画素 4 バイトで約 256 MB）。 */
export const MAX_MAPPED_PIXELS = 64_000_000;
/** 重ねた結果を覚えておく枚数（口 3 × 目 3 で 1 つの表情は最大 9 枚）。 */
export const MAX_COMPOSED = 9;
