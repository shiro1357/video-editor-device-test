// 確認用ページ（app/project-check.html）の画面の処理（VS-01e-2b）。部品は app/ の中だけから読み込む。外部へ接続しない。
// 保存先: 動画は保存庫（OPFS）、編集データと画面の位置は IndexedDB の 1 枠。保存は「保存」ボタンを押したときだけ（自動保存はしない）。
// 記録（JSON）にファイル名・パス・SHA-256 の全文・編集データの全文・時刻表の全文を入れない（report.js）。
// 実機（iPad Safari・Windows Chrome）で動くかは、まだ確かめていない。

import { createRecordLog, seekEntry, PREVIEW_VERSION, startJsonDownload, PREVIEW_TIMING } from '../preview/index.js';
import { createTimelineLink, TIMELINE_LINK_VERSION, TIMELINE_API_VERSION } from '../timeline-link/index.js';
import { createMediaStore, createOpfsBackend, createSha256, opfsSupport } from '../media-store/index.js';
import { createProjectStore, createIdbBackend, indexedDbSupport, PROJECT_STORE_VERSION } from '../project-store/index.js';
import { createProjectHost } from './host.js';
import { openStoredVideo, openPickedFile, applyToTimeline, restoreSaved, saveCurrent, MESSAGES } from './restore.js';
import { buildProjectCheckReport } from './report.js';
import { PROJECT_CHECK_VERSION } from './version.js';
import { colorSummaryRows, colorSummaryNotes } from '../media-index-check/color-summary.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const MB = 1048576;
const mb = (/** @type {number} */ b) => (b / MB).toFixed(b >= 100 * MB ? 0 : 1) + ' MB';

const CLS_LABEL = /** @type {Record<string, string>} */ ({
  exact: '一致', previous: '1つ前のコマ', next: '1つ後のコマ', other: '別のコマ', 'out-of-tolerance': '時刻表と合わない', undetermined: '判定できない'
});
const OUTCOME_LABEL = /** @type {Record<string, string>} */ ({
  presented: '', skipped: 'シークを省略（確認済みのコマと同じ）', timeout: '時間切れ（5秒）', interrupted: '中断（ページが隠れた）',
  superseded: '新しい依頼に置き換え', cancelled: '取り消し', 'no-rvfc': 'このブラウザーではコマの通知（rVFC）が使えない', error: 'エラー',
  playing: '再生中', stopped: '再生が止まった'
});
const DEVICE_LABEL = /** @type {Record<string, string>} */ ({ 'windows-pc': 'Windows PC', 'ipad-10th': 'iPad 第10世代', 'ipad-a16': 'iPad A16' });

const log = createRecordLog({ now: () => performance.now() });
const mediaStore = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage });
const projectStore = createProjectStore({ backend: createIdbBackend() });
/** @type {any} */ let controller = null;
/** @type {any} */ let media = null;
/** @type {any} */ let link = null;
/** @type {any} */ let lastLinkState = null;
/** 開いている動画: {open, mediaRef (保存庫から開いたときだけ), from: 'store'|'file', sizeBytes} */
/** @type {any} */ let current = null;
/** @type {any[]} */ const saves = [], loads = [], opens = [];
/** @type {any[]} */ const colorFailures = [];
/** 色の指定（VS-01h）の画面の操作回数（記録用。表示・適用・解除） */
const colorUi = { shown: 0, applied: 0, cleared: 0 };
/** 色の指定をつけて開き直す先（保存庫の id か、直接選んだ File そのもの。ファイル名は持たない） */
/** @type {null | {kind: 'store', id: string} | {kind: 'file', file: any}} */
let reopenTarget = null;
let busy = false;
let autoRestored = false;
let pendingDownloads = 0;
let lastMediaSize = /** @type {number|null} */ (null);
const frameEl = /** @type {HTMLIFrameElement} */ ($('timelineFrame'));
/** @returns {any} */
const tlApi = () => { try { const w = /** @type {any} */ (frameEl.contentWindow); return w && w.timelineApi ? w.timelineApi : null; } catch (_) { return null; } };

