// 編集データの保存庫（VS-01e-2b）の決まった値。どれも「実験的な初期値」で、ユーザー承認済みの値ではない。

/** 保存データの形の名前。 */
export const STORE_FORMAT = 'project-store/1';
/** IndexedDB のデータベース名・保存先の名前・枠のキー（枠は 1 つだけ。上書きする）。 */
export const DB_NAME = 'project-store-v1';
export const OBJECT_STORE_NAME = 'slots';
export const SLOT_KEY = 'current';
/** 拡大率（1 コマあたりの CSS ピクセル数）の範囲。timeline_only.html の setZoom と同じ。 */
export const PX_MIN = 0.1;
export const PX_MAX = 80;
