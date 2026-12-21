// Media Index 部品のエラー。code で種類を見分ける（message は人が読むための説明）。

/** @typedef {(
 *   'INPUT_INVALID' | 'FILE_TOO_LARGE' | 'SHA256_UNAVAILABLE' |
 *   'NOT_MP4' | 'MALFORMED_MP4' | 'NOT_H264' | 'FRAGMENTED_MP4' |
 *   'NO_VIDEO_TRACK' | 'MULTIPLE_VIDEO_TRACKS' | 'MULTIPLE_SAMPLE_DESCRIPTIONS' |
 *   'NO_SAMPLES' | 'UNSAFE_INTEGER' | 'PARSER_MISMATCH' | 'SAMPLE_TABLE_INCONSISTENT' |
 *   'UNSUPPORTED_EDIT_LIST' | 'DUPLICATE_PTS' | 'SAMPLE_OVERLAP' | 'SAMPLE_OUTSIDE_SEGMENT' |
 *   'INDEX_INVALID' |
 *   'MOOV_TOO_LARGE' | 'READ_FAILED' | 'ABORTED'
 * )} MediaIndexErrorCode */

/** 種類（code）つきのエラー。 */
export class MediaIndexError extends Error {
  /**
   * @param {MediaIndexErrorCode} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'MediaIndexError';
    /** @type {MediaIndexErrorCode} */
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.details = details || {};
  }
}

/** すべてのエラーコード（テストと呼び出し側の分岐のため）。 */
export const ERROR_CODES = Object.freeze([
  'INPUT_INVALID', 'FILE_TOO_LARGE', 'SHA256_UNAVAILABLE',
  'NOT_MP4', 'MALFORMED_MP4', 'NOT_H264', 'FRAGMENTED_MP4',
  'NO_VIDEO_TRACK', 'MULTIPLE_VIDEO_TRACKS', 'MULTIPLE_SAMPLE_DESCRIPTIONS',
  'NO_SAMPLES', 'UNSAFE_INTEGER', 'PARSER_MISMATCH', 'SAMPLE_TABLE_INCONSISTENT',
  'UNSUPPORTED_EDIT_LIST', 'DUPLICATE_PTS', 'SAMPLE_OVERLAP', 'SAMPLE_OUTSIDE_SEGMENT',
  'INDEX_INVALID',
  // VS-01e-2a で追加（ファイルから必要な範囲だけ読む入口）
  'MOOV_TOO_LARGE', 'READ_FAILED', 'ABORTED'
]);
