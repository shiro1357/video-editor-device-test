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
  'PROJECT_UNSUPPORTED',        // 番号 5 の、まだ描けない（鳴らせない）値がある。details.features に名前
  'NO_VIDEO_TRACK',
  'AUDIO_TRACK_UNSUPPORTED',    // 番号 1 に音声トラックがある、または番号 2 に、効果音・重なる BGM がある（今回は対象外）
  'AUDIO_EDIT_UNSUPPORTED',     // 場面ごとの音量・フェード、左右、BGM の消音などを変えてある、または音を外してある（今回は対象外）
  'TEXT_UNSUPPORTED',           // 描けない文字がある（描く部品が無い場合を含む）
  'TEXT_BEHIND_UNSUPPORTED',    // 映像より奥の文字トラックに文字がある（今回は対象外）
  'IMAGE_CLIP_UNSUPPORTED',     // 画像クリップがある（今回は対象外）
  'EXTRA_VIDEO_TRACK_UNSUPPORTED', // 2 本目以降の映像トラックにクリップがある（今回は対象外）
  'TRACK_DISABLED_UNSUPPORTED', // 主の映像トラック、または文字の入ったトラックが無効（今回は対象外）
  'TRANSFORM_UNSUPPORTED',      // 既定以外の変形（今回は対象外）
  'SOURCE_KEY_INVALID',         // sourceKeyOf が文字列を返さない
  'LOOKAHEAD_INVALID',          // 先読み幅が範囲外（0 より大きく 20 秒以下）
  'CHANNEL_LAYOUT_UNSUPPORTED', // モノラル・ステレオ以外、または不明
  'NOT_H264',                   // H.264 でも HEVC でもない動画、または HEVC の設定を読めない動画（再生しない）
  'NOT_MP4',                    // HEVC だが、MP4・MOV として読めない（MKV など）
  'HEVC_OS_BLOCKED',            // Windows・OS が分からない端末での HEVC の動画（解読器を作る前に断る。D-075）
  'HDR_UNSUPPORTED',            // HEVC の HDR（PQ・HLG）
  'DOLBY_VISION_UNSUPPORTED',   // Dolby Vision
  'BIT_DEPTH_UNSUPPORTED',      // HEVC の 8 ビット以外
  'CHROMA_UNSUPPORTED',         // HEVC の 4:2:0 以外
  'NO_VIDEO_STREAM',            // 映像が無い
  'AUDIO_FILE_UNSUPPORTED',     // 音のファイル（BGM）が、WAV・MP3・M4A（AAC）でない、または読めない
  'AUDIO_FILE_CHANNELS',        // 音のファイルが、モノラル・ステレオ以外
  'AUDIO_FILE_DECODE_UNSUPPORTED', // この端末で、音のファイルを解読できない
  'AUDIO_FILE_HAS_VIDEO',       // BGM に動画のファイルを選んだ
  'VIDEO_DECODE_UNSUPPORTED',   // この端末で映像を解読できない
  'AUDIO_DECODE_UNSUPPORTED',   // この端末で音声を解読できない
  'SOURCE_OPEN_FAILED',         // 動画を開けない
  'NO_AUDIO_CONTEXT',           // 音の出力（Web Audio）が使えない
  'AUDIO_STALLED',              // 再生中に、音の取り出しが返ってこない（作り直してもだめだった）
  'AUDIO_CLOCK_STOPPED',        // 再生中に、音の出口の時刻が進まない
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
