// 書き出し（VS-03）の決まった値。数値は「実験的な初期値」で、ユーザーの承認済みの値ではない（大きさ・速さの上限は D-060）。

export const JOB_FORMAT = 'export-job/1';
/** 設定を選べる依頼（VS-06、D-066）。選べる値は settings.js。 */
export const JOB_FORMAT_2 = 'export-job/2';
/** 収める大きさ（横長。縦長なら入れ替える）と、コマの速さの上限（D-060）。 */
export const BOX_LONG = 1920;
export const BOX_SHORT = 1080;
export const MAX_FPS = 30;
/** 速さの上限の余裕（%）。録画ソフトの目盛りの都合で 30 をわずかに超えるだけの動画（30.30fps など）を、半分に落とさない（D-069）。 */
export const FPS_MARGIN_PERCENT = 2;
/** 映像のビットレートの基準（1920×1080・30fps）と下限・受け付ける上限。 */
export const VIDEO_BITRATE_BASE = 8000000;
export const VIDEO_BITRATE_MIN = 1000000;
export const VIDEO_BITRATE_MAX = 50000000;
/** 設定を広げた依頼（VS-60: 範囲・QHD とカスタムの大きさ・4 段階の画質・96〜320 kbps）。 */
export const JOB_FORMAT_3 = 'export-job/3';
/** /2 の下限（「軽い」は標準の半分）と上限（4K・60 コマ・「高い」）。 */
export const VIDEO_BITRATE_MIN_2 = VIDEO_BITRATE_MIN / 2;
export const VIDEO_BITRATE_MAX_2 = 150000000;
/** 音声のビットレート。先頭から順に、使えるものを選ぶ。 */
export const AUDIO_BITRATES = Object.freeze([192000, 128000]);
export const AUDIO_SAMPLE_RATE = 48000;
/** 音を作って渡す窓の長さ（サンプル。約 10 秒）と、エンコーダーへ渡す 1 回分。 */
export const AUDIO_WINDOW_SAMPLES = 480000;
export const AUDIO_PIECE_SAMPLES = 9600;
/** キーフレームの間隔（秒）。 */
export const KEYFRAME_SEC = 2;
/** エンコーダーの待ち・書き込みの待ちの上限（コマ）。 */
export const MAX_ENCODE_QUEUE = 6;
export const MAX_PENDING_WRITES = 32;
/** 読み手が溜めるコマの上限（今のクリップ・準備中の次のクリップ）と、次のクリップの準備を始める時期。 */
export const READER_FRAMES = 4;
export const NEXT_READER_FRAMES = 2;
export const NEXT_READER_LEAD_US = 2000000;
/** OPFS に書けないとき、メモリーで作ってよい大きさの見込み。 */
export const MEMORY_LIMIT_BYTES = 200000000;
/** 片付けの 1 つ 1 つを待つ上限（ミリ秒）。応答が無くても、残りの片付けへ進む。 */
export const CLEANUP_WAIT_MS = 5000;
/** 進みが止まったと知らせるまで（見えている時間だけ。ミリ秒）。 */
export const STALL_MS = 30000;
/** 重ねた動画 1 本の読み手が持つコマの上限（実験的な初期値） */
export const OVERLAY_FRAMES = 3;