const host = createProjectHost({
  createVideoElement: () => { const v = document.createElement('video'); $('videoBox').replaceChildren(v); return v; },
  removeVideoElement: v => { try { v.remove(); } catch (_) { /* 続ける */ } },
  clock: { now: () => performance.now(), setTimeout: (f, ms) => window.setTimeout(f, ms), clearTimeout: id => window.clearTimeout(id) },
  urlApi: { createObjectURL: b => URL.createObjectURL(b), revokeObjectURL: u => URL.revokeObjectURL(u) },
  visibility: {
    isHidden: () => document.visibilityState === 'hidden',
    subscribe(fn) { document.addEventListener('visibilitychange', fn); return () => document.removeEventListener('visibilitychange', fn); }
  },
  onEvent
});

/** @param {any} ev */
function onEvent(ev) {
  if (link) link.handlePreviewEvent(ev);
  switch (ev.type) {
    case 'seek-result': if (ev.result.kind !== 'seek') log.add(seekEntry(ev.result)); break;
    case 'state': showState(ev.state); break;
    case 'play-record': log.add({ type: 'play', ...ev.record }); break;
    case 'hidden': log.add({ type: 'hidden' }); setState('ページが隠れたため、止めました（自動では再開しません）。'); break;
    case 'opened': log.add({ type: 'opened', summary: ev.summary, warnings: ev.warnings.map((/** @type {any} */ w) => w.code) }); break;
    case 'open-failed': log.add({ type: 'open-failed', code: ev.result.code, stage: ev.result.stage, videoAttached: ev.result.videoAttached }); break;
    case 'closed': log.add({ type: 'closed', cleanup: ev.cleanup, resources: ev.resources }); showResources(); break;
    case 'closed-after-error':
      log.add({ type: 'closed-after-error', code: ev.code, cleanup: ev.cleanup });
      showReason(ev.message + (ev.cleanup && !ev.cleanup.confirmed ? ' ' + cleanupMessage() : ''));
      disposeLink(); detach();
      break;
    default: break;
  }
}

const cleanupMessage = () => '前の動画の片付けを確認できませんでした。新しい動画は開きません。ページを再読み込みしてください。';
/** 色の理由で開けなかったときの、色の要約と診断の表示。textContent だけを使う。 @param {any} d */
function showColorDiag(d) {
  const box = $('colorDiag');
  box.replaceChildren();
  box.hidden = !d;
  if (!d) return;
  colorFailures.push(d);
  const h = document.createElement('p'); h.textContent = '色の要約（どの項目が欠けたか。判定は変えていません）';
  box.append(h);
  for (const x of d.diagnostics) {
    const p = document.createElement('p'); p.className = 'muted';
    p.textContent = '診断: ' + x.code + Object.entries(x.parameters).filter(([, v]) => v !== null).map(([k, v]) => '／' + k + ': ' + v).join('');
    box.append(p);
  }
  const t = document.createElement('table'); t.className = 'info';
  for (const r of colorSummaryRows(d.colorSummary)) {
    const tr = document.createElement('tr'); tr.dataset.field = r.field; tr.dataset.state = r.state;
    for (const v of [r.label, r.valueText, r.stateText, r.detailText]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    t.append(tr);
  }
  box.append(t);
  for (const n of colorSummaryNotes(d.colorSummary)) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = n; box.append(p); }
}

// ---- 色の指定パネル（VS-01h）。文言は HTML に書いてあり、ここでは出し入れと、指定中の文だけを textContent で作る ----
const RANGE_LABEL = /** @type {Record<string, string>} */ ({ limited: '限定レンジ', full: 'フルレンジ' });
function hideColorPanel() { $('colorAssignPanel').hidden = true; $('colorAssignChoose').hidden = false; $('colorAssignActive').hidden = true; }
/** 選ぶ欄を出す（動画が色の情報が無いために止まったとき）。初期状態は何も選ばない。 */
function showColorPanel() {
  for (const r of document.querySelectorAll('input[name=colorChoice]')) /** @type {any} */ (r).checked = false;
  $('colorApplyBtn').disabled = true;
  $('colorAssignChoose').hidden = false; $('colorAssignActive').hidden = true; $('colorAssignPanel').hidden = false;
  colorUi.shown++;
  log.add({ type: 'color-assign-panel', action: 'shown' });
}
/** 指定中の表示（解除ボタンつき）。 @param {string} range */
function showColorActive(range) {
  $('colorAssignChoose').hidden = true; $('colorAssignActive').hidden = false; $('colorAssignPanel').hidden = false;
  $('colorAssignActiveText').textContent = '色の指定中: 標準の色（BT.709）・' + (RANGE_LABEL[range] || range) + '（あなたの指定です。色の見え方は確かめていません）';
}
const chosenRange = () => { const el = /** @type {any} */ (document.querySelector('input[name=colorChoice]:checked')); return el && (el.value === 'limited' || el.value === 'full') ? /** @type {'limited'|'full'} */ (el.value) : null; };
const currentAssignment = () => (current && current.open && current.open.source && current.open.source.summary ? current.open.source.summary.colorAssignment || null : null);
const setState = (/** @type {string} */ t) => { $('state').textContent = t; };
function showReason(/** @type {string|null} */ t) { const el = $('reason'); el.hidden = !t; el.textContent = t || ''; }
function showRestoreReason(/** @type {string|null} */ t) { const el = $('restoreReason'); el.hidden = !t; el.textContent = t || ''; }
function showRestoreOk(/** @type {string|null} */ t) { const el = $('restoreOk'); el.hidden = !t; el.textContent = t || ''; }
const device = () => { const el = /** @type {any} */ (document.querySelector('input[name=device]:checked')); return el ? el.value : null; };
const hhmmss = () => new Date().toISOString();

