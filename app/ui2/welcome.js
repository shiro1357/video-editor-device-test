// 開いた最初の画面（ログインの案内）と、ホームの「ドライブとそろえる」。ログインしなくても使える。表示は textContent だけ。
// ログインの許可はどこにも保存しないので、アプリを開き直すたびに 1 回押してもらう（D-065）。
import { appProfiles } from '../account/app-profiles.js';
import { loginText } from '../editor/cloud-text.js';
import { AUTO_KEY } from './library-sync-panel.js';

const SKIP_KEY = 'ui2.welcome.skipped/1';
/** ホームを開いたとき、前にそろえてからこれより経っていれば、もう一度そろえる（実験的な初期値）。 */
const AGAIN_MS = 60000;
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const make = (/** @type {string} */ tag, /** @type {string} */ cls, /** @type {string} */ text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return /** @type {any} */ (e); };
const button = (/** @type {string} */ id, /** @type {string} */ cls, /** @type {string} */ label) => { const b = make('button', cls, label); b.id = id; b.type = 'button'; return b; };
const cloud = /** @type {any} */ (window).__editorCloud;
const store = { get: (/** @type {string} */ k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (/** @type {string} */ k, /** @type {string} */ v) => { try { localStorage.setItem(k, v); } catch (_) { /* 覚えられないだけ */ } } };
const linked = () => !!appProfiles?.current().identities.length;

// ---- 最初の画面 ----
const gate = make('div', 'welcome');
gate.id = 'welcome'; gate.hidden = true; gate.setAttribute('role', 'dialog'); gate.setAttribute('aria-modal', 'true'); gate.setAttribute('aria-labelledby', 'welcomeTitle');
const card = make('div', 'welcome-card'), title = make('h2', '', 'Google でログイン'), note = make('p', 'welcome-note'), message = make('p', 'welcome-message');
title.id = 'welcomeTitle'; message.setAttribute('role', 'status');
const loginBtn = button('welcomeLogin', 'btn main', 'ログインする'), skipBtn = button('welcomeSkip', 'btn', 'ログインせずに使う');
card.append(title, note, loginBtn, skipBtn, message);
gate.append(card); document.body.append(gate);
/** この画面が「使い始める」を押した扱いにしたか（ログインせずに閉じたら、戻す） */ let enabledHere = false;

function show() {
  if (!cloud.view().enabled) { cloud.enable(); enabledHere = true; }
  const who = appProfiles?.current().identities.map(i => i.label).join('・');
  note.textContent = who ? who + ' のプロジェクトを、ドライブとそろえます。' : 'プロジェクトの一覧や自分の設定を Google アカウントに紐付けて、ほかの端末でも同じ状態にできます。動画そのものは自動では送りません。';
  message.textContent = '';
  gate.hidden = false;
  drawGate();
}
function drawGate() {
  if (gate.hidden) return;
  const v = cloud.view();
  if (v.granted) { gate.hidden = true; return; }
  loginBtn.disabled = !v.canLogin;
  if (v.kind === 'script-failed') message.textContent = 'ログインの準備ができませんでした。ネットを確かめて、開き直してください。';
}
loginBtn.addEventListener('click', () => {
  const result = cloud.login(); // 押したその場で窓を開く（この前に await を入れない）
  message.textContent = 'ログインの窓を待っています…';
  void result.then((/** @type {string} */ r) => {
    if (r !== 'ok') { message.textContent = loginText(r); return; }
    gate.hidden = true; enabledHere = false;
    if (store.get(AUTO_KEY) === null) store.set(AUTO_KEY, '1'); // 自分の設定・フォントも自動でそろえる（ドライブの欄で外せる）
  });
});
skipBtn.addEventListener('click', () => {
  gate.hidden = true;
  store.set(SKIP_KEY, '1');
  if (enabledHere) { cloud.disable(); enabledHere = false; }
});

// ---- ホームの 1 行と、そろえる ----
const line = make('div', 'home-sync'), text = make('span', ''), again = button('homeLogin', 'btn', 'ログイン');
text.setAttribute('role', 'status');
line.append(text, again);
document.querySelector('.home-head')?.append(line);
again.addEventListener('click', () => show());

let running = false, lastAt = 0, result = '', wasGranted = false;
async function sync() {
  if (running || !cloud.view().granted || !window.__editorPage) return;
  running = true; result = 'ドライブとそろえています…'; drawLine();
  try {
    const r = await cloud.syncHome();
    if (r.status === 'busy') { result = ''; lastAt = 0; return; }
    lastAt = Date.now();
    result = r.status !== 'ok' ? 'ドライブとそろえられませんでした。' : 'ドライブとそろいました（受け取り ' + r.received + '・送り ' + r.sent + '）。'
      + (r.both ? ' 両方で変わった編集が ' + r.both + ' 本あります。開くと選べます。' : '') + (r.failed ? ' そろえられなかった編集が ' + r.failed + ' 本あります。' : '');
  } catch (_) { lastAt = Date.now(); result = 'ドライブとそろえられませんでした。'; } finally { running = false; drawLine(); }
}
function drawLine() {
  const v = cloud.view();
  again.hidden = v.granted;
  const next = v.granted ? result : linked() ? 'ログインすると、ほかの端末と同じ状態にそろえます。' : 'ログインすると、ほかの端末と共有できます。';
  if (text.textContent !== next) text.textContent = next;
}
setInterval(() => {
  const granted = cloud.view().granted, home = $('below').dataset.view === 'list';
  if (granted && (!wasGranted || (home && lastAt && Date.now() - lastAt > AGAIN_MS))) void sync();
  else if (granted && home && !lastAt) void sync();
  wasGranted = granted;
  drawGate(); drawLine();
}, 500);

// 自動の試験（navigator.webdriver）では出さない。出して試すときは sessionStorage の ui2.welcome.test に印を付ける
const testing = navigator.webdriver && !sessionStorage.getItem('ui2.welcome.test');
if (!testing && navigator.onLine && cloud.hasClientId() && !cloud.view().granted && (linked() || !store.get(SKIP_KEY))) show();
