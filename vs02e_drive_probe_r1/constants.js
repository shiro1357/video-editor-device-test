// ドライブ実験（VS-02e）の決まった値。待ち時間・大きさは「実験的な初期値」で、ユーザーの承認済みの値ではない。
export const PAGE_VERSION = 'drive-probe/0.1.0';
export const REPORT_FORMAT = 'vs02e-drive-probe/1';
/** ドライブに置くファイルの形（実験用の包み。編集データの文字列を text にそのまま入れる）。 */
export const FILE_FORMAT = 'drive-probe-file/1';
/** 受け取る編集データの形（app/edit-store と同じ名前）。 */
export const EDIT_FORMAT = 'edit-project/1';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const API = 'https://www.googleapis.com';
export const FOLDER_NAME = 'ブラウザ動画編集（実験）';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** この実験の印（appProperties）。 */
export const MARK_KEY = 'driveProbe';
export const MARK_VALUE = 'vs02e';
export const DEVICE_KEY = 'probeDevice';

export const REQUEST_TIMEOUT_MS = 30000;
export const LOGIN_TIMEOUT_MS = 180000;
export const SCRIPT_TIMEOUT_MS = 15000;
/** multipart の上限（公式の説明で 5 MB）に合わせる。選んだファイルにも、包んだあとの大きさにも使う。 */
export const MAX_BYTES = 5000000;
export const DUMMY_BYTES = 20000;
export const LIST_SIZE = 100;

/** 端末の選択肢（記録とドライブの印に入れてよい値）。 */
export const DEVICES = { 'ipad-a16': 'iPad A16', 'ipad-10': 'iPad 第10世代', 'windows-pc': 'Windows PC', other: 'そのほか' };