function frameText(/** @type {number|null|undefined} */ k) {
  if (!controller || k === null || k === undefined || k < 0) return '-';
  return 'コマ ' + k + '（' + (controller.timeline.frameIndexToProjectTimeUs(k) / 1e6).toFixed(6) + ' 秒）';
}
const viewText = (/** @type {any} */ v) => (v ? 'コマ ' + v.frame + '・拡大率 ' + (Math.round(v.pxPerFrame * 1000) / 1000) : '-');

function showState(/** @type {any} */ st) {
  const a = st.activity === 'playing' ? '再生中' : st.activity === 'starting' ? '再生を開始中' : st.activity === 'seeking' ? '移動中' : st.activity === 'stopping' ? '停止中' : '止まっている';
  $('opText').textContent = a + (st.ended ? '（最後まで再生した）' : '') + (st.pendingRequest ? '・次の移動を待っている' : '') + (st.rvfcSupported ? '' : '・コマの通知（rVFC）が使えない');
  updateButtons();
}
function showLink(/** @type {any} */ s) {
  lastLinkState = s;
  $('tlText').textContent = frameText(s.timelineFrame);
  $('actText').textContent = s.presentedFrame !== null && s.presentedFrame !== undefined ? frameText(s.presentedFrame) : '-';
  const c = s.classification ? CLS_LABEL[s.classification] : '-';
  const o = s.outcome ? OUTCOME_LABEL[s.outcome] || '' : '';
  const el = $('clsText');
  el.textContent = c + (o ? '・' + o : '');
  el.className = s.classification === 'exact' ? 'cls-exact' : s.classification ? 'cls-bad' : '';
  showPx();
  showResources();
}
function showPx() {
  const api = tlApi();
  try { $('pxText').textContent = api && typeof api.getView === 'function' ? String(Math.round(api.getView().pxPerFrame * 1000) / 1000) + '（1コマあたりの画面上の点の数）' : '-'; } catch (_) { $('pxText').textContent = '-'; }
}
function showResources() {
  const c = host.getResourceCounts();
  const lc = link && !link.isDisposed() ? link.getResourceCounts() : { listeners: 0, timers: 0 };
  $('resText').textContent = '残っている資源: Object URL ' + c.objectUrls + '・イベント ' + c.listeners + '・タイマー ' + c.timers + '・コマの通知 ' + c.frameCallbacks + '（うち、タイムラインとの接続: イベント ' + lc.listeners + '・タイマー ' + lc.timers + '）' + (host.isCleanupFailed() ? '（片付けを確認できなかった）' : '')
    + (pendingDownloads > 0 ? '（「JSONを保存」のダウンロード用の Object URL は、最大 ' + (PREVIEW_TIMING.SAVE_URL_REVOKE_MS / 1000) + ' 秒残ります）' : '');
}

function updateButtons() {
  const st = controller ? controller.getState() : null;
  const ready = !!st && st.phase === 'ready';
  const playing = !!st && (st.activity === 'playing' || st.activity === 'starting');
  const can = !!device() && !busy && !host.isCleanupFailed() && !!tlApi();
  $('fileInput').disabled = !can;
  $('fileLabel').classList.toggle('disabled', !can);
  for (const b of document.querySelectorAll('#storeList button')) /** @type {any} */ (b).disabled = !can;
  $('refreshBtn').disabled = busy;
  $('closeBtn').disabled = !controller || busy;
  $('playBtn').disabled = !ready || playing;
  $('pauseBtn').disabled = !ready || !playing;
  $('saveDataBtn').disabled = !(controller && current && current.mediaRef) || busy;
  $('loadBtn').disabled = busy || !tlApi() || host.isCleanupFailed();
  $('clearBtn').disabled = busy;
}

