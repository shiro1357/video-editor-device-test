// 再生計画（Render Plan）部品のエラー。code で種類を見分ける（message は人が読むための説明）。
// 再生計画の「診断」（diagnostics.js）とは別物: 診断は計画の中に入る。エラーは計画を作れないときに投げる。

/** @typedef {(
 *   'INPUT_INVALID' | 'PROJECT_INVALID' | 'SEQUENCE_NOT_FOUND' | 'UNSUPPORTED_IN_THIS_STAGE' | 'RESOLVER_INVALID' | 'PLAN_INVALID'
 * )} RenderPlanErrorCode */

/** 種類（code）つきのエラー。 */
export class RenderPlanError extends Error {
  /**
   * @param {RenderPlanErrorCode} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'RenderPlanError';
    /** @type {RenderPlanErrorCode} */
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.details = details || {};
  }
}

/** すべてのエラーコード（テストと呼び出し側の分岐のため）。 */
export const RENDER_PLAN_ERROR_CODES = Object.freeze([
  'INPUT_INVALID', 'PROJECT_INVALID', 'SEQUENCE_NOT_FOUND', 'UNSUPPORTED_IN_THIS_STAGE', 'RESOLVER_INVALID', 'PLAN_INVALID'
]);
