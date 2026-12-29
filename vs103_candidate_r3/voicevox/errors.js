// 失敗の種類と、利用者に見せる日本語の文。文に、住所・セリフ・エンジンの返事の中身は入れない。

/** @typedef {'address'|'not-running'|'unreachable'|'cors'|'cors-or-engine'|'lna-denied'|'timeout'|'canceled'|'engine-down'|'engine-error'|'wrong-server'|'invalid-input'|'bad-audio'} ErrorKind */

/** @type {Record<ErrorKind, (site: string) => string>} */
const MESSAGES = {
  address: () => '住所が違います。使えるのは「http://127.0.0.1:50021」（この PC）か、Tailscale の「https://〜.ts.net」だけです（後ろに何も付けない）。',
  'not-running': () => 'VOICEVOX のエンジンが動いていないようです。この端末で VOICEVOX を起動してから、もう一度試してください。\n（iPad ではこの住所は使えません。Tailscale の住所を入れてください。）',
  unreachable: () => '接続先に届きません。住所が違うか、この端末か PC の Tailscale がつながっていないか、PC で tailscale serve が動いていません。',
  cors: site => 'サイトの許可がありません（CORS）。\nPC で http://127.0.0.1:50021/setting を開き、Allow Origin に ' + site + ' を入れて、VOICEVOX を再起動してください。',
  'cors-or-engine': site => '接続先は返事をしましたが、読めませんでした。次のどちらかです。\n・サイトの許可がない（CORS）: VOICEVOX の設定の Allow Origin に ' + site + ' を入れて再起動\n・PC の VOICEVOX が起動していない（Tailscale が代わりに返事をしている）',
  'lna-denied': () => 'ブラウザーの「ローカルネットワーク」の許可がありません（断られた状態です）。\nサイトの設定で、このサイトの許可を「許可」に変えて、読み込み直してください。',
  timeout: () => '時間内に返事がありませんでした。許可の確認が出ていたら答えて、もう一度試してください。',
  canceled: () => '取りやめました。',
  'engine-down': () => '接続先は返事をしましたが、PC の VOICEVOX に届きません。PC で VOICEVOX が起動しているか確かめてください。',
  'engine-error': () => 'VOICEVOX がエラーを返しました。話者やセリフを変えて試してください。',
  'wrong-server': () => '住所が違うようです。返事はありましたが、VOICEVOX の返事ではありません。',
  'invalid-input': () => '入力を受け付けられませんでした。内容を確かめてください。',
  'bad-audio': () => 'VOICEVOX から受け取った音が、WAV として読めませんでした。'
};

export class VoicevoxError extends Error {
  /**
   * @param {ErrorKind} kind
   * @param {{site?: string, message?: string, status?: number, permission?: string}} [o] message: 種類の文より詳しい文があるとき
   */
  constructor(kind, o = {}) {
    super(o.message || MESSAGES[kind](o.site || 'このサイトの住所'));
    this.name = 'VoicevoxError';
    this.kind = kind;
    if (o.status !== undefined) this.status = o.status;
    if (o.permission !== undefined) this.permission = o.permission;
    if (o.permission === 'prompt') this.message += '\n※「ローカルネットワーク」の許可はまだ決まっていません。確認が出たら「許可」を押してください。';
  }
}

/** つながり自体の失敗。まとめて作るときは、この種類で全部を止める（1 行ごとに同じ失敗をくり返さない）。 */
export const FATAL_KINDS = Object.freeze(['address', 'not-running', 'unreachable', 'cors', 'cors-or-engine', 'lna-denied', 'timeout', 'canceled', 'engine-down', 'wrong-server']);
