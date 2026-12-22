// 画面をつなぐ部分。DOM を触るのはこのファイルだけ。画面に出すのは textContent だけで、エラーの中身は画面にもコンソールにも出さない。
import { DEVICES, LIST_SIZE, SCRIPT_TIMEOUT_MS } from './constants.js';
import { checkClientId, CLIENT_ID_TEXT, createAuth } from './auth.js';
import { LOGIN_TEXT, PREPARE_TEXT, RESULT_TEXT, UNSURE_WRITE_TEXT } from './classify.js';
import { createDriveClient } from './drive-client.js';
import { dummyText, FILE_PROBLEM_TEXT, readEditFile } from './payload.js';
import { blockedHost, buildReport, createLog } from './record.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const say = (/** @type {string} */ id, /** @type {string} */ text) => { $(id).textContent = text; };
const CLIENT_KEY = 'drive-probe.client-id/1', DEVICE_KEY = 'drive-probe.device/1', LOG_KEY = 'drive-probe.log/1';

/** localStorage が使えなくても（プライベートブラウズなど）ページは動く。 */
const store = {
  getItem: (/** @type {string} */ k) => { try { return localStorage.getItem(k); } catch (_) { return null; } },
  setItem: (/** @type {string} */ k, /** @type {string} */ v) => { try { localStorage.setItem(k, v); } catch (_) { /* 覚えられないだけ */ } },
  removeItem: (/** @type {string} */ k) => { try { localStorage.removeItem(k); } catch (_) { /* 同上 */ } }
};
const displayMode = () => (matchMedia('(display-mode: standalone)').matches || /** @type {any} */ (navigator).standalone === true ? 'standalone' : 'browser');
const log = createLog({ storage: store, key: LOG_KEY, now: () => Date.now(), displayMode });

/** @param {string} src @returns {Promise<void>} */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    const end = (/** @type {() => void} */ f) => { clearTimeout(timer); f(); };
    const timer = setTimeout(() => { el.remove(); reject(Object.assign(new Error('timeout'), { code: 'timeout' })); }, SCRIPT_TIMEOUT_MS);
    el.onload = () => end(resolve);
    el.onerror = () => end(() => { el.remove(); reject(new Error('load')); });
    el.src = src; document.head.append(el);
  });
}
// 残り時間は、画面を消している間も進む時計（Date.now）で数える
const auth = createAuth({ loadScript, getOauth2: () => /** @type {any} */ (window).google?.accounts?.oauth2, now: () => Date.now(), onChange: () => refresh() });
const drive = createDriveClient({ fetchFn: (u, i) => fetch(u, i), now: () => performance.now(), authorization: () => auth.authorization(), newNonce: () => crypto.randomUUID() });

/** @type {{id: string, modifiedTime: string|null, size: number|null, device: string, fresh?: boolean}[]} */ let files = [];
/** @type {string|null} */ let selected = null;
/** @type {string|null} */ let editText = null;
/** @type {(() => void)|null} */ let onYes = null;
let running = false, preparing = false;

// ---- 画面 ----
function refresh() {
  const left = auth.remainingSec();
  $('prepareBtn').disabled = preparing || auth.ready;
  $('loginBtn').disabled = !auth.ready || auth.pending || running;
  $('cancelBtn').hidden = !auth.pending;
  $('logoutBtn').disabled = !auth.loggedIn || running;
  for (const b of document.querySelectorAll('.op')) /** @type {any} */ (b).disabled = running || !auth.loggedIn || onYes !== null;
  if (!selected) { $('loadBtn').disabled = true; $('overwriteBtn').disabled = true; }
  $('editFile').disabled = running || onYes !== null; $('dummyBtn').disabled = running || onYes !== null;
  say('grantStatus', !auth.loggedIn ? '許可: なし' : left === null ? '許可: あり（残り時間は不明）' : left === 0 ? '許可: 残り 0 分（時間が過ぎています。「E 許可の確認」で確かめられます）' : '許可: あり（残り 約 ' + Math.ceil(left / 60) + ' 分）');
}
const sizeText = (/** @type {number|null} */ n) => (n === null ? '大きさ不明' : (n / 1000).toFixed(1) + ' KB');
function showFiles() {
  $('fileList').replaceChildren(...files.map(f => {
    const row = document.createElement('label'), radio = document.createElement('input'), text = document.createElement('span');
    row.className = 'file'; radio.type = 'radio'; radio.name = 'file'; radio.checked = f.id === selected;
    radio.onchange = () => { selected = f.id; refresh(); };
    const t = f.modifiedTime === null ? null : new Date(f.modifiedTime);
    text.textContent = (f.fresh ? 'いま作ったもの' : t && !Number.isNaN(t.getTime()) ? t.toLocaleString('ja-JP') : '時刻不明') + '・' + sizeText(f.size) + '・作った端末: ' + /** @type {any} */ (DEVICES)[f.device];
    row.append(radio, text); return row;
  }));
}
/** もう一度押してもらう。 @param {string} text @param {string} yes @param {() => void} action */
function ask(text, yes, action) { onYes = action; say('confirmText', text); say('yesBtn', yes); $('confirmBox').hidden = false; refresh(); }
function closeAsk() { onYes = null; $('confirmBox').hidden = true; refresh(); }
$('yesBtn').onclick = () => { const f = onYes; closeAsk(); if (f) f(); };
$('noBtn').onclick = () => { closeAsk(); say('opStatus', 'やめました。何も送っていません。'); };

