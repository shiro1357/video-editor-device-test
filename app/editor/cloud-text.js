// クラウド保存（VS-05）の、画面に出す文。DOM に触らない。知らない code でも必ず何か返す。通信のエラーの文章・ファイルの名前と ID は出さない。
/** 端末の時刻の「14:05」。今日でなければ（または always なら）日付も付ける。 @param {number} ms @param {number} nowMs @param {boolean} [always] */
export function clock(ms, nowMs, always = false) {
  const d = new Date(ms), hm = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  return !always && d.toDateString() === new Date(nowMs).toDateString() ? hm : (d.getFullYear() === new Date(nowMs).getFullYear() ? '' : d.getFullYear() + '/') + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
}

/** 送れない・読めない理由 @type {Readonly<Record<string, string>>} */
export const FAILURES = Object.freeze({
  network: 'ネットにつながりませんでした。',
  timeout: '時間がかかりすぎたため、やめました。',
  server: 'Google ドライブの調子が悪いようです。',
  'rate-limit': 'Google ドライブが混み合っています。少し待ってください。',
  'storage-full': 'Google ドライブの空き容量が足りません。',
  forbidden: 'Google ドライブに断られました。ログインし直しても続くときは、設定を確かめてください。',
  rejected: 'Google ドライブに断られました。',
  'bad-response': 'Google ドライブの返事を読めませんでした。',
  'too-large': '編集データが大きすぎます。',
  'invalid-input': '編集データの検査に通りませんでした。',
  invalid: '編集のファイルとして読めません（壊れているか、対応していない版です）。',
  'not-ours': 'このアプリの編集のファイルではないようです。',
  unsupported: '新しい版のアプリで作られたファイルのため、扱えません。',
  'version-unknown': 'ドライブのファイルの版を確かめられませんでした。',
  'list-incomplete': 'ドライブの一覧を最後まで読めませんでした。',
  'not-written': '前の送信は届いていませんでした。',
  unknown: '届いたか確かめられませんでした。',
  'not-found': 'そのファイルは、もうドライブにありません。別の Google アカウントで入っていないかも確かめてください。',
  'login-required': 'ログインが要ります。',
  'backup-failed': 'ドライブの内容を別のファイルに残せなかったため、上書きしませんでした。',
  'local-unsaved': 'まだ端末に保存できていません。上の「保存しました」を待ってから、もう一度押してください。',
  'choose-entry': '先に、どのファイルかを選んでください。',
  'late-write-landed': '前に送ったものが、遅れて届いていました。今の内容を送り直しています。選ばなくて大丈夫です。',
  'no-conflict': 'もう、選ばなくて大丈夫です。',
  busy: '今の送信が終わってから、もう一度押してください。',
  conflict: '選んでいる間に、また別の端末で保存されました。もう一度選んでください。',
  stopped: '途中で取りやめました。もう一度押してください。'
});
/** @param {string|null} status */
export const failureText = status => FAILURES[String(status)] || '思わぬ問題が起きました。もう一度押してください。';

/** ログインの結果 @type {Readonly<Record<string, string>>} */
export const LOGIN_TEXT = Object.freeze({
  'popup-closed': 'ログインの窓が閉じられました。編集は続けられます。',
  'popup-failed': 'ログインの窓を開けませんでした。ブラウザーのポップアップの設定を確かめてください。',
  denied: '許可されませんでした。編集は続けられます。',
  'scope-missing': 'ドライブに保存する許可が付いていません。もう一度ログインして、許可を選んでください。',
  'config-error': 'クライアント ID か、Google 側の設定が合っていません。下の「クライアント ID」を確かめてください。',
  timeout: 'ログインの返事がありませんでした。編集は続けられます。',
  cancelled: '待つのをやめました。編集は続けられます。',
  'not-ready': 'ログインの準備ができていません。少し待ってから押してください。',
  error: 'ログインできませんでした。もう一度押してください。',
  'other-account': 'この端末の今のデータとは別の Google アカウントです。下の「アカウント」で切り替えてから、ログインしてください。'
});
/** @param {string} status */
export const loginText = status => LOGIN_TEXT[status] || LOGIN_TEXT.error;

/** 上にも短く出す理由（押しても何も起きないように見えないため） @type {Readonly<Record<string, string>>} */
export const LOGIN_TOP = Object.freeze({ 'popup-closed': '窓が閉じられました', 'popup-failed': '窓を開けませんでした', denied: '許可されませんでした', 'scope-missing': '許可が足りません', 'config-error': '設定が合っていません', timeout: '返事がありませんでした', error: 'ログインできませんでした', 'other-account': '別のアカウントです' });

