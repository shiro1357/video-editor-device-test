// 再生の部品（playback）のエラー。code で種類を見分ける（message は人が読むための説明）。DOM・Web Audio・Mediabunny には触らない。

export const PLAYBACK_ERROR_CODES = Object.freeze([
  'INPUT_INVALID',              // 引数の形・値が正しくない
  'PLAYLIST_INVALID',           // 再生リストの形が違う
  'PLAYLIST_EMPTY',             // クリップが 1 つも無い
  'CLIP_INVALID',               // クリップの時刻・区間が正しくない
  'DUPLICATE_CLIP_ID',
  'SPEED_UNSUPPORTED',          // 再生速度が 1 倍でない
  'OVERLAP',                    // クリップが重なる
  'DURATION_MISMATCH',          // durationUs が最後のクリップの終わりと違う
  'PROJECT_INVALID',            // 編集データが検査（validateProject）に通らない
  'NO_VIDEO_TRACK',
  'AUDIO_TRACK_UNSUPPORTED',    // 音声トラックがある（今回は対象外）
  'IMAGE_CLIP_UNSUPPORTED',     // 画像クリップがある（今回は対象外）
  'EXTRA_VIDEO_TRACK_UNSUPPORTED', // 2 本目以降の映像トラックにクリップがある（今回は対象外）
  'TRACK_DISABLED_UNSUPPORTED', // 最初の映像トラックが無効（今回は対象外）
  'TRANSFORM_UNSUPPORTED',      // 既定以外の変形（今回は対象外）
  'SOURCE_KEY_INVALID',         // sourceKeyOf が文字列を返さない
  'LOOKAHEAD_INVALID',          // 先読み幅が範囲外（0 より大きく 20 秒以下）
  'CHANNEL_LAYOUT_UNSUPPORTED', // モノラル・ステレオ以外、または不明
  'NOT_H264',                   // H.264 以外の動画（再生しない）
  'NO_VIDEO_STREAM',            // 映像が無い
  'VIDEO_DECODE_UNSUPPORTED',   // この端末で映像を解読できない
  'AUDIO_DECODE_UNSUPPORTED',   // この端末で音声を解読できない
  'SOURCE_OPEN_FAILED',         // 動画を開けない
  'NO_AUDIO_CONTEXT',           // 音の出力（Web Audio）が使えない
  'NOT_LOADED',                 // load の前に呼んだ
  'DESTROYED',                  // destroy の後に呼んだ
  'DECODE_FAILED'               // 再生中の解読の失敗
]);

/** 種類（code）つきのエラー。 */
export class PlaybackError extends Error {
  /**
   * @param {string} code PLAYBACK_ERROR_CODES のどれか
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'PlaybackError';
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.details = details || {};
  }
}
