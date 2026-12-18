// 確認用ページ（app/timeline-preview-check.html）の画面の処理。部品は app/ の中だけから読み込む（app/ の外を読まない）。
// 外部へ接続しない。動画は保存しない（ページを開いている間だけメモリーに持つ）。記録にファイル名・パス・動画の中身を入れない。

import {
  createPreviewHost, createRecordLog, seekEntry, PREVIEW_VERSION, startJsonDownload, PREVIEW_TIMING
} from '../preview/index.js';
import { createTimelineLink, buildTimelineReport, TIMELINE_LINK_VERSION, TIMELINE_API_VERSION } from './index.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

const CLS_LABEL = /** @type {Record<string, string>} */ ({
  exact: '一致', previous: '1つ前のコマ', next: '1つ後のコマ', other: '別のコマ', 'out-of-tolerance': '時刻表と合わない', undetermined: '判定できない'
});
const SETTLE_LABEL = /** @type {Record<string, string>} */ ({ exact: '一致', previous: '1つ前', next: '1つ後', other: '別のコマ', undetermined: '判定できない' });
const OUTCOME_LABEL = /** @type {Record<string, string>} */ ({
  presented: '', skipped: 'シークを省略（確認済みのコマと同じ）', timeout: '時間切れ（5秒）', interrupted: '中断（ページが隠れた）',
  superseded: '新しい依頼に置き換え', cancelled: '取り消し', 'no-rvfc': 'このブラウザーではコマの通知（rVFC）が使えない', error: 'エラー',
  playing: '再生中', stopped: '再生が止まった'
});
const DEVICE_LABEL = /** @type {Record<string, string>} */ ({ 'windows-pc': 'Windows PC', 'ipad-10th': 'iPad 第10世代', 'ipad-a16': 'iPad A16' });

const log = createRecordLog({ now: () => performance.now() });
/** @type {any} */ let controller = null;
/** @type {any} */ let media = null;
/** @type {any} */ let link = null;
/** @type {any} */ let lastLinkState = null;
let busyOpening = false;
let pendingDownloads = 0; // 解放を待っている「JSONを保存」のダウンロード用 Object URL の数
const frameEl = /** @type {HTMLIFrameElement} */ ($('timelineFrame'));
/** @returns {any} iframe の中の窓口（まだ読み込まれていなければ null） */
const tlApi = () => { try { const w = /** @type {any} */ (frameEl.contentWindow); return w && w.timelineApi ? w.timelineApi : null; } catch (_) { return null; } };

const host = createPreviewHost({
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
    case 'seek-result': {
      const r = ev.result;
      // タイムラインからの依頼は、リンクが記録する。ここでは読み込み直後・再生の最後のコマ合わせだけ記録する
      if (r.kind !== 'seek') log.add(seekEntry(r));
      break;
    }
    case 'state': showState(ev.state); break;
    case 'play-record': log.add({ type: 'play', ...ev.record }); break;
    case 'hidden': log.add({ type: 'hidden' }); setState('ページが隠れたため、止めました（自動では再開しません）。'); break;
    case 'opened': log.add({ type: 'opened', summary: ev.summary, warnings: ev.warnings.map((/** @type {any} */ w) => w.code) }); break;
    case 'open-failed': log.add({ type: 'open-failed', code: ev.result.code, stage: ev.result.stage, videoAttached: ev.result.videoAttached }); break;
    case 'closed': log.add({ type: 'closed', cleanup: ev.cleanup, resources: ev.resources }); showResources(); break;
    case 'closed-after-error':
      log.add({ type: 'closed-after-error', code: ev.code, cleanup: ev.cleanup });
      showReason(ev.message + (ev.cleanup && !ev.cleanup.confirmed ? ' ' + cleanupMessage() : ''));
      disposeLink();
      detach();
      break;
    default: break;
  }
}

const cleanupMessage = () => '前の動画の片付けを確認できませんでした。新しい動画は開きません。ページを再読み込みしてください。';
/** @param {string} t */
function setState(t) { $('state').textContent = t; }
/** @param {string|null} t */
function showReason(t) { const el = $('reason'); el.hidden = !t; el.textContent = t || ''; }

