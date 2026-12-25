// 文字を描く部品（overlay）の決まった値。範囲と初めの値は「実験的な初期値」で、ユーザーの承認済みの値ではない。
// 範囲・初めの値の元は app/project/text-rules.js（編集データの検査と同じ値を使うため）。ここでは名前を付け直すだけ。
import { DEFAULT_TEXT_STYLE, DEFAULT_TEXT_TRANSFORM, TEXT_ALIGNS, TEXT_FONT_ID, TEXT_RANGES } from '../project/text-rules.js';

/** @param {readonly number[]} r */
const range = r => Object.freeze({ min: r[0], max: r[1] });

/** 編集データに書くフォントの名前（版つき）。形を差し替えるときは、版を上げて別の名前にする。 */
export const FONT_ID = TEXT_FONT_ID;
/** canvas で使う名前。端末に入っている「Noto Sans JP」と取り違えないように、専用の名前にする。 */
export const FONT_FAMILY = 'overlay-noto-sans-jp-bold-1';
export const FONT_WEIGHT = '700';

export const TEXT_MAX = TEXT_RANGES.textLength[1]; // 字数の上限（改行も数える）
export const FONT_SIZE = range(TEXT_RANGES.fontSizePx);          // 編集の画面の画素
export const STROKE_WIDTH = range(TEXT_RANGES.strokeWidthPx);    // 編集の画面の画素。字の外側に見える太さ
export const LINE_HEIGHT = range(TEXT_RANGES.lineHeight);        // 字の大きさに対する倍率
export const POSITION_ABS_MAX = TEXT_RANGES.position[1]; // 画面の中央からのずれの上限
export const ALIGNS = TEXT_ALIGNS;
export const SIZE_MAX = 16384;                     // 描く先・編集の画面の 1 辺の上限

/** 使い回す文字の絵の上限（数と、画素の合計。4K の画面 2 枚分 = 約 66 MB）。 */
export const CACHE_MAX_ENTRIES = 16;
export const CACHE_MAX_PIXELS = 3840 * 2160 * 2;

/** 初めの値（設計案 §2）。 */
export const DEFAULT_STYLE = DEFAULT_TEXT_STYLE;
/** 変形の既定値。文字で変えられるのは位置だけ（今回）。 */
export const DEFAULT_TRANSFORM = DEFAULT_TEXT_TRANSFORM;
