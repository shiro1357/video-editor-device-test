// 書き出しの理由（code） → 画面に出す短い日本語。
/** @type {Readonly<Record<string, string>>} */
const MESSAGES = Object.freeze({
  JOB_INVALID: 'この編集は、まだ書き出せない作りです。',
  BUSY: '別の画面で書き出しています。終わってから、もう一度押してください。',
  NO_SPACE: '端末の空き容量が足りないため、書き出せませんでした。',
  TOO_LARGE_FOR_MEMORY: 'この端末の保存場所に書けず、長い動画は書き出せません。',
  VIDEO_ENCODER_UNSUPPORTED: 'この端末では、映像（H.264）を書き出せません。',
  AUDIO_ENCODER_UNSUPPORTED: 'この端末では、音声（AAC）を書き出せません。',
  SOURCE_FAILED: '元の動画を読み取れなかったため、書き出しを止めました。',
  INTERRUPTED: '画面のロックやアプリの切り替えで止まったようです。もう一度書き出してください。',
  CANCELLED: '書き出しを中止しました。',
  VERIFY_FAILED: 'できた動画の検査に合格しなかったため、消しました。',
  FAILED: '書き出しに失敗しました。異常が続くときは、ページを閉じて報告してください。'
});
/** @param {string} code */
export const exportMessage = code => MESSAGES[code] || MESSAGES.FAILED;