/** @param {number|null|undefined} k */
function frameText(k) {
  if (!controller || k === null || k === undefined || k < 0) return '-';
  return 'コマ ' + k + '（' + (controller.timeline.frameIndexToProjectTimeUs(k) / 1e6).toFixed(6) + ' 秒）';
}

/** @param {any} st controller.getState() */
function showState(st) {
  const a = st.activity === 'playing' ? '再生中' : st.activity === 'starting' ? '再生を開始中' : st.activity === 'seeking' ? '移動中' : st.activity === 'stopping' ? '停止中' : '止まっている';
  $('opText').textContent = a + (st.ended ? '（最後まで再生した）' : '') + (st.pendingRequest ? '・次の移動を待っている' : '') + (st.rvfcSupported ? '' : '・コマの通知（rVFC）が使えない');
  updateButtons();
}

/** @param {any} s リンクの状態 */
function showLink(s) {
  lastLinkState = s;
  $('tlText').textContent = frameText(s.timelineFrame);
  $('actText').textContent = s.presentedFrame !== null && s.presentedFrame !== undefined ? frameText(s.presentedFrame) : '-';
  const c = s.classification ? CLS_LABEL[s.classification] : '-';
  const o = s.outcome ? OUTCOME_LABEL[s.outcome] || '' : '';
  const el = $('clsText');
  el.textContent = c + (o ? '・' + o : '');
  el.className = s.classification === 'exact' ? 'cls-exact' : s.classification ? 'cls-bad' : '';
  const l = s.lastSettle;
  $('settleText').textContent = l ? 'タイムライン ' + l.timelineFrame + ' ／ 映像 ' + (l.presentedFrame === null ? '-' : l.presentedFrame) + '：' + SETTLE_LABEL[l.result] + (l.omitted ? '（シークを省略）' : '') : (s.status === 'waiting-settle' ? '確認中…' : '-');
  const t = s.stats;
  $('stRequests').textContent = t.requests + ' 回' + (t.syncRequests ? '（ほかに、停止時の確認用 ' + t.syncRequests + ' 回）' : '');
  $('stSuperseded').textContent = t.superseded + ' 回';
  $('stPresented').textContent = t.presented + ' 回（うちシーク省略 ' + t.skipped + ' 回）' + (t.staleResults ? '・新しい依頼が出た後に終わった古い結果 ' + t.staleResults + ' 回（画面は更新しない）' : '');
  $('stClasses').textContent = Object.keys(CLS_LABEL).map(k => CLS_LABEL[k] + ' ' + t.classes[k]).join('、');
  $('stTimeouts').textContent = t.timeouts + ' 回';
  const g = t.settle;
  $('stSettle').textContent = g.total + ' 回中 ' + g.exact + ' 回一致（1つ前 ' + g.previous + '、1つ後 ' + g.next + '、別 ' + g.other + '、判定できない ' + g.undetermined + '。うち省略 ' + g.omitted + '）・中断 ' + g.aborted + '（数えない）';
  const f = t.follow;
  $('stFollow').textContent = '追従 ' + f.followed + ' 回（触っていて反映しなかった ' + f.skippedTouching + '、受け付けられなかった ' + f.rejected + '）・触って止めた ' + f.touchStops + ' 回・止まったあとの反映 ' + f.reflectedAfterStop + ' 回';
  showResources();
}

function showResources() {
  const c = host.getResourceCounts();
  const lc = link && !link.isDisposed() ? link.getResourceCounts() : { listeners: 0, timers: 0 };
  $('resText').textContent = '残っている資源: Object URL ' + c.objectUrls + '・イベント ' + c.listeners + '・タイマー ' + c.timers + '・コマの通知 ' + c.frameCallbacks + '（うち、タイムラインとの接続: イベント ' + lc.listeners + '・タイマー ' + lc.timers + '）' + (host.isCleanupFailed() ? '（片付けを確認できなかった）' : '')
    + (pendingDownloads > 0 ? '（「JSONを保存」のダウンロード用の Object URL は、保存の確認に時間がかかっても無効にならないよう、最大 ' + (PREVIEW_TIMING.SAVE_URL_REVOKE_MS / 1000) + ' 秒残ります。この数に一時的に入ります）' : '');
}

