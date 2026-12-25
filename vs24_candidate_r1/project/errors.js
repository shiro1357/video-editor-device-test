// 編集データ（Project Model）部品のエラー。code で種類を見分ける（message は人が読むための説明）。

/** @typedef {(
 *   'INPUT_INVALID' | 'OPAQUE_REF_INVALID' | 'MEDIA_INDEX_INVALID' | 'ORIENTATION_UNSUPPORTED' |
 *   'SIZE_MISMATCH' | 'FRAME_RATE_REQUIRED' | 'FRAME_RATE_MISMATCH' | 'PROJECT_INVALID'
 * )} ProjectErrorCode */

/** 種類（code）つきのエラー。 */
export class ProjectError extends Error {
  /**
   * @param {ProjectErrorCode} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'ProjectError';
    /** @type {ProjectErrorCode} */
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.details = details || {};
  }
}

/** すべてのエラーコード（テストと呼び出し側の分岐のため）。 */
export const PROJECT_ERROR_CODES = Object.freeze([
  'INPUT_INVALID', 'OPAQUE_REF_INVALID', 'MEDIA_INDEX_INVALID', 'ORIENTATION_UNSUPPORTED',
  'SIZE_MISMATCH', 'FRAME_RATE_REQUIRED', 'FRAME_RATE_MISMATCH', 'PROJECT_INVALID'
]);