// ---- ログイン ----
/** 入力欄の ID を確かめて覚える。だめなら理由を出して null。 */
function clientId() {
  const c = checkClientId($('clientId').value);
  if (c.ok) { store.setItem(CLIENT_KEY, c.id); return c.id; }
  if (c.code === 'secret') { $('clientId').value = ''; store.removeItem(CLIENT_KEY); }
  say('loginStatus', CLIENT_ID_TEXT[c.code]); return null;
}
$('clientId').oninput = () => { if (checkClientId($('clientId').value).ok === false && /GOCSPX-/i.test($('clientId').value)) clientId(); };
$('forgetBtn').onclick = () => { $('clientId').value = ''; store.removeItem(CLIENT_KEY); say('loginStatus', 'クライアント ID を消しました。'); };
$('prepareBtn').onclick = async () => {
  if (!$('device').value) { say('loginStatus', '使っている端末を選んでください。'); return; }
  if (!clientId()) return;
  preparing = true; refresh(); say('loginStatus', '準備しています…');
  const t0 = performance.now(), { result } = await auth.load();
  preparing = false; log.add({ type: 'prepare', result, ms: performance.now() - t0 }); refresh();
  say('loginStatus', /** @type {any} */ (PREPARE_TEXT)[result]);
};
// 押したその場で窓を開く。auth.login() の前に await を入れない
$('loginBtn').onclick = () => {
  const id = clientId(); if (!id) return;
  const entry = log.add({ type: 'login', attempt: log.loginAttempts + 1, result: 'waiting' });
  const waiting = auth.login(id);
  say('loginStatus', LOGIN_TEXT.waiting);
  waiting.then(r => { log.update(entry, r); say('loginStatus', /** @type {any} */ (LOGIN_TEXT)[r.result]); refresh(); });
};
$('cancelBtn').onclick = () => auth.cancel();
$('logoutBtn').onclick = () => { auth.logout(); log.add({ type: 'logout' }); say('loginStatus', 'ログアウトしました（この画面から許可を捨てました）。'); };

// ---- 操作 ----
/** @param {string} op @param {() => Promise<any>} f @param {(r: any) => string|null} [describe] @param {any} [extra] */
async function run(op, f, describe = () => null, extra = {}) {
  if (running) return null;
  running = true; refresh(); say('opStatus', '通信しています…');
  const before = { tokenRemainingSec: auth.remainingSec(), loginAttempt: log.loginAttempts };
  const r = await f();
  if (r.result === 'expired' || r.verifyResult === 'expired') auth.logout(); // 切れた許可は捨てる
  log.add({ type: 'op', op, ...before, ...extra, ...r });
  running = false;
  let text = (r.result === 'ok' ? null : /** @type {any} */ (RESULT_TEXT)[r.result]) || describe(r) || RESULT_TEXT.ok;
  if (r.unsure) text += UNSURE_WRITE_TEXT;
  if (op === 'load' && r.result === 'mismatch') text = '中身が、書いたときの検査用の値と合いません（変わっているか、この実験の形ではありません）。';
  say('opStatus', text + '（' + (r.ms / 1000).toFixed(1) + ' 秒）'); refresh();
  return r;
}
const payload = () => (editText === null ? { text: dummyText(Date.now() % 100000), kind: /** @type {const} */ ('dummy') } : { text: editText, kind: /** @type {const} */ ('edit') });
/** 編集データを送るときだけ、送る前に確かめる。 @param {() => void} action */
const withConsent = action => (editText === null ? action() : ask('この編集データを Google ドライブに送ります。動画は送りません。', 'もう一度押して送る', action));
const p2 = (/** @type {number} */ n) => String(n).padStart(2, '0');
const fileName = (/** @type {Date} */ d) => '実験-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()) + '.json';