function device() { const el = /** @type {any} */ (document.querySelector('input[name=device]:checked')); return el ? el.value : null; }

function updateButtons() {
  const st = controller ? controller.getState() : null;
  const ready = !!st && st.phase === 'ready';
  const playing = !!st && (st.activity === 'playing' || st.activity === 'starting');
  $('fileInput').disabled = !device() || busyOpening || host.isCleanupFailed() || !tlApi();
  $('fileLabel').classList.toggle('disabled', $('fileInput').disabled);
  $('closeBtn').disabled = !controller;
  $('playBtn').disabled = !ready || playing;
  $('pauseBtn').disabled = !ready || !playing;
}

function disposeLink() {
  if (link) { try { link.dispose(); } catch (_) { /* 続ける */ } }
  link = null;
}

function detach() {
  controller = null; media = null;
  for (const id of ['tlText', 'actText', 'clsText', 'opText', 'settleText']) $(id).textContent = '-';
  $('colorWarning').hidden = true;
  $('audioNote').hidden = true;
  updateButtons();
  showResources();
}

async function onFile() {
  const input = $('fileInput');
  const file = input.files && input.files[0];
  input.value = ''; // 同じファイルをもう一度選べるようにする（ファイル名は保持しない）
  if (!file || !device()) return;
  busyOpening = true;
  disposeLink();
  detach();
  showReason(null);
  setState('読み込み中…（動画の時刻表を作っています）');
  updateButtons();
  const r = await host.open(file);
  busyOpening = false;
  if (!r.ok) {
    if (r.code !== 'CLOSED') {
      setState('表示できません。');
      showReason(r.message + (r.cleanup && !r.cleanup.confirmed ? ' ' + cleanupMessage() : ''));
    }
    updateButtons();
    return;
  }
  controller = r.controller;
  media = r.source.summary;
  const api = tlApi();
  const last = controller.timeline.lastFrameIndex;
  try {
    if (!api) throw new Error('タイムラインがまだ読み込まれていません');
    // タイムラインに、この動画の総コマ数と速さを渡す（コマ 0 に戻す）
    api.configure({ frameCount: controller.timeline.frameCount, frameRate: controller.timeline.frameRate });
    api.setFrame(0);
  } catch (e) {
    showReason('タイムラインを動画に合わせられませんでした（' + (e && /** @type {any} */ (e).name) + '）。ページを閉じて報告してください。');
    await host.close();
    detach();
    return;
  }
  link = createTimelineLink({
    timelineApi: api,
    getController: () => host.getController(),
    resources: host.resources,
    recordLog: log,
    onChange: showLink
  });
  fitFrame();
  $('colorWarning').hidden = r.source.warnings.length === 0;
  $('colorWarning').textContent = r.source.warnings.map((/** @type {any} */ w) => w.message).join(' ');
  $('audioNote').hidden = false;
  $('audioNote').textContent = '音声は省いています（音は出しません）。この動画の音声トラック: ' + r.source.omittedAudioTrackCount + ' 本。';
  setState('表示しました: ' + media.width + '×' + media.height + '・' + media.frameRate.num + '/' + media.frameRate.den + ' fps・コマ 0〜' + last + '（' + DEVICE_LABEL[device() || ''] + '）');
  $('tlText').textContent = frameText(0);
  $('actText').textContent = r.firstFrame.matchedFrameIndex !== null ? frameText(r.firstFrame.matchedFrameIndex) : '-';
  showState(controller.getState());
  showLink(link.getState());
}