function disposeLink() { if (link) { try { link.dispose(); } catch (_) { /* 続ける */ } } link = null; }
function detach() {
  controller = null; media = null; current = null;
  for (const id of ['tlText', 'actText', 'clsText', 'opText', 'pxText', 'indexText']) $(id).textContent = '-';
  $('colorWarning').hidden = true; $('audioNote').hidden = true; hideColorPanel();
  $('saveNote').textContent = '保存するには、保存庫の動画を開いてください。';
  updateButtons(); showResources();
}

// ---- 保存庫の一覧 ----
async function refreshList() {
  const box = $('storeList');
  box.replaceChildren();
  const add = (/** @type {string} */ text) => { const li = document.createElement('li'); li.className = 'store-item'; const p = document.createElement('span'); p.textContent = text; li.append(p); box.append(li); return li; };
  if (!opfsSupport().getDirectory) { add('このブラウザーでは保存庫（OPFS）が使えません。'); return; }
  let rows;
  try { rows = await mediaStore.list(); } catch (_) { add('保存庫の一覧を読めませんでした。'); return; }
  if (rows.length === 0) { add('保存庫に動画がありません。media-store-probe.html で取り込んでください。'); return; }
  rows.forEach((e, i) => {
    const li = add('動画 ' + (i + 1) + '：' + mb(e.size) + '・取り込み ' + e.importedAt.slice(0, 16).replace('T', ' '));
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.textContent = 'この動画を開く';
    b.addEventListener('click', () => void onOpenStored(e.id));
    li.append(b);
  });
  updateButtons();
}

// ---- 開いたあとの共通の処理（リンクを作って表示を整える） ----
function attach(/** @type {any} */ open, /** @type {any} */ mediaRef, /** @type {'store'|'file'} */ from, /** @type {number} */ sizeBytes) {
  controller = open.controller;
  media = open.source.summary;
  current = { open, mediaRef, from, sizeBytes };
  lastMediaSize = sizeBytes;
  opens.push({ ms: open.indexStats.ms, frameCount: media.frameCount, readBytes: open.indexStats.readBytes, readCalls: open.indexStats.readCalls, usedGivenFingerprint: open.indexStats.usedGivenFingerprint, streamedForSha256: open.indexStats.streamedForSha256 });
  link = createTimelineLink({ timelineApi: tlApi(), getController: () => host.getController(), resources: host.resources, recordLog: log, onChange: showLink });
  fitFrame();
  $('colorWarning').hidden = open.source.warnings.length === 0;
  $('colorWarning').textContent = open.source.warnings.map((/** @type {any} */ w) => w.message).join(' ');
  if (media.colorAssignment) showColorActive(media.colorAssignment); else hideColorPanel();
  $('audioNote').hidden = false;
  $('audioNote').textContent = '音声は省いています（音は出しません）。この動画の音声トラック: ' + open.source.omittedAudioTrackCount + ' 本。';
  $('indexText').textContent = media.frameCount + ' コマ・' + open.indexStats.ms + ' ミリ秒・読んだ量 ' + mb(open.indexStats.readBytes) + '（動画の大きさ ' + mb(sizeBytes) + '）・' + (open.indexStats.usedGivenFingerprint ? '保存庫の確認印を使用' : '確認印をファイル全体から計算');
  $('saveNote').textContent = mediaRef ? '「保存」を押すと、いまのコマ・拡大率・編集データを保存します（前の保存データは上書きされます）。' : '保存するには、保存庫に取り込んだ動画を開いてください（media-store-probe.html）。この動画（ファイルを直接選んだもの）は保存できません。';
  setState('表示しました: ' + media.width + '×' + media.height + '・' + media.frameRate.num + '/' + media.frameRate.den + ' fps・コマ 0〜' + controller.timeline.lastFrameIndex + (device() ? '（' + DEVICE_LABEL[device() || ''] + '）' : ''));
  const api = tlApi();
  $('tlText').textContent = frameText(api ? api.getFrame() : 0);
  showState(controller.getState());
  showLink(link.getState());
}