/** クライアント ID の入力の結果。 @type {Readonly<Record<string, string>>} */
export const CLIENT_ID_TEXT = Object.freeze({
  ok: 'クライアント ID を、この端末に覚えました。',
  empty: 'クライアント ID を貼ってください。',
  secret: 'それはシークレットです。ここには貼らないでください（入力欄から消しました。覚えていません）。',
  format: 'クライアント ID の形ではありません（最後が .apps.googleusercontent.com のものです）。'
});

/** 次に押すもの @typedef {'login'|'cancel'|'setup'|'prepare'|'retry'|'choose'} Action */
/** @type {Record<Action, string>} */
export const ACTION_TEXT = { login: 'ログイン', cancel: '待つのをやめる', setup: '設定する', prepare: 'もう一度準備する', retry: 'もう一度送る', choose: '選ぶ' };

/** 状態 → 上に出す短い言葉・次に押すもの 1 つ・詳しい文。 @param {import('./cloud-control.js').CloudView} v @param {number} nowMs @returns {{text: string, action: Action|null, bad: boolean, detail: string}} */
export function cloudText(v, nowMs) {
  const safe = v.localSaved ? '（端末には保存済み）' : '';
  /** @param {string} text @param {Action|null} [action] @param {string} [detail] @param {boolean} [bad] */
  const r = (text, action = null, detail = '', bad = false) => ({ text, action, detail, bad });
  switch (v.kind) {
    case 'off': return r('');
    case 'nas': return r('保存先: NAS 準備中（ドライブには送りません）', v.canLogin ? 'login' : null, 'この編集の保存先は NAS です。NAS はまだ準備中なので、この端末にだけ保存しています。大事な編集は、ファイルにも書き出してください。');
    case 'paused': return r('このプロジェクトは、ドライブと同期していません', v.canLogin ? 'login' : null, '「ドライブに自動で同期」がオフです。この端末にだけ保存します。');
    case 'no-id': return r('ドライブ: 設定が要ります', 'setup', '下の「クライアント ID」を貼ると、使い始められます。');
    case 'logging-in': return r('ドライブ: ログインを待っています', 'cancel', '開いた窓でログインしてください。窓が戻らないときは「待つのをやめる」を押してください。編集は続けられます。');
    case 'offline': return r('ドライブ: ネットにつながっていません', null, v.conflict ? 'つながったら、どちらを残すか選んでください。' + safe : !v.granted ? 'つながったら、ログインが要ります。' + safe : v.unsent ? 'つながったら送ります。' + safe : 'つながると、使えるようになります。');
    case 'preparing': return r('ドライブ: 準備しています…');
    case 'script-failed': return r('ドライブ: ログインの準備ができませんでした', 'prepare', 'ネットの様子を確かめてください。編集は続けられます。', true);
    case 'login': return v.loginResult !== null && LOGIN_TOP[v.loginResult] ? r('ドライブ: ' + LOGIN_TOP[v.loginResult], 'login', loginText(v.loginResult), true)
      : v.conflict ? r('ドライブ: ログインが要ります', 'login', 'ほかの保存とぶつかっています。選ぶには、先にログインしてください。', true)
      : r('ドライブ: ログインが要ります', 'login', v.unsent ? 'まだ送れていない編集があります。ログインすると送ります。' + safe : 'ページを開き直したときと、1 時間ほどたったときに要ります。');
    case 'held': return r('ドライブ: 書き出しが終わったら送ります');
    case 'ready': return r('ドライブ: ログインしています', null, '編集を始めると、自動で送ります。');
    case 'conflict': return r('ドライブ: ぶつかりました', 'choose', 'どちらを残すか選ぶまで、ドライブには送りません。編集と、端末への保存は続きます。', true);
    case 'local-saving': return r('ドライブ: 端末に保存してから送ります');
    case 'local-failed': return r('ドライブ: 送っていません', null, 'この端末に保存できた編集だけを送ります。先に、その左の、端末への保存の知らせを見てください。', true);
    case 'waiting': return r('ドライブ: まもなく送ります', null, v.localSaved ? '編集が止まってから、少し待って送ります。' : '');
    case 'sending': return r('ドライブ: 送っています…');
    case 'sent': return r('ドライブに保存しました' + (v.sentAt === null ? '' : ' ' + clock(v.sentAt, nowMs)), null, v.verified ? '' : '間に別の端末の保存が無かったかは、まだ確かめられていません。次に送るときに、もう一度確かめます。');
    case 'saved': return r('ドライブに保存済みです');
    case 'unknown': return r('ドライブ: 届いたか分かりません' + safe, 'retry', failureText(v.reason) + '「もう一度送る」を押すと、届いているかを確かめてから送ります。', true);
    default: return r('ドライブ: 送れていません' + safe, 'retry', failureText(v.reason), true);
  }
}

