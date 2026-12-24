// クリップの絵と波形の部品の決まった値。どれも「実験的な初期値」で、ユーザーの承認済みの値ではない。

/** 覚えておく形の版。絵・波形の作り方を変えたら上げる（違う版のものは、読んだときに捨てて作り直す）。 */
export const CACHE_FORMAT = 'clip-visuals/1';
/** IndexedDB の専用の場所。編集データ・枠・動画の保存庫とは別。 */
export const DB_NAME = 'clip-visuals-v1';
/** 覚えておく量の上限（全部の動画の合計）。超えたら、使っていない順に消す。 */
export const CACHE_LIMIT_BYTES = 64 * 1024 * 1024;
/** 端末の空きがこれより少ないときは、覚えない（動画の取り込みや編集の保存の邪魔をしない）。 */
export const FREE_MARGIN_BYTES = 256 * 1024 * 1024;
/** IndexedDB の返事を待つ上限。過ぎたら、覚えずに動く。 */
export const CACHE_TIMEOUT_MS = 5000;

/** 絵の時刻の格子の、いちばん細かい間隔（1/32 秒）。粗い段階は、この 2 倍・4 倍…。粗い段階の時刻は、必ず細かい段階にもある（使い回せる）。 */
export const BASE_STEP_US = 31250;
/** 格子の段階の数（いちばん粗い間隔は 64 秒）。 */
export const STEP_LEVELS = 12;
/** 手元に持つ絵の枚数の上限。 */
export const MAX_HELD = 240;
/** 手元に持つ絵の合計の上限（RGBA で数えたバイト数）。 */
export const MAX_HELD_BYTES = 32 * 1024 * 1024;
/** 1 つの解読器で続けて作る絵の数の上限。 */
export const BATCH_MAX = 8;
/** 開いたままにする動画の数の上限（目次と読み込みの控えがメモリーに載るため）。 */
export const MAX_OPEN_SOURCES = 2;
/** 同じ動画で、続けてこの回数だけ失敗したら、その動画の絵はあきらめる（自動で繰り返さない）。 */
export const MAX_FAILURES = 3;

/** 波形のいちばん細かい間隔（元の音のサンプル数）。48 kHz で約 5.3 ミリ秒。 */
export const WAVE_BIN = 256;
/** 波形の途中を覚える間隔（サンプル数。48 kHz で約 5 分）。 */
export const WAVE_CHECKPOINT = 14400000;
/** 波形を続けて計算する時間の上限。過ぎたら画面にゆずる。 */
export const WAVE_SLICE_MS = 8;
