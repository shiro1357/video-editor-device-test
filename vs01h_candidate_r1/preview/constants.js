// 映像プレビュー（VS-01c）の待ち時間などの決まった値。指示書 VS-01c v1.1 の値。
// ミリ秒。ここを変えると実機での判定条件が変わるので、変えたら記録に残すこと。

/** video 要素の読み込み（loadeddata）を待つ上限。過ぎたら片付けて理由を表示する（自動でやり直さない）。 */
export const LOAD_TIMEOUT_MS = 15000;
/** シーク1回を待つ上限。過ぎたら「判定できない」（自動でやり直さない）。 */
export const SEEK_TIMEOUT_MS = 5000;
/** seeked と新しいコマの通知がそろってから、結果を決めるまで待つ時間。 */
export const SETTLE_MS = 80;
/** pause の後、次のシークを始めるまで・停止位置を決めるまで待つ時間。 */
export const PAUSE_SETTLE_MS = 80;
/** 片付けの後、video 要素が空に戻ったこと（readyState=0 かつ networkState=0 または 3）を確かめる上限。 */
export const CLEANUP_CONFIRM_MS = 2500;
/** 片付けの確認の間隔。 */
export const CLEANUP_POLL_MS = 50;
/** 読み込み直後、最初のコマの通知（rVFC）を待つ時間。来なければコマ 0 へシークして表示する。 */
export const INITIAL_FRAME_WAIT_MS = 300;
/** play() の結果を待つ上限。過ぎたら止めて「再生を始められなかった」とする。 */
export const PLAY_START_TIMEOUT_MS = 5000;
/** 記録（JSON）に残すシーク・再生などの件数の上限。超えたら古いものから捨て、捨てた数を残す。 */
export const RECORD_LIMIT = 2000;
/** 「JSONを保存」のダウンロード用 Object URL を解放するまでの時間。iPad で保存の確認画面に時間がかかっても無効にならないよう 60 秒（r1 は 1 秒だった）。 */
export const SAVE_URL_REVOKE_MS = 60000;