async function guarded(/** @type {() => Promise<void>} */ fn) {
  if (busy) return;
  busy = true; updateButtons();
  try { await fn(); } finally { busy = false; updateButtons(); }
}

async function prepareForNewOpen() {
  disposeLink(); if (controller) await host.close(); detach(); showReason(null); showRestoreReason(null); showRestoreOk(null); showColorDiag(null); hideColorPanel();
}

// ---- 動画を開く（保存庫から） ----
function onOpenStored(/** @type {string} */ id, /** @type {{range: 'limited'|'full'}|null} */ assignment = null) {
  return guarded(async () => {
    reopenTarget = { kind: 'store', id };
    await prepareForNewOpen();
    setState('読み込み中…（動画の時刻表を作っています。保存庫の確認印を使うので、動画全体は読みません）');
    const r = await openStoredVideo({ mediaStore, host, storeId: id, colorAssignment: assignment });
    if (!r.ok) { setState('表示できません。'); showReason(r.message); showColorDiag(r.detail && r.detail.colorDiag); if (r.detail && r.detail.colorAssignable === true) showColorPanel(); updateButtons(); return; }
    const t = applyToTimeline({ api: tlApi(), open: r.open });
    if (!t.ok) { showReason(t.message); await host.close(); detach(); return; }
    attach(r.open, r.mediaRef, 'store', r.mediaRef.sizeBytes);
  });
}
// ---- 動画を開く（ファイルを直接選ぶ） ----
function onFile() {
  const input = $('fileInput');
  const file = input.files && input.files[0];
  input.value = ''; // 同じファイルをもう一度選べるようにする（ファイル名は保持しない）
  if (!file || !device()) return Promise.resolve();
  return openPicked(file, null);
}
/** 直接選んだ File を開く（色の指定つきで開き直すときも使う。指定はこのページを開いている間だけ有効で、保存できない）。 */
function openPicked(/** @type {any} */ file, /** @type {{range: 'limited'|'full'}|null} */ assignment) {
  return guarded(async () => {
    reopenTarget = { kind: 'file', file };
    await prepareForNewOpen();
    setState('読み込み中…（動画全体から確認印を計算するので、時間がかかります）');
    const r = await openPickedFile({ host, file, createSha256, colorAssignment: assignment });
    if (!r.ok) { if (r.detail && r.detail.openCode !== 'CLOSED') { setState('表示できません。'); showReason(r.message); showColorDiag(r.detail && r.detail.colorDiag); if (r.detail.colorAssignable === true) showColorPanel(); } updateButtons(); return; }
    const t = applyToTimeline({ api: tlApi(), open: r.open });
    if (!t.ok) { showReason(t.message); await host.close(); detach(); return; }
    attach(r.open, null, 'file', file.size);
  });
}

// ---- 保存データ ----
async function refreshSlot() {
  if (!indexedDbSupport()) { $('slotText').textContent = 'このブラウザーでは保存（IndexedDB）が使えません。'; return; }
  const r = await projectStore.load();
  if (r.status === 'empty') $('slotText').textContent = '保存データはありません。';
  else if (r.status === 'unreadable') $('slotText').textContent = MESSAGES.UNREADABLE;
  else $('slotText').textContent = '保存データがあります（' + r.record.savedAt.slice(0, 19).replace('T', ' ') + '・' + viewText(r.record.view) + '）。';
}

function onSaveData() {
  return guarded(async () => {
    const r = await saveCurrent({ projectStore, open: current && current.open, mediaRef: current && current.mediaRef, api: tlApi(), colorAssignment: currentAssignment() ? { range: currentAssignment() } : null });
    saves.push({ code: r.code, at: hhmmss(), view: r.view || null });
    log.add({ type: 'project-save', code: r.code, view: r.view || null });
    $('saveText').textContent = (r.ok ? '保存しました（' + viewText(r.view) + '）' : r.message);
    if (!r.ok) showRestoreReason(r.message); else { showRestoreReason(null); showRestoreOk('保存しました。ページを開き直すと、この状態に戻ります。'); }
    await refreshSlot();
  });
}

