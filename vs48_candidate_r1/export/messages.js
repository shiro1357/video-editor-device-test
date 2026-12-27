// 書き出しの理由（code） → 画面に出す短い日本語。
/** @type {Readonly<Record<string, string>>} */
const MESSAGES = Object.freeze({
  JOB_INVALID: 'この編集は、まだ書き出せない作りです。',
  BUSY: '別の画面で書き出しています。終わってから、もう一度押してください。',
  NO_SPACE: '端末の空き容量が足りないため、書き出せませんでした。いらない動画を消してください。',
  TOO_LARGE_FOR_MEMORY: 'この端末の保存場所に書けず、長い動画は書き出せません。',
  VIDEO_ENCODER_UNSUPPORTED: 'この端末では、映像（H.264）を書き出せません。',
  AUDIO_ENCODER_UNSUPPORTED: 'この端末では、音声（AAC）を書き出せません。',
  VIDEO_SETTINGS_UNSUPPORTED: 'この端末では、選んだ「大きさ・コマの速さ・画質・映像の形式」の組み合わせで書き出せません。小さくするか、「標準に戻す」を押してください。',
  AUDIO_SETTINGS_UNSUPPORTED: 'この端末では、選んだ「音」の設定で書き出せません。別の設定にするか、「標準に戻す」を押してください。',
  TEXT_FONT_FAILED: '文字の形（フォント）を読み込めなかったため、書き出しを始めませんでした。編集は残っています。通信できる所でページを開き直してください。',
  TEXT_DRAW_FAILED: '文字を描けなかったため、書き出しを止めました。編集は残っています。',
  SOURCE_FAILED: '元の動画を読み取れなかったため、書き出しを止めました。編集を開き直してください。',
  INTERRUPTED: '画面のロックやアプリの切り替えで止まったようです。もう一度書き出してください。',
  CANCELLED: '書き出しを中止しました。',
  VERIFY_FAILED: 'できた動画の検査に合格しなかったため、消しました。',
  PICTURE_MISMATCH: 'できた動画の絵が、編集と大きく違ったため、消しました。もう一度書き出してください。',
  SOUND_MISMATCH: 'できた動画の音が、ほとんど鳴っていなかったため、消しました。もう一度書き出してください。',
  FAILED: '書き出しに失敗しました。異常が続くときは、ページを閉じて報告してください。'
});
/** @param {string} code */
export const exportMessage = code => MESSAGES[code] || MESSAGES.FAILED;
