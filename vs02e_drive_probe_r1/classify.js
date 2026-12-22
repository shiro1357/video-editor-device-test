// 応答の分類と、短い日本語。DOM を使わない。Google から来た文章は画面にも記録にも出さない（決まった理由の名前だけを見る）。

const RATE = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded']);
const API_OFF = new Set(['accessNotConfigured', 'SERVICE_DISABLED']);

/** エラーの本文から理由の名前を取り出す（無ければ空）。 @param {any} body @returns {string[]} */
function reasonsOf(body) {
  const e = body && body.error; if (!e || typeof e !== 'object') return [];
  return [...(Array.isArray(e.errors) ? e.errors : []), ...(Array.isArray(e.details) ? e.details : [])].map(x => x && x.reason).filter(r => typeof r === 'string');
}

/** @param {number} status @param {any} body @returns {string} */
export function classifyHttp(status, body) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401) return 'expired';
  if (status === 404) return 'not-found';
  if (status === 429) return 'rate-limit';
  if (status === 403) {
    const r = reasonsOf(body);
    if (r.some(x => RATE.has(x))) return 'rate-limit';
    if (r.includes('storageQuotaExceeded')) return 'storage-full';
    if (r.some(x => API_OFF.has(x))) return 'api-disabled';
    return 'forbidden';
  }
  return status >= 500 ? 'server' : 'http';
}

/** 結果の種類 → 画面の文。記録に入れてよい種類の一覧も兼ねる。 */
export const RESULT_TEXT = {
  ok: '成功しました。',
  expired: '許可が切れました。「②ログイン」を押してください（401）。',
  forbidden: 'この操作は許されていません（403）。',
  'api-disabled': 'Google の設定で、Google Drive API が有効になっていません（403）。',
  'storage-full': 'Google ドライブの空きがありません（403）。',
  'rate-limit': '要求が多すぎると言われました。しばらく待ってから押してください。',
  'not-found': 'ファイルが見つかりません（404）。消されたか、このサイトが作ったものではありません。',
  server: 'Google 側の一時的な不調です。しばらく待ってから押してください（5xx）。',
  http: '想定していない応答でした。',
  network: '通信できませんでした。ネットのつながりを確かめてください。',
  timeout: '30 秒たっても終わらないので、打ち切りました。',
  'bad-response': '応答の中身が読めませんでした。',
  conflict: '別の端末が先に保存しています。書いていません。「C 読み込み」で読み直してください。',
  'conflict-unsure': '前に送った上書きが届いていたか、別の端末が先に保存しています。書いていません。「C 読み込み」で確かめてください。',
  'version-unknown': '版が確かめられないので、書いていません。「C 読み込み」で読み直してください。',
  'not-loaded': '先に「C 読み込み」で読んでください（読んだときの版と比べるため）。',
  mismatch: '中身が変わっています。',
  'overwritten-after': '書きましたが、直後に別の中身になっています。別の端末が続けて保存した可能性があります。',
  'written-unverified': '書けましたが、書いたあとの確かめができませんでした。「C 読み込み」で確かめてください。',
  trashed: 'このファイルはごみ箱に入っています。書いていません。',
  'not-ours': 'この実験の印が無いファイルなので、触りません。',
  'too-large': '5 MB を超えるので、扱いません。',
  'no-token': '先に「②ログイン」を押してください。',
  'no-file': '先に「A 新しく保存」か「B 一覧」でファイルを選んでください。',
  busy: '前の操作が終わるまで待ってください。',
  error: 'ページの中でエラーが起きました。'
};
export const UNSURE_WRITE_TEXT = '書けたかどうか分かりません。一覧で確かめてください（自動では送り直しません）。';

export const LOGIN_TEXT = {
  ok: 'ログインできました。',
  'popup-closed': 'ログインの窓が、終わる前に閉じられました。もう一度押せます。',
  'popup-failed': 'ログインの窓を開けませんでした。もう一度押せます。',
  timeout: '3 分待っても返事が来ませんでした。もう一度押せます。',
  denied: '許可されませんでした。もう一度押せます。',
  'scope-missing': 'ドライブの許可（このサイトが作ったファイルだけ）が付いていないので、使いません。もう一度押して、許可の欄にチェックを入れてください。',
  cancelled: '待つのをやめました。もう一度押せます。',
  interrupted: 'ログインの途中でページが開き直されました。',
  'config-error': 'Google の設定が合っていません（クライアント ID か、ページの住所の登録）。',
  error: 'ログインできませんでした。もう一度押せます。',
  waiting: 'ログインの窓の返事を待っています。'
};
export const PREPARE_TEXT = {
  ok: '準備ができました。「②ログイン」を押せます。',
  'script-failed': 'Google のログインの部品を読み込めませんでした。もう一度「①準備」を押せます。',
  'script-timeout': 'Google のログインの部品の読み込みが 15 秒で終わりませんでした。もう一度「①準備」を押せます。'
};