/** @param {boolean} auto ページを開いたときの自動の読み込みか */
function onLoad(auto) {
  return guarded(async () => {
    showRestoreReason(null); showRestoreOk(null);
    if (!tlApi()) { showRestoreReason('タイムラインを読み込めていません。ページを再読み込みしてください。'); return; }
    disposeLink(); if (controller) await host.close(); detach(); showReason(null); showColorDiag(null); hideColorPanel();
    setState('保存データを読み込んでいます…（動画の時刻表を作り直します）');
    const r = await restoreSaved({ projectStore, mediaStore, host, getApi: tlApi });
    const code = r.status === 'restored' ? 'RESTORED' : r.status === 'empty' ? 'EMPTY' : r.code;
    loads.push({ code, at: hhmmss(), view: r.restored ? { frame: r.restored.frame, pxPerFrame: r.restored.pxPerFrame } : (r.saved || null), videoSeek: r.restored ? r.restored.videoSeek : null, projectEqual: r.projectEqual });
    log.add({ type: 'project-load', auto, code, saved: r.saved || null, restored: r.restored || null });
    $('loadText').textContent = r.status === 'restored' ? '戻しました（' + viewText(r.restored) + '）' : r.message;
    if (r.status === 'restored') {
      reopenTarget = { kind: 'store', id: r.mediaRef.storeId };
      attach(r.open, r.mediaRef, 'store', r.mediaRef.sizeBytes);
      showRestoreOk(r.message + '（' + viewText(r.restored) + '）');
      $('tlText').textContent = frameText(r.restored.frame);
      // 戻したときの映像のコマ（タイムラインとの接続は、戻したあとに作るので、ここで表示する）
      $('actText').textContent = frameText(r.restored.videoFrame);
      const cl = $('clsText'); cl.textContent = r.restored.videoSeek ? (CLS_LABEL[r.restored.videoSeek] || r.restored.videoSeek) : '-'; cl.className = r.restored.videoSeek === 'exact' ? 'cls-exact' : 'cls-bad';
    } else {
      setState(r.status === 'empty' ? '保存データはありません。動画を選んでください。' : '元の状態には戻せませんでした。');
      if (r.status === 'empty') showRestoreOk(r.message); else { showRestoreReason(r.message); showColorDiag(r.colorDiag); }
    }
    await refreshSlot();
  });
}

// ---- 保存データを消す（確認のうえで） ----
$('clearBtn').addEventListener('click', () => { $('clearConfirm').hidden = false; });
$('clearNoBtn').addEventListener('click', () => { $('clearConfirm').hidden = true; });
$('clearYesBtn').addEventListener('click', () => guarded(async () => {
  $('clearConfirm').hidden = true;
  try { await projectStore.clear(); showRestoreOk('保存データを消しました。'); showRestoreReason(null); } catch (_) { showRestoreReason('保存データを消せませんでした。'); }
  await refreshSlot();
}));

async function onClose() {
  if (!controller) return;
  setState('閉じています…');
  disposeLink();
  const c = await host.close();
  detach();
  setState(c.confirmed ? '閉じました。' : '閉じましたが、片付けを確認できませんでした。');
  if (!c.confirmed) showReason(cleanupMessage());
}

function report() {
  const api = tlApi();
  return buildProjectCheckReport({
    device: device(),
    browser: {
      userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language,
      devicePixelRatio: window.devicePixelRatio, maxTouchPoints: navigator.maxTouchPoints,
      rvfc: typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
      viewport: { width: window.innerWidth, height: window.innerHeight }
    },
    media, log, saves, loads, opens, colorFailures, colorAssignment: currentAssignment(), colorUi, mediaSizeBytes: lastMediaSize, openedFrom: current ? current.from : null,
    timelineApiVersion: api ? api.version : null, resources: host.getResourceCounts(), createdAt: new Date().toISOString()
  });
}
function onSaveJson() {
  const text = JSON.stringify(report(), null, 2);
  startJsonDownload({
    text, filename: 'vs01e2b-project-check-' + (device() || 'unknown') + '.json', resources: host.resources,
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); },
    onRevoked: () => { pendingDownloads--; showResources(); }
  });
  pendingDownloads++; showResources();
}
async function onCopy() {
  const text = JSON.stringify(report(), null, 2);
  try { await navigator.clipboard.writeText(text); $('copyStatus').textContent = 'コピーしました。'; } catch (_) {
    const ta = $('copyArea'); ta.hidden = false; ta.value = text; ta.focus(); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
    $('copyStatus').textContent = ok ? 'コピーしました。' : '自動でコピーできませんでした。下の欄を選んでコピーしてください。';
  }
}

