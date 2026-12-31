// クラウド保存の核（VS-02f）の決まった値。待ち時間・回数・大きさは「実験的な初期値」で、ユーザーの承認済みの値ではない。

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
/** 素材をドライブから取り込むときだけ求める、読むだけの許可（D-162）。保存の許可（SCOPE）とは別に持つ。 */
export const READ_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const API = 'https://www.googleapis.com';
export const LOGIN_TIMEOUT_MS = 180000;
export const REQUEST_TIMEOUT_MS = 30000;

export const FOLDER_NAME = 'ブラウザ動画編集';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** このアプリの印（appProperties）。実験（driveProbe）とは別の名前。 */
export const MARK_KEY = 'browserVideoEditor';
export const MARK_VALUE = 'edit';
export const PROJECT_KEY = 'editProjectId';
/** ドライブでの置き方の形の版。編集データの形（edit-project/1 など）とは別。 */
export const LAYOUT_KEY = 'editLayout';
export const LAYOUT_VALUE = '1';
/** ぶつかりのときに別に残したファイルの印。 */
export const COPY_KEY = 'editCopy';

/** 読み込む大きさの上限（edit-store と同じ 20 MB）と、1 回で送れる大きさの上限（公式の説明で 5 MB）。 */
export const MAX_READ_BYTES = 20 * 1024 * 1024;
export const MAX_SEND_BYTES = 5000000;
export const PAGE_SIZE = 100;
export const MAX_PAGES = 20;

/** 編集が止まってから送るまで・やり直しの間隔の元・やり直しの回数。 */
export const SEND_DELAY_MS = 5000;
export const RETRY_BASE_MS = 2000;
export const MAX_RETRIES = 3;
/** 届いていなかった上書きが、あとから届いていないかを見直すまでの時間。 */
export const LATE_CHECK_MS = 60000;
/** 送る前に残す控えの数（1 つの編集で）。 */
export const MAX_SENDS = 20;

// ---- 素材（動画・BGM・写真・書き出した動画）の置き場（VS-28・D-082）。大きさ・時間・回数は「実験的な初期値」。 ----
/** 素材のファイルの印の値。名前（MARK_KEY）は編集データと同じで、値を分ける（編集の一覧に混ざらない）。 */
export const MEDIA_MARK_VALUE = 'media';
export const MEDIA_SHA_KEY = 'mediaSha256';
export const MEDIA_SIZE_KEY = 'mediaSize';
export const MEDIA_KIND_KEY = 'mediaKind';
export const MEDIA_KINDS = Object.freeze(['video', 'bgm', 'photo', 'export', 'item', 'font', 'tachie']);
/** 1 回に送る量。公式の決まり: 最後を除き 256 KB の倍数。同時にメモリーに持つ量の上限でもある。 */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
/** 1 回に取り戻す範囲（少しずつ書き込み先へ流すので、この量をメモリーに持つわけではない）。 */
export const DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
/** 指紋を作る・確かめるときに 1 回に読む量。 */
export const HASH_BLOCK_BYTES = 4 * 1024 * 1024;
/** 1 回分を送る打ち切り・受け取りが止まったままの打ち切り。 */
export const UPLOAD_TIMEOUT_MS = 300000;
export const STALL_TIMEOUT_MS = 60000;
/** 送り直しを最初からやり直す回数（再開用の URL が使えなくなったとき）。 */
export const MAX_RESTARTS = 2;
/** 再開用の URL を使う期限（公式は 1 週間。余裕を見て短くする）。 */
export const SESSION_LIFE_MS = 6.5 * 24 * 60 * 60 * 1000;
