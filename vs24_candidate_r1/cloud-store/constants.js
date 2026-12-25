// クラウド保存の核（VS-02f）の決まった値。待ち時間・回数・大きさは「実験的な初期値」で、ユーザーの承認済みの値ではない。

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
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