/** ぶつかりの理由 @type {Readonly<Record<string, string>>} */
export const CONFLICT_TEXT = Object.freeze({
  changed: '別の端末が、この編集をドライブに保存しています。',
  exists: 'この編集のファイルが、もうドライブにあります。この端末の内容と違うかもしれません。',
  duplicate: 'この編集のファイルが、ドライブに 2 つ以上あります。どのファイルかを選んでから、下のボタンを押してください。',
  missing: 'この編集のファイルが、ドライブから無くなっています（ごみ箱に移したなど）。別の Google アカウントで入っていないかも確かめてください（前と違うアカウントでは、前のファイルは見えません）。'
});
/** 選択と、それぞれ何が起きるか @type {Readonly<Record<string, {label: string, text: string}>>} */
export const CHOICE_TEXT = Object.freeze({
  'keep-mine': { label: 'この端末の内容を残す', text: 'ドライブの内容を別のファイルに残してから、この端末の内容で上書きします。' },
  'open-cloud': { label: 'ドライブの内容を開く', text: 'この端末の内容は「1 つ前の編集」に移ります。前にあった「1 つ前の編集」は消えます。' },
  'keep-both': { label: '両方残す', text: 'この端末の内容を新しいファイルにして、これからはそちらに送ります。ドライブの内容はそのままです。' }
});
export const MISSING_CHOICE = Object.freeze({ label: 'この端末の内容を送り直す', text: 'この端末の内容で、新しいファイルを作ります。' });
export const CONFIRM_OPEN = 'この端末の今の編集は「1 つ前の編集」に移り、前にあった「1 つ前の編集」は消えます。よければ、もう一度押してください。';
export const CONFIRM_UNSENT = 'まだドライブに送れていない編集があります（端末の中にはあります）。';
export const CONFIRM_MAYBE = '端末の中の編集は、まだドライブに送れていないかもしれません。';
export const LEFT_TEXT = '前に開いていた編集に、ドライブへ送れていない変更があります。「1 つ前の編集」などで開き直すと送ります（端末から消えると、送れません）。';
export const CHANGED_TEXT = '読んでいる間に、開いている編集が替わりました。開いていません。よければ、もう一度押してください。';

/** 別の端末の保存のお知らせ。 @param {{copies: number, missing: number, gone?: boolean}} n */
export const noticeText = n => (n.copies || n.missing ? '送ったときに、別の端末の保存と重なっていました。' : '') + (n.copies ? 'その内容 ' + n.copies + ' 件は、ドライブの別のファイルに残しました。「ドライブから開く」で見られます。' : '')
  + (n.missing ? n.missing + ' 件は、別のファイルに残せませんでした。Google ドライブの画面で、そのファイルの「版を管理」を見ると、残っていることがあります。' : '')
  + (n.gone ? '前に合わせた版がドライブから消えていたため（古い版は自動で消えます）、間に別の端末の保存が無かったかを確かめられませんでした。ほかの端末でも編集していたら、その端末の内容を確かめてください。次からは、また確かめます。' : '');

/** @param {number|null} b */
const size = b => (b === null ? 'サイズ不明' : b < 1e6 ? Math.max(1, Math.round(b / 1000)) + ' KB' : (b / 1e6).toFixed(1) + ' MB');
/** 一覧の 1 行（日時・大きさ・印）。 @param {any} e @param {{linkId: string|null, projectId: string|null}} v @param {number} nowMs */
export function entryText(e, v, nowMs) {
  const t = e.modifiedAt === null ? NaN : Date.parse(e.modifiedAt);
  const mark = v.linkId !== null && e.id === v.linkId ? '今の編集' : v.projectId !== null && e.projectId === v.projectId ? (e.copy ? '今の編集の、別に残したもの' : '今の編集と同じ編集の、別のファイル') : e.copy ? '別に残したもの' : '';
  return (Number.isNaN(t) ? '日時不明' : clock(t, nowMs, true)) + '・' + size(e.bytes) + (mark ? '・【' + mark + '】' : '') + (e.supported === false ? '・この版のアプリでは開けません' : '');
}
/** 新しい順（日時の分からないものは最後）。 @param {any[]} entries */
export const newestFirst = entries => entries.slice().sort((a, b) => (Date.parse(b.modifiedAt || '') || 0) - (Date.parse(a.modifiedAt || '') || 0));