// ---- タイムラインの枠 ----
function fitFrame() {
  try {
    const d = frameEl.contentDocument;
    if (!d || !d.documentElement) return;
    const h = Math.ceil(d.documentElement.offsetHeight) + 2;
    if (h > 100) frameEl.style.height = Math.max(h, 300) + 'px';
  } catch (_) { /* 同じ場所のページでなければ調整しない */ }
}
function onTimelineLoaded() {
  const api = tlApi();
  if (!api) { $('timelineStatus').textContent = 'タイムラインの窓口（timelineApi）が見つかりません。ページを再読み込みしてください。'; updateButtons(); return; }
  const hasView = typeof api.getView === 'function' && typeof api.setView === 'function';
  $('timelineStatus').textContent = 'タイムラインを読み込みました（窓口の版: ' + api.version + (api.version === TIMELINE_API_VERSION ? '' : '。期待する版 ' + TIMELINE_API_VERSION + ' と違います') + (hasView ? '' : '。拡大率の窓口（getView・setView）がありません。ページを再読み込みしてください') + '）。';
  fitFrame();
  try { if (typeof ResizeObserver === 'function' && frameEl.contentDocument) new ResizeObserver(fitFrame).observe(frameEl.contentDocument.documentElement); } catch (_) { /* resize のイベントで代用する */ }
  updateButtons();
  showPx();
  // ページを開いたとき: 保存データがあれば自動で読み込む（1 回だけ）
  if (!autoRestored) { autoRestored = true; void onLoad(true); }
}
frameEl.addEventListener('load', onTimelineLoaded);
window.addEventListener('resize', fitFrame);
window.addEventListener('orientationchange', () => setTimeout(fitFrame, 200));

// ---- つなぐ ----
for (const r of document.querySelectorAll('input[name=device]')) r.addEventListener('change', () => { log.add({ type: 'device', device: device() }); if (!controller) setState('動画を選んでください。'); updateButtons(); });
$('fileInput').addEventListener('change', () => void onFile());
$('refreshBtn').addEventListener('click', () => void refreshList());
for (const r of document.querySelectorAll('input[name=colorChoice]')) r.addEventListener('change', () => { $('colorApplyBtn').disabled = !chosenRange(); });
function reopenWith(/** @type {{range: 'limited'|'full'}|null} */ assignment) {
  const t = reopenTarget;
  if (!t) return Promise.resolve();
  return t.kind === 'store' ? onOpenStored(t.id, assignment) : openPicked(t.file, assignment);
}
$('colorApplyBtn').addEventListener('click', () => {
  const range = chosenRange();
  if (!range || busy) return;
  colorUi.applied++; log.add({ type: 'color-assign-panel', action: 'apply', range });
  void reopenWith({ range });
});
$('colorClearBtn').addEventListener('click', () => {
  if (busy) return;
  colorUi.cleared++; log.add({ type: 'color-assign-panel', action: 'clear' });
  void reopenWith(null);
});
$('closeBtn').addEventListener('click', onClose);
$('saveDataBtn').addEventListener('click', () => void onSaveData());
$('loadBtn').addEventListener('click', () => void onLoad(false));
$('playBtn').addEventListener('click', async () => {
  if (!controller) return;
  const r = await controller.play();
  log.add({ type: 'play-start', started: r.started, reason: r.reason || null, error: r.error || null });
  if (!r.started && r.reason !== 'already-playing') setState('再生を始められませんでした（' + (r.error || r.reason) + '）。自動ではやり直しません。');
});
$('pauseBtn').addEventListener('click', () => { if (controller) void controller.pause(); });
$('saveBtn').addEventListener('click', onSaveJson);
$('copyBtn').addEventListener('click', onCopy);
window.addEventListener('pagehide', () => { disposeLink(); void host.close(); });

$('moduleStatus').textContent = '部品を読み込みました（' + PREVIEW_VERSION + '・' + TIMELINE_LINK_VERSION + '・' + PROJECT_STORE_VERSION + '・' + PROJECT_CHECK_VERSION + '）。';
try { if (frameEl.contentDocument && frameEl.contentDocument.readyState === 'complete' && tlApi()) onTimelineLoaded(); } catch (_) { /* load を待つ */ }
void refreshList();
void refreshSlot();
updateButtons();
showResources();
