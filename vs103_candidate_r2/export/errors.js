// 書き出しのエラーと、止まった理由の分類。DOM・WebCodecs・Mediabunny に触らない。

/** 画面・記録に出す理由。 */
export const EXPORT_CODES = Object.freeze([
  'JOB_INVALID',               // 依頼（export-job/1・/2）の形が違う
  'BUSY',                      // ほかの画面が書き出している
  'NO_SPACE',                  // 空き不足（始める前・書いている途中）
  'TOO_LARGE_FOR_MEMORY',      // OPFS に書けず、メモリーで作るには大きすぎる
  'VIDEO_ENCODER_UNSUPPORTED', // 映像のエンコーダーが使えない
  'AUDIO_ENCODER_UNSUPPORTED', // 音声のエンコーダーが使えない
  'VIDEO_SETTINGS_UNSUPPORTED', // 選んだ大きさ・速さ・形式の映像を、この端末では作れない
  'AUDIO_SETTINGS_UNSUPPORTED', // 選んだ音の設定を、この端末では作れない
  'TEXT_FONT_FAILED',          // 文字のある編集で、文字の形（フォント）を読めない（始める前に断る）
  'TEXT_DRAW_FAILED',          // 文字を描けない
  'SOURCE_FAILED',             // 元の動画を読めない・解読できない
  'SIZE_NOT_AVAILABLE',        // 選んだ大きさは、この編集では作れない（VS-60）
  'RANGE_INVALID',             // 書き出す範囲が正しくない（VS-60）
  'IMAGE_FAILED',              // 画像を作れない（VS-60）
  'INTERRUPTED',               // 画面のロックやアプリの切り替えのあとに失敗した
  'CANCELLED',                 // 利用者が中止した
  'GIF_TOO_LONG',              // GIF にするには長すぎる（VS-102）
  'VERIFY_FAILED',             // できたファイルの検査に不合格
  'PICTURE_MISMATCH',          // できた動画の絵が、書き出したものと大きく違う（検査。content-check.js）
  'SOUND_MISMATCH',            // できた動画の音が、ほとんど鳴っていない（同上）
  'GPU_UNAVAILABLE',           // 見た目（番号 5）を描くのに要る WebGL2 が使えない
  'GPU_CONTEXT_LOST',          // 描く画面が失効した（自動でやり直さない）
  'GPU_FAILED',                // そのほかの、GPU で描くときの失敗
  'TACHIE_MISSING',            // 立ち絵の素材が、この端末に無い（始める前に断る）
  'TACHIE_FAILED',             // 立ち絵の素材か声を読めない（始める前に断る）
  'FAILED'                     // その他
]);

export class ExportError extends Error {
  /** @param {string} code EXPORT_CODES のどれか @param {string} message @param {unknown} [cause] */
  constructor(code, message, cause) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
    this.cause = cause;
  }
}

/** 隠れたことが原因とは言えないもの（隠れたあとでも、そのままの理由を出す）。 */
const DEFINITE = ['JOB_INVALID', 'BUSY', 'NO_SPACE', 'TOO_LARGE_FOR_MEMORY', 'VIDEO_ENCODER_UNSUPPORTED', 'AUDIO_ENCODER_UNSUPPORTED', 'VIDEO_SETTINGS_UNSUPPORTED', 'AUDIO_SETTINGS_UNSUPPORTED', 'TEXT_FONT_FAILED', 'TEXT_DRAW_FAILED', 'CANCELLED', 'SIZE_NOT_AVAILABLE', 'RANGE_INVALID', 'GPU_UNAVAILABLE', 'TACHIE_MISSING', 'TACHIE_FAILED'];

/** 容量の上限に達したエラーか（包まれていても見つける）。 @param {any} e */
function isQuota(e) {
  for (let x = e, i = 0; x && i < 5; x = x.cause, i++) if (x.name === 'QuotaExceededError' || x.code === 22) return true;
  return false;
}

/**
 * 例外 → 理由。cause は記録用の、分ける前の理由（code かエラーの種類の名前だけ。文章は入れない）。
 * @param {unknown} e @param {{aborted: boolean, hidden: boolean}} s aborted: 中止を頼まれた。hidden: 書き出し中にページが隠れたことがある
 * @returns {{code: string, cause: string}}
 */
export function classify(e, s) {
  const x = /** @type {any} */ (e);
  const own = x instanceof ExportError && EXPORT_CODES.includes(x.code) ? x.code : null;
  const inner = x && x.cause ? x.cause : x;
  const name = [inner && inner.code, inner && inner.name, own].find(v => typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(v)) || 'Unknown';
  if (s.aborted) return { code: 'CANCELLED', cause: 'CANCELLED' };
  if (isQuota(x)) return { code: 'NO_SPACE', cause: 'QuotaExceededError' };
  const code = own || 'FAILED';
  return { code: s.hidden && !DEFINITE.includes(code) ? 'INTERRUPTED' : code, cause: name };
}
