// 新しい編集画面の枠（VS-54）の動き。編集の処理は持たない: editor/page.js（変えずに読み込む）が作った画面のボタンを押す・欄を開け閉めする・状態を写すだけ。
// 表示は textContent だけ。
// 先頭カット・末尾カットは、帯のつまみを指で動かしたのと同じ知らせを送る（今の長さ調整の道を通るので、「元に戻す」1 回で戻り、「自動で詰める」も効く）。
import { frameToUs } from '../edit-core/index.js';
import { clipAt, frameAtOrAfter } from '../editor/frames.js';
import { driveState } from './drive-state.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const page = () => /** @type {any} */ (window).__editorPage;
const edit = () => page().get();
const work = $('work'), drawer = $('below'), frameEl = $('timelineFrame');
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
const setOff = (/** @type {any} */ e, /** @type {boolean} */ off) => { if (e.disabled !== off) e.disabled = off; };
/** 帯のつまみ・タップに送る、この画面だけのポインターの番号（本物の指と重ならない値） */
const CUT_POINTER_ID = 424242;
/** タイムラインの「拡大率」のボタン 1 回分（実験的な初期値）。 */
const ZOOM_STEP = 1.5;

// ---- 今の部品が作った物を、この画面の場所へ移す ----
$('ui2VoiceSlot').append($('voiceAddBtn'));
const visualsToggle = $('stripVisualsBox')?.closest('label');
if (visualsToggle) $('ui2SettingsSlot').append(visualsToggle);

// ---- 左の欄（幅は ui2.css の --side-l） ----
const NAMES = { media: 'メディア', audio: 'オーディオ', text: 'テキスト', graphic: 'グラフィック', voice: 'VOICEVOX', settings: 'プロジェクト設定', list: '編集の一覧', drive: 'Google ドライブ', export: 'エクスポート' };
Object.assign(NAMES, { effect: 'エフェクト', transition: 'トランジション' }); // VS-68
/** @param {string} view '' なら閉じる */
function openDrawer(view) {
  if (drawer.dataset.view !== view) drawer.scrollTop = 0;
  drawer.dataset.view = view;
  if (view !== 'drive') { setWide(false); delete drawer.dataset.fromHome; }
  $('ui2DrawerWide').hidden = view !== 'drive' || !!drawer.dataset.fromHome;
  // 左の欄は縦いっぱいに開くので、開くときは右の欄を閉じる（VS-87）
  if (view && work.classList.contains('props-open')) { pinned = false; drawProps(); }
  setText($('ui2DrawerName'), /** @type {any} */ (NAMES)[view] || '');
  for (const b of /** @type {any} */ (document.querySelectorAll('[data-open]'))) b.setAttribute('aria-pressed', String(b.dataset.open === view));
}
/** Google ドライブの欄だけ、画面いっぱいに広げて見られる。 @param {boolean} on */
function setWide(on) {
  drawer.classList.toggle('ui2-wide', on);
  const b = $('ui2DrawerWide');
  b.setAttribute('aria-pressed', String(on));
  setText(b, on ? '元の大きさ' : '大きく表示');
}
$('ui2DrawerWide').addEventListener('click', () => setWide(!drawer.classList.contains('ui2-wide')));
for (const b of /** @type {any} */ (document.querySelectorAll('[data-open]'))) b.addEventListener('click', () => openDrawer(drawer.dataset.view === b.dataset.open ? '' : b.dataset.open));
// ホームから開いたドライブの画面は、閉じるとホームへ戻る
$('ui2DrawerClose').addEventListener('click', () => openDrawer(drawer.dataset.fromHome ? 'list' : ''));
/** ホームの「ドライブの管理」（home.js）: 編集の画面へは移らず、ドライブの画面を画面いっぱいに開く。 */
drawer.addEventListener('drive-from-home', () => { drawer.dataset.fromHome = '1'; openDrawer('drive'); setWide(true); });
/** 今の部品が「下の欄へ」と送る所は、欄を開いてから見せる。 @param {string} buttonId @param {string} view @param {string} targetId */
const goto = (buttonId, view, targetId) => $(buttonId).addEventListener('click', () => { openDrawer(view); $(targetId).scrollIntoView({ block: 'nearest' }); });
goto('startDriveBtn', 'drive', 'cloudSection');
goto('libraryNewBtn', 'media', 'storeList');
$('startMissingBtn').addEventListener('click', () => openAlerts());
// ファイルを選んで取り込む間・選び直しのあとに、進み具合と理由が見えるように
$('startFileBtn').addEventListener('click', () => { if (!$('fileConfirm').hidden) openDrawer('list'); });

