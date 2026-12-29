// 編集内容の保存（VS-02d）の決まった値。待ち時間・大きさの数値は「実験的な初期値」で、ユーザーの承認済みの値ではない。

/** 編集データの形の名前。端末内の枠は、ずっと edit-project/1（変えない。前の版で保存した編集がそのまま開ける）。 */
export const EDIT_FORMAT = 'edit-project/1';
/** 書き出すファイルの形（D-057）。edit-project/1 に、再生ヘッドの位置 position を足したもの。読み込みは /1 と /2 の両方。 */
export const EDIT_FILE_FORMAT = 'edit-project/2';
/** 端末ごとの状態（画面の位置）の形の名前。 */
export const VIEW_FORMAT = 'edit-view/1';
/** IndexedDB の名前。project-store-v1（動画 1 本用）とは別。 */
export const DB_NAME = 'edit-store-v1';
export const SLOTS_STORE = 'slots';
export const VIEWS_STORE = 'views';
/** 枠: 今の編集・1 つ前の編集。 */
export const CURRENT = 'current';
export const PREVIOUS = 'previous';
/** 編集の一覧（VS-33、D-085）の鍵。今の枠と同じ入れ物（slots）に足すので、データベースの版は上げない。 */
export const EDIT_PREFIX = 'edit:';
export const META_PREFIX = 'meta:';
/** 上書きする前に読めなかった中身を、消さずに移しておく鍵。 */
export const BROKEN_PREFIX = 'broken:';
/** 「今の編集」「1 つ前」が、一覧のどの版の続きかの控え。 */
export const LINEAGE_KEY = 'library:lineage';
/** 一覧に出すための要約の形の名前。 */
export const LIST_FORMAT = 'edit-list/1';
/** 編集の名前の長さの上限（文字の数。実験的な初期値）。 */
export const NAME_LIMIT = 60;
/** 拡大率（1 コマあたりの CSS ピクセル数）の範囲。timeline_only.html の setZoom と同じ。 */
export const PX_MIN = 0.1;
export const PX_MAX = 80;
/** 編集が変わってから保存するまで・画面の位置が止まってから保存するまでの待ち時間（実験的な初期値）。 */
export const SAVE_DELAY_MS = 300;
export const VIEW_DELAY_MS = 1000;
/** 読み込む編集ファイルの大きさの上限（実験的な初期値）。 */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
