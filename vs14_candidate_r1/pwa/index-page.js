// 入口ページ（app/index.html）の画面の処理。部品は app/ の中だけから読み込む。
import { OFFLINE_SHELL_VERSION } from './version.js';
import { createShellController } from './shell-controller.js';
import { describeShellState } from './shell-state.js';
import { connectivityText } from './connectivity.js';
import { sharedConnectivity, registerOnlineFeature, listOnlineFeatures, describeUnavailable } from './online-features.js';
import { requestPersist, readPersisted, readEstimate, persistText } from './persist.js';
import { buildShellReport } from './report.js';

const $ = id => /** @type {HTMLElement} */ (document.getElementById(id));
const conn = sharedConnectivity();

// ネットが要る機能を登録する（ここでは名前だけ。cloud-save の中身は編集画面の「Google ドライブ」にある）。
registerOnlineFeature({ id: 'voicevox', label: '音声合成（Voicevox 連携）' });
registerOnlineFeature({ id: 'cloud-save', label: 'クラウドへの編集データの保存' });

const persistState = { requests: [], persisted: null, estimate: null };
const shell = createShellController({ isOnline: () => conn.get() !== 'offline' });

function renderFeatures() {
  const ul = $('featureList');
  ul.textContent = '';
  for (const f of listOnlineFeatures()) {
    const li = document.createElement('li');
    li.dataset.feature = f.id;
    li.dataset.available = String(f.available);
    li.textContent = f.label + ': ' + (f.available ? 'いま使える（オンラインと思われる）' : '使えない（' + describeUnavailable(f.id) + '）');
    ul.appendChild(li);
  }
}
function renderConn() { $('connText').textContent = connectivityText(conn.get()); renderFeatures(); }
function renderShell(s) {
  $('shellText').textContent = describeShellState(s);
  $('shellText').dataset.kind = s.kind;
  $('updateBox').hidden = s.kind !== 'update';
  const ctl = 'serviceWorker' in navigator && navigator.serviceWorker.controller;
  $('controlText').textContent = ctl ? 'Service Worker に制御されている（保存した版を使っている）' : '制御されていない（初回、または未準備。開き直すと制御されます）';
}
async function refreshStorage() {
  persistState.persisted = await readPersisted(navigator.storage);
  persistState.estimate = await readEstimate(navigator.storage);
  $('persistedText').textContent = persistState.persisted === null ? '取れない（このブラウザーでは使えない）' : persistState.persisted ? 'true（保存が許可されている）' : 'false（許可されていない）';
  const e = persistState.estimate;
  $('estimateText').textContent = e && e.usage !== null && e.quota !== null ? `使用 ${(e.usage / 1048576).toFixed(1)} MB / 上限 ${(e.quota / 1048576).toFixed(0)} MB` : '取れない（このブラウザーでは estimate() が使えない）';
}
function makeReport() {
  const dev = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name=device]:checked'));
  const st = shell.state;
  const mm = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
  return buildShellReport({
    device: dev ? dev.value : null,
    browser: { userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language, standalone: mm || navigator.standalone === true, secureContext: window.isSecureContext, serviceWorkerApi: 'serviceWorker' in navigator, cachesApi: typeof caches !== 'undefined' },
    connectivity: conn.get() === 'offline' ? 'offline' : 'online-probable',
    shell: st, controlled: !!('serviceWorker' in navigator && navigator.serviceWorker.controller),
    persist: persistState, features: listOnlineFeatures()
  });
}

conn.subscribe(renderConn);
conn.subscribe(s => { if (s === 'online') void shell.repair(); }); // 保存が足りないまま、ネットに戻ったとき
shell.subscribe(renderShell);
renderConn();

$('checkBtn').addEventListener('click', async () => {
  $('checkText').textContent = '確認中…';
  const r = await shell.checkUpdate();
  if (r === 'checked' && shell.state.kind === 'installing') $('checkText').textContent = '新しい版が見つかりました。用意しています…';
  const end = r === 'checked' ? await shell.prepared() : null; // 用意が終わる・失敗するまで待つ（上の「オフライン準備」と食い違わないように）
  $('checkText').textContent = end === 'failed' ? '新しい版が見つかりましたが、用意できませんでした。いまの版はそのままです。ネットの様子を確かめて、もう一度「新しい版を確認する」を押してください。'
    : r === 'checked' ? (shell.state.kind === 'update' ? '新しい版が見つかりました。' : shell.state.kind === 'incomplete' ? '確認しました（保存が足りません。上の「オフライン準備」を見てください）。' : '確認しました（新しい版は見つかっていません）。')
    : r === 'unavailable' ? 'オフライン準備が使えないため、確認できません。' : '確認できませんでした（ネットにつながっていないか、取得に失敗しました）。';
});
$('applyBtn').addEventListener('click', () => { shell.applyUpdate(); });
$('persistBtn').addEventListener('click', async () => {
  const r = await requestPersist(navigator.storage);
  persistState.requests.push({ supported: r.supported, granted: r.granted });
  $('persistResult').textContent = persistText(r);
  await refreshStorage();
});
$('saveBtn').addEventListener('click', () => {
  const json = JSON.stringify(makeReport(), null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'vs01f-offline-shell-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // 保存の確認画面に時間がかかっても保存できるよう 60 秒残す
  $('saveStatus').textContent = '保存しました（保存されない場合は「JSONをコピー」を使ってください）。';
});
$('copyBtn').addEventListener('click', async () => {
  const json = JSON.stringify(makeReport(), null, 2);
  const area = /** @type {HTMLTextAreaElement} */ ($('copyArea'));
  area.value = json; area.hidden = false;
  try { await navigator.clipboard.writeText(json); $('saveStatus').textContent = 'コピーしました。'; }
  catch (_) { area.select(); $('saveStatus').textContent = '自動でコピーできませんでした。下の欄を選んでコピーしてください。'; }
});

$('moduleStatus').textContent = '部品を読み込みました（' + OFFLINE_SHELL_VERSION + '）。';
await refreshStorage();
await shell.start();
// 開いたとき 1 回、新しい版を探す（オンラインと思われるときだけ。失敗しても黙って続ける）
if (conn.get() === 'online') void shell.checkUpdate();