// ---- 確かめてほしいこと（ぶつかり・足りない素材・お知らせ） ----
const ALERTS = ['conflictBox', 'cloudConflictBox', 'cloudNoticeBox', 'missingBox'];
let alertsClosed = false;
const shownAlerts = () => ALERTS.filter(id => !$(id).hidden);
// 値が同じでも hidden を書くと知らせが出て、下の見張りが回り続けるので、変わるときだけ書く
const drawAlerts = () => { const some = shownAlerts().length > 0, off = alertsClosed || !some, button = !(some && alertsClosed);
  if ($('ui2Alerts').hidden !== off) $('ui2Alerts').hidden = off;
  if ($('ui2AlertsOpen').hidden !== button) $('ui2AlertsOpen').hidden = button; // 閉じても、開き直せる
};
function openAlerts() { if (!drawer.dataset.fromHome) setWide(false); alertsClosed = false; drawAlerts(); }
let alertsBefore = /** @type {string[]} */ ([]);
new MutationObserver(() => {
  const now = shownAlerts();
  if (now.some(id => !alertsBefore.includes(id))) { alertsClosed = false; if (!drawer.dataset.fromHome) setWide(false); } // 新しく出たものは、閉じていても見せる
  alertsBefore = now;
  drawAlerts();
}).observe($('ui2Alerts'), { subtree: true, attributes: true, attributeFilter: ['hidden'] });
$('ui2AlertsOpen').addEventListener('click', openAlerts);
$('ui2AlertsClose').addEventListener('click', () => { alertsClosed = true; drawAlerts(); });

// ---- ドライブの保存状態 ----
function drawDrive() {
  const s = driveState({ cloudShown: !$('cloudStatus').hidden, cloudText: $('cloudStatus').textContent, saveText: $('saveStatus').textContent, saveBad: $('saveStatus').classList.contains('bad'),
    unsent: Number($('driveMedia').dataset.unsent) || 0, sending: $('driveMedia').dataset.sending === '1' });
  setText($('ui2Drive'), s.label);
  $('ui2Drive').dataset.state = s.state;
}
for (const id of ['cloudStatus', 'saveStatus']) new MutationObserver(drawDrive).observe($(id), { attributes: true, childList: true, characterData: true, subtree: true });
new MutationObserver(drawDrive).observe($('driveMedia'), { attributes: true, attributeFilter: ['data-unsent', 'data-sending'] });
drawDrive();
$('ui2Drive').addEventListener('click', () => {
  const state = $('ui2Drive').dataset.state;
  if (state === 'conflict') { openAlerts(); $(!$('cloudConflictBox').hidden ? 'cloudConflictBox' : 'conflictBox').scrollIntoView({ block: 'start' }); return; }
  openDrawer('drive');
  // 押したその場で、今の部品の「ログイン」「もう一度送る」を押す（ログインの窓は、押した操作の中でしか開けない）
  if ((state === 'login' || state === 'failed') && !$('cloudTopBtn').hidden) $('cloudTopBtn').click();
});

// ---- エクスポート: 今の「動画を書き出す」の欄を開く ----
$('ui2Export').addEventListener('click', () => {
  if ($('ex2Section')) return; // 新しい書き出し画面（全画面。VS-70、ui2/export-screen.js）が受け持つ
  openDrawer('export');
  if ($('exportPlan').hidden && !$('videoExportBtn').disabled) $('videoExportBtn').click();
  drawer.scrollTop = 0;
});