$('createBtn').onclick = () => withConsent(async () => {
  const p = payload(), device = $('device').value || 'other';
  const r = await run('create', () => drive.create({ ...p, device, name: fileName(new Date()) }), () => '新しく保存しました。', { payload: p.kind });
  if (r?.result === 'ok') { files = [{ id: r.id, modifiedTime: null, size: r.sentBytes, device, fresh: true }, ...files]; selected = r.id; showFiles(); refresh(); }
});
$('listBtn').onclick = async () => {
  const r = await run('list', async () => { const x = await drive.list(); return { ...x, count: x.files?.length }; }, x => (x.count === 0 ? '実験のファイルはありません。' : x.count + ' 件あります。') + (x.more ? '（新しい ' + LIST_SIZE + ' 件だけを見ています）' : ''));
  if (r?.result !== 'ok') return;
  files = r.files; if (!files.some(f => f.id === selected)) selected = files[0]?.id ?? null;
  showFiles(); refresh();
};
$('loadBtn').onclick = () => {
  const id = selected; if (!id) return;
  run('load', () => drive.load(id), r => (r.matchSent === true ? '読み込みました。送ったときと中身が同じです。'
    : r.matchSent === false ? '読み込みました。中身はこわれていませんが、このページが最後に送ったものとは違います（別の端末が上書きした）。'
      : '読み込みました。書いた端末が付けた検査用の値と、中身が合いました。'));
};
$('overwriteBtn').onclick = () => withConsent(async () => {
  const id = selected, p = payload(); if (!id) return;
  await run('overwrite', () => drive.overwrite(id, p), () => '上書きしました。読み直して、自分の書いた中身になっていることを確かめました。', { payload: p.kind });
});
$('checkBtn').onclick = () => run('check', () => drive.check(selected), () => '今の許可で、ドライブにつながりました。');
$('cleanupBtn').onclick = async () => {
  const r = await run('cleanup', async () => { const x = await drive.findCleanup(); return { ...x, count: 0 }; }, x => (x.files.length === 0 ? '片付けるファイルはありません。' : x.files.length + ' 件見つかりました。'));
  if (r?.result !== 'ok' || r.files.length === 0) return;
  const ids = r.files.map((/** @type {any} */ f) => f.id);
  ask('この実験で作ったファイル ' + ids.length + ' 件（別の端末で作ったものも含む）を、ドライブのごみ箱へ移します。', 'ごみ箱へ移す', async () => {
    const t = await run('cleanup', () => drive.trash(ids), x => x.count + ' 件をごみ箱へ移しました。フォルダーは残しています。' + (r.more ? 'まだ残りがあります。もう一度「F 片付け」を押してください。' : ''));
    if (t?.count > 0) { const gone = new Set(ids.slice(0, t.count)); files = files.filter(f => !gone.has(f.id)); if (selected && gone.has(selected)) selected = null; showFiles(); refresh(); }
  });
};

// ---- 送る中身 ----
function useDummy() { editText = null; $('editFile').value = ''; $('dummyBtn').hidden = true; say('payloadStatus', 'ページが作るダミー（約 20 KB）'); }
$('dummyBtn').onclick = useDummy;
$('editFile').onchange = async () => {
  const f = $('editFile').files[0]; if (!f) return;
  const r = await readEditFile(f);
  useDummy();
  if (r.ok) { editText = r.text; $('dummyBtn').hidden = false; say('payloadStatus', '選んだ編集データ（A・D を押すと、送る前にもう一度聞きます）'); } else say('payloadStatus', FILE_PROBLEM_TEXT[r.code] + ' いまはダミーを送る設定です。');
};

// ---- 記録 ----
const reportText = () => JSON.stringify(buildReport({ device: $('device').value, displayMode: displayMode(), events: log.events }), null, 2);
$('saveBtn').onclick = () => {
  const text = reportText(); say('recordText', text);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = document.createElement('a');
  a.href = url; a.download = 'vs02e-drive-probe-' + ($('device').value || 'unknown') + '-' + displayMode() + '.json';
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  say('recordStatus', '保存の操作をしました。保存されないときは「JSON をコピー」を使ってください。');
};
$('copyBtn').onclick = async () => {
  const text = reportText(); say('recordText', text);
  try { await navigator.clipboard.writeText(text); say('recordStatus', 'コピーしました。'); } catch (_) { say('recordStatus', 'コピーできませんでした。下の文字を選んでコピーしてください。'); }
};
$('clearBtn').onclick = () => { log.clear(); say('recordText', ''); say('recordStatus', '記録を消しました。'); };

// CSP で止まった宛先（決めたホスト名だけ）。本物の Google で足りない宛先が分かるように残す
document.addEventListener('securitypolicyviolation', e => log.add({ type: 'csp', directive: e.effectiveDirective, blocked: blockedHost(e.blockedURI) }));

// ---- はじめ ----
for (const [v, name] of Object.entries(DEVICES)) { const o = document.createElement('option'); o.value = v; o.textContent = name; $('device').append(o); }
$('device').value = store.getItem(DEVICE_KEY) || '';
if ($('device').selectedIndex < 0) $('device').value = '';
$('device').onchange = () => store.setItem(DEVICE_KEY, $('device').value);
$('clientId').value = store.getItem(CLIENT_KEY) || '';
say('displayMode', displayMode() === 'standalone' ? 'ホーム画面のアプリ' : 'ブラウザー（Safari・Chrome など）');
log.add({ type: 'open' });
setInterval(refresh, 10000);
refresh();
say('moduleStatus', '部品の読み込みが終わりました。');