async function onClose() {
  if (!controller) return;
  setState('閉じています…');
  disposeLink(); // 先にタイムラインとの接続を外す（待っている依頼の取り消し・リスナー解除）
  const c = await host.close();
  detach();
  setState(c.confirmed ? '閉じました。' : '閉じましたが、片付けを確認できませんでした。');
  if (!c.confirmed) showReason(cleanupMessage());
}

function report() {
  const api = tlApi();
  return buildTimelineReport({
    device: device(),
    browser: {
      userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language,
      devicePixelRatio: window.devicePixelRatio, maxTouchPoints: navigator.maxTouchPoints,
      rvfc: typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
      viewport: { width: window.innerWidth, height: window.innerHeight }
    },
    media, log,
    linkStats: lastLinkState ? lastLinkState.stats : (link ? link.getState().stats : null),
    timelineApiVersion: api ? api.version : null,
    resources: host.getResourceCounts(),
    linkResources: link && !link.isDisposed() ? link.getResourceCounts() : null,
    createdAt: new Date().toISOString()
  });
}
function onSave() {
  const text = JSON.stringify(report(), null, 2);
  startJsonDownload({
    text, filename: 'vs01d-timeline-preview-check-' + (device() || 'unknown') + '.json', resources: host.resources,
    createAnchor: ({ url, filename }) => {
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.append(a); a.click(); a.remove();
    },
    onRevoked: () => { pendingDownloads--; showResources(); }
  });
  pendingDownloads++; // 解放するまで（最大 60 秒）、残っている資源の数に入る
  showResources();
}
async function onCopy() {
  const text = JSON.stringify(report(), null, 2);
  try {
    await navigator.clipboard.writeText(text);
    $('copyStatus').textContent = 'コピーしました。';
  } catch (_) {
    const ta = $('copyArea');
    ta.hidden = false; ta.value = text; ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
    $('copyStatus').textContent = ok ? 'コピーしました。' : '自動でコピーできませんでした。下の欄を選んでコピーしてください。';
  }
}

// ---- タイムラインの枠: 中身が切れない高さに合わせる ----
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
  $('timelineStatus').textContent = 'タイムラインを読み込みました（窓口の版: ' + api.version + (api.version === TIMELINE_API_VERSION ? '' : '。期待する版 ' + TIMELINE_API_VERSION + ' と違います') + '）。';
  fitFrame();
  try { if (typeof ResizeObserver === 'function' && frameEl.contentDocument) new ResizeObserver(fitFrame).observe(frameEl.contentDocument.documentElement); } catch (_) { /* resize のイベントで代用する */ }
  updateButtons();
}
frameEl.addEventListener('load', onTimelineLoaded);
window.addEventListener('resize', fitFrame);
window.addEventListener('orientationchange', () => setTimeout(fitFrame, 200));
try { if (frameEl.contentDocument && frameEl.contentDocument.readyState === 'complete' && tlApi()) onTimelineLoaded(); } catch (_) { /* load を待つ */ }

// ---- つなぐ ----
for (const r of document.querySelectorAll('input[name=device]')) r.addEventListener('change', () => { log.add({ type: 'device', device: device() }); if (!controller) setState('動画を選んでください。'); updateButtons(); });
$('fileInput').addEventListener('change', onFile);
$('closeBtn').addEventListener('click', onClose);
$('playBtn').addEventListener('click', async () => {
  if (!controller) return;
  const r = await controller.play();
  log.add({ type: 'play-start', started: r.started, reason: r.reason || null, error: r.error || null });
  if (!r.started && r.reason !== 'already-playing') setState('再生を始められませんでした（' + (r.error || r.reason) + '）。自動ではやり直しません。');
});
$('pauseBtn').addEventListener('click', () => { if (controller) void controller.pause(); });
$('saveBtn').addEventListener('click', onSave);
$('copyBtn').addEventListener('click', onCopy);
window.addEventListener('pagehide', () => { disposeLink(); void host.close(); });

$('moduleStatus').textContent = '部品を読み込みました（' + PREVIEW_VERSION + '・' + TIMELINE_LINK_VERSION + '）。';
updateButtons();
showResources();