// ---- 右の欄 ----
/** 出たら右の欄を開く欄（文字・写真・声・BGM を選んだとき）。場面の欄は、「編集」を押すまで開かない */
const PANELS = ['textPanel', 'photoPanel', 'voicePanel', 'bgmBox'];
/** 右の欄に出す物: 'edit'（編集の一覧）か 'info'（クリップ情報）か 'curve'（カーブ。curve-panel.js） */
let side = 'edit';
/** ボタンで開いた・閉じた。null は、欄が出たら開く */
let pinned = /** @type {boolean|null} */ (null);
let panelsBefore = /** @type {string[]} */ ([]);
function drawProps() {
  const shown = PANELS.filter(id => !$(id).hidden && (id !== 'bgmBox' || !$('soundPanel').hidden));
  const fresh = shown.filter(id => !panelsBefore.includes(id)), view = drawer.dataset.view;
  // VOICEVOX の欄でセリフを足すと、足した声が選ばれて声の欄が出る。続けて打てるように、このときだけ左の欄を残し、右の欄は「編集」を押すまで開かない
  const typing = view === 'voice' && fresh.every(id => id === 'voicePanel') && !$('voiceEditBox').hidden;
  // クリップ情報を見ている間は、別の物を選んでも、そのまま情報を出しておく
  if (fresh.length && !(side === 'info' && pinned)) { pinned = typing ? false : null; side = 'edit'; }
  panelsBefore = shown;
  const open = !!edit() && (pinned === null ? shown.length > 0 : pinned);
  const opened = open && !work.classList.contains('props-open');
  work.classList.toggle('props-open', open);
  if ($('ui2Props').dataset.side !== side) $('ui2Props').dataset.side = side;
  // 右の欄が開いたら、左の欄を閉じる（左を開くと右が閉じるのと対）。画面いっぱいの一覧はそのまま
  if (opened && view && view !== 'list') openDrawer('');
  $('ui2EditBtn').setAttribute('aria-pressed', String(open && side === 'edit'));
  $('ui2CurveBtn')?.setAttribute('aria-pressed', String(open && side === 'curve'));
  $('vs77InfoBtn')?.setAttribute('aria-pressed', String(open && side === 'info'));
}
/** 右の欄に出す物を替える。同じ物をもう一度なら閉じる（keep なら開いたまま）。'' は閉じる。 @param {string} next @param {boolean} [keep] */
export function showSide(next, keep = false) {
  pinned = !!next && (keep || side !== next || !work.classList.contains('props-open'));
  if (next) side = next;
  drawProps();
}
new MutationObserver(drawProps).observe($('ui2Props'), { subtree: true, attributes: true, attributeFilter: ['hidden'] });
$('ui2EditBtn').addEventListener('click', () => showSide('edit'));

// ---- コマ送りと拡大率 ----
/** タイムラインの「◀ 1」「1 ▶」を押す（絵も時間も、指で押したときと同じ道で変わる）。 @param {'bk'|'fw'} id */
function step(id) {
  const e = edit();
  if (!e || !e.session.clips.length || e.bridge.isTouching()) return;
  e.bridge.flush();
  frameEl.contentDocument.getElementById(id).click();
}
$('ui2Back').addEventListener('click', () => step('bk'));
$('ui2Forward').addEventListener('click', () => step('fw'));
/** @param {number} k */
const zoom = k => { const e = edit(); if (!e) return; e.bridge.halt(); e.bridge.setView(e.bridge.view().pxPerFrame * k); };
$('ui2ZoomIn').addEventListener('click', () => zoom(ZOOM_STEP));
$('ui2ZoomOut').addEventListener('click', () => zoom(1 / ZOOM_STEP));

// ---- 先頭カット・末尾カット ----
/** 再生位置の下の場面と、切るコマ。場面の始まりより後ろにいるときだけ。 */
function cutTarget() {
  const e = edit();
  if (!e) return null;
  const s = e.session, frame = s.clampFrame(e.bridge.getFrame()), c = clipAt(s.clips, frameToUs(frame, s.frameRate));
  if (!c) return null;
  const start = frameAtOrAfter(c.timelineStartUs, s.frameRate), end = frameAtOrAfter(c.timelineEndUs, s.frameRate);
  return frame > start && frame < end ? { id: c.id, frame, start, end } : null;
}
/** @param {EventTarget} target @param {string} type @param {number} x @param {number} y */
const pointer = (target, type, x, y) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: CUT_POINTER_ID, pointerType: 'touch', clientX: x, clientY: y }));
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
/** タイムラインが止まるまで待つ（長くは待たない）。 */
async function still() { for (let i = 0; i < 60 && edit() && edit().bridge.isInteracting(); i++) await nextFrame(); }
let cutting = false;
/** @param {'start'|'end'} edge */
async function cut(edge) {
  if (cutting) return;
  cutting = true;
  try {
    let e = edit();
    if (!e) return;
    e.bridge.halt();
    await still();
    const t = cutTarget();
    if (!t || edit() !== e) return;
    if (e.session.selectedId !== t.id) { // 再生位置の場面（帯の真ん中）をタップして選ぶ
      const r = $('strip').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      pointer($('strip'), 'pointerdown', x, y);
      pointer($('strip'), 'pointerup', x, y);
      await nextFrame();
      await still();
    }
    if (edit() !== e || e.session.selectedId !== t.id) return; // 断られた（理由は今の部品が出す）
    const handle = $('strip').querySelector('.strip-handle-' + edge), dx = (t.frame - (edge === 'start' ? t.start : t.end)) * e.bridge.view().pxPerFrame;
    pointer(handle, 'pointerdown', 0, 0);
    pointer(handle, 'pointermove', dx, 0);
    pointer(handle, 'pointerup', dx, 0);
  } finally { cutting = false; }
}
$('ui2CutHead').addEventListener('click', () => { void cut('start'); });
$('ui2CutTail').addEventListener('click', () => { void cut('end'); });

