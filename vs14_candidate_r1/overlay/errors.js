// 文字を描く部品（overlay）のエラー。code で種類を見分ける。message に、利用者が入れた文は入れない。

export const OVERLAY_ERROR_CODES = Object.freeze([
  'INPUT_INVALID',       // 引数の形・値が正しくない
  'TEXT_INVALID',        // 文字の項目が検査（validateTextClip）に通らない。details.issues に理由
  'GLYPH_MISSING',       // 同梱していない字がある（端末の文字で代わりに描かない）
  'FONT_NOT_READY',      // 同梱の文字をまだ読んでいない・読めなかった・片付けた
  'CANVAS_UNAVAILABLE',  // 文字の絵を作る canvas を用意できない（メモリー不足など）
  'DISPOSED'             // 片付けたあとに呼んだ
]);

/** 種類（code）つきのエラー。 */
export class OverlayError extends Error {
  /** @param {string} code OVERLAY_ERROR_CODES のどれか @param {string} message @param {Record<string, unknown>} [details] */
  constructor(code, message, details) {
    super(message);
    this.name = 'OverlayError';
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.details = details || {};
  }
}