// ---- タイムラインの枠（中身は変えない）: 使わない行を隠し、色を合わせる ----
function dressTimeline() {
  const d = frameEl.contentDocument, root = d && d.documentElement;
  if (!root || !d.getElementById('t') || root.dataset.ui2) return;
  root.dataset.ui2 = '1';
  root.dataset.theme = 'dark';
  const look = getComputedStyle(document.documentElement);
  for (const [to, from] of [['--bg', '--p1'], ['--card', '--p1'], ['--fg', '--fg'], ['--sub', '--fg2'], ['--line', '--edge'], ['--ac', '--ac']]) root.style.setProperty(to, look.getPropertyValue(from));
  for (const e of d.querySelectorAll('#info, .row, small')) e.style.display = 'none';
  Object.assign(d.body.style, { maxWidth: 'none', padding: '0', touchAction: 'manipulation' });
  root.style.overscrollBehavior = 'none';
  // 枠の中にも、時計の所をよける余白が付くことがある（iPad のホーム画面から開いたとき）。43px の枠で再生の線と目盛りが切れるので、なくす
  root.style.padding = '0';
  const card = d.querySelector('.card');
  Object.assign(card.style, { padding: '0', margin: '0', borderRadius: '0' });
  // タイムラインは、大きさが変わったときに色を読み直す
  const t = d.getElementById('t');
  // 枠を半分の高さにするので、点・時刻・区切り線だけを上に詰めて描く（本体のファイルは変えない。横の位置と操作は同じ）
  const g = t.getContext('2d'), px = () => frameEl.contentWindow.devicePixelRatio || 1;
  const arc = g.arc.bind(g), fillText = g.fillText.bind(g), fillRect = g.fillRect.bind(g);
  g.arc = (x, _y, ...rest) => arc(x, 5 * px(), ...rest);
  g.fillText = (text, x) => fillText(text, x, 9 * px());
  g.fillRect = (x, _y, w, h) => fillRect(x, Math.round(21 * px() - h / 2), w, h);
  t.style.height = '42px';
  frameEl.contentWindow.requestAnimationFrame(() => frameEl.contentWindow.requestAnimationFrame(() => { t.style.height = '43px'; }));
}
frameEl.addEventListener('load', dressTimeline);
if (frameEl.contentDocument && frameEl.contentDocument.readyState === 'complete') dressTimeline();

// ---- 毎フレーム: 時刻・名前・押せるかどうか ----
/** @param {number} frame @param {{num: number, den: number}} rate */
export function timeCode(frame, rate) {
  const fps = Math.max(1, Math.round(rate.num / rate.den)), sec = Math.floor(frame / fps), two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return two(Math.floor(sec / 60)) + ':' + two(sec % 60) + ':' + two(frame % fps);
}
/** 画面の大きさから、比率の字（きれいな比でなければ、画素の数）。 @param {number} w @param {number} h */
function ratioText(w, h) {
  let a = w, b = h;
  while (b) [a, b] = [b, a % b];
  return w / a <= 30 && h / a <= 30 ? w / a + ':' + h / a : w + '×' + h;
}
/** 行を隠したあとの中身の高さ（canvas の 43px）。今の部品の高さ合わせは 100px 以下にしないので、ここで合わせる。 */
const TIMELINE_HEIGHT = '43px';
function tick() {
  requestAnimationFrame(tick);
  dressTimeline();
  if (frameEl.style.height !== TIMELINE_HEIGHT && frameEl.contentDocument?.documentElement.dataset.ui2) frameEl.style.height = TIMELINE_HEIGHT;
  const e = edit(), s = e && e.session, has = !!s && s.clips.length > 0;
  setText($('ui2Name'), s ? (s.project.name || '編集') : '編集はまだありません');
  setText($('ui2Time'), s && has ? timeCode(s.clampFrame(e.bridge.getFrame()), s.frameRate) + ' / ' + timeCode(s.frameCount, s.frameRate) : '00:00:00 / 00:00:00');
  for (const id of ['ui2Back', 'ui2Forward', 'ui2ZoomIn', 'ui2ZoomOut']) setOff($(id), !has);
  const playing = String(!!e && page().isPlaying());
  if ($('playBtn').dataset.playing !== playing) $('playBtn').dataset.playing = playing;
  setText($('ui2Spec'), s ? ratioText(s.size.width, s.size.height) + '　' + Math.round(s.frameRate.num / s.frameRate.den) + 'fps' : '');
  setOff($('ui2Export'), !s);
  const cannot = !has || !cutTarget();
  setOff($('ui2CutHead'), cannot);
  setOff($('ui2CutTail'), cannot);
  if (!s) drawProps();
}
// 開いたら、一覧から始まる（見本）。アドレスの終わりに #edit があれば、編集の画面から始まる
openDrawer(location.hash === '#edit' ? '' : 'list');
tick();
