// 確認用ページ（app/preview-check.html）の画面の処理。部品は app/preview/ の中から読み込む（app/ の外を読まない）。
// 外部へ接続しない。動画は保存しない（ページを開いている間だけメモリーに持つ）。記録にファイル名・パス・動画の中身を入れない。

import {
  createPreviewHost, runFixedCheck, FIXED_CHECK_FRAMES, createRecordLog, buildReport, seekEntry, PREVIEW_VERSION,
  stepTargetFrame, createSliderGuard, startJsonDownload, PREVIEW_TIMING
} from './index.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));

const CLS_LABEL = /** @type {Record<string, string>} */ ({
  exact: '一致', previous: '1つ前のコマ', next: '1つ後のコマ', other: '別のコマ', 'out-of-tolerance': '時刻表と合わない', undetermined: '判定できない'
});
const OUTCOME_LABEL = /** @type {Record<string, string>} */ ({
  presented: '', skipped: 'シークを省略（確認済みのコマと同じ）', timeout: '時間切れ（5秒）', interrupted: '中断（ページが隠れた）',
  superseded: '新しい依頼に置き換え', cancelled: '取り消し', 'no-rvfc': 'このブラウザーではコマの通知（rVFC）が使えない', error: 'エラー'
});
const DEVICE_LABEL = /** @type {Record<string, string>} */ ({ 'windows-pc': 'Windows PC', 'ipad-10th': 'iPad 第10世代', 'ipad-a16': 'iPad A16' });

const log = createRecordLog({ now: () => performance.now() });
/** @type {any} */ let controller = null;
/** @type {any} */ let media = null;
/** @type {any} */ let lastFixedCheck = null;
let checkRunning = false, checkStopRequested = false, busyOpening = false;
let pendingDownloads = 0; // 解放を待っている「JSONを保存」のダウンロード用 Object URL の数
// スライダーは、触っている間（ポインター・キーボード）ページから値を書き換えない。離したら実際の位置に合わせる
const sliderGuard = createSliderGuard({ write: k => { $('slider').value = String(k); } });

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
  switch (ev.type) {
    case 'seek-result': {
      const r = ev.result;
      log.add(seekEntry(r));
      if (r.outcome !== 'superseded') showResult(r);
      break;
    }
    case 'position': if (!checkRunning) showPosition(ev.frameIndex); break;
    case 'state': showState(ev.state); break;
    case 'play-record': {
      const p = ev.record;
      log.add({ type: 'play', ...p });
      $('playSummary').textContent = '受け取ったコマ ' + p.framesReceived + ' 枚（時刻表と一致 ' + p.framesMatched + '）、飛んだコマ ' + p.framesSkipped + ' 枚、時間 ' + (p.durationMs / 1000).toFixed(2) + ' 秒、コマ ' + p.startFrameIndex + ' → ' + p.endFrameIndex + '（止めた理由: ' + stopReason(p.stopReason) + '）';
      break;
    }
    case 'hidden': log.add({ type: 'hidden' }); setState('ページが隠れたため、止めました（自動では再開しません）。'); break;
    case 'opened': log.add({ type: 'opened', summary: ev.summary, warnings: ev.warnings.map((/** @type {any} */ w) => w.code) }); break;
    case 'open-failed': log.add({ type: 'open-failed', code: ev.result.code, stage: ev.result.stage, videoAttached: ev.result.videoAttached }); break;
    case 'closed': log.add({ type: 'closed', cleanup: ev.cleanup, resources: ev.resources }); showResources(); break;
    case 'closed-after-error':
      log.add({ type: 'closed-after-error', code: ev.code, cleanup: ev.cleanup });
      showReason(ev.message + (ev.cleanup && !ev.cleanup.confirmed ? ' ' + cleanupMessage() : ''));
      detach();
      break;
    default: break;
  }
}

/** @param {string} r */
function stopReason(r) {
  if (r === 'user') return '停止ボタン';
  if (r === 'end') return '最後まで再生';
  if (r === 'seek') return '移動の依頼';
  if (r === 'hidden') return 'ページが隠れた';
  if (r === 'external-pause') return 'ブラウザーが止めた';
  if (r.startsWith('play-failed')) return '再生を始められなかった（' + r.slice(12) + '）';
  return r;
}
const cleanupMessage = () => '前の動画の片付けを確認できませんでした。新しい動画は開きません。ページを再読み込みしてください。';

/** @param {string} t */
function setState(t) { $('state').textContent = t; }
/** @param {string|null} t */
function showReason(t) { const el = $('reason'); el.hidden = !t; el.textContent = t || ''; }

/** @param {number} k */
function frameText(k) {
  if (!controller || k === null || k === undefined || k < 0) return '-';
  return 'コマ ' + k + '（' + (controller.timeline.frameIndexToProjectTimeUs(k) / 1e6).toFixed(6) + ' 秒）';
}
/** @param {number} k */
function showPosition(k) {
  $('posText').textContent = frameText(k);
  sliderGuard.show(k);
}
/** @param {any} st */
function showState(st) {
  const a = st.activity === 'playing' ? '再生中' : st.activity === 'starting' ? '再生を開始中' : st.activity === 'seeking' ? '移動中' : st.activity === 'stopping' ? '停止中' : '止まっている';
  $('opText').textContent = a + (st.ended ? '（最後まで再生した）' : '') + (st.pendingRequest ? '・次の移動を待っている' : '') + (st.rvfcSupported ? '' : '・コマの通知（rVFC）が使えない');
  if (st.activity !== 'playing' && !checkRunning) showPosition(st.positionFrameIndex);
  updateButtons();
}
/** @param {any} r */
function showResult(r) {
  $('reqText').textContent = frameText(r.frameIndex) + (r.clamped ? '（範囲外の時刻を直した: ' + r.clamped + '）' : '') + (r.kind === 'initial' ? '（読み込み直後）' : '');
  $('actText').textContent = r.matchedFrameIndex !== null ? frameText(r.matchedFrameIndex) + '（mediaTime ' + r.mediaTimeSec + ' 秒・差 ' + r.diffUs + ' µs）'
    : r.mediaTimeSec !== null ? '時刻表と合わない（mediaTime ' + r.mediaTimeSec + ' 秒・最も近いコマ ' + r.nearestSourceFrameIndex + ' との差 ' + r.diffUs + ' µs）' : '-';
  const c = r.classification ? CLS_LABEL[r.classification] : '-';
  const o = OUTCOME_LABEL[r.outcome] || '';
  const el = $('clsText');
  el.textContent = c + (o ? '・' + o : '');
  el.className = r.classification === 'exact' ? 'cls-exact' : r.classification ? 'cls-bad' : '';
  showResources();
}
function showResources() {
  const c = host.getResourceCounts();
  $('resText').textContent = '残っている資源: Object URL ' + c.objectUrls + '・イベント ' + c.listeners + '・タイマー ' + c.timers + '・コマの通知 ' + c.frameCallbacks + (host.isCleanupFailed() ? '（片付けを確認できなかった）' : '')
    + (pendingDownloads > 0 ? '（「JSONを保存」のダウンロード用の Object URL は、保存の確認に時間がかかっても無効にならないよう、最大 ' + (PREVIEW_TIMING.SAVE_URL_REVOKE_MS / 1000) + ' 秒残ります。この数に一時的に入ります）' : '');
}

function device() { const el = /** @type {any} */ (document.querySelector('input[name=device]:checked')); return el ? el.value : null; }

function updateButtons() {
  const st = controller ? controller.getState() : null;
  const ready = !!st && st.phase === 'ready';
  const playing = !!st && (st.activity === 'playing' || st.activity === 'starting');
  const manual = ready && !checkRunning;
  $('fileInput').disabled = !device() || busyOpening || checkRunning || host.isCleanupFailed();
  $('fileLabel').classList.toggle('disabled', $('fileInput').disabled);
  $('closeBtn').disabled = !controller || checkRunning;
  $('playBtn').disabled = !manual || playing;
  $('pauseBtn').disabled = !ready || !playing;
  for (const id of ['prevBtn', 'nextBtn', 'frameInput', 'goBtn', 'slider']) $(id).disabled = !manual;
  if (!manual) sliderGuard.reset(); // 操作できない間は、触っている状態を持ち越さない
  $('checkBtn').disabled = !manual || playing;
  $('checkStopBtn').disabled = !checkRunning;
}

function detach() {
  controller = null; media = null;
  for (const id of ['posText', 'reqText', 'actText', 'clsText', 'opText']) $(id).textContent = '-';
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
  const last = controller.timeline.lastFrameIndex;
  $('slider').max = String(last);
  $('frameInput').max = String(last);
  $('colorWarning').hidden = r.source.warnings.length === 0;
  $('colorWarning').textContent = r.source.warnings.map((/** @type {any} */ w) => w.message).join(' ');
  $('audioNote').hidden = false;
  $('audioNote').textContent = '音声は省いています（音は出しません）。この動画の音声トラック: ' + r.source.omittedAudioTrackCount + ' 本。';
  setState('表示しました: ' + media.width + '×' + media.height + '・' + media.frameRate.num + '/' + media.frameRate.den + ' fps・コマ 0〜' + last + '（' + DEVICE_LABEL[device() || ''] + '）');
  showResult(r.firstFrame);
  showState(controller.getState());
}

async function onClose() {
  if (!controller) return;
  setState('閉じています…');
  const c = await host.close();
  detach();
  setState(c.confirmed ? '閉じました。' : '閉じましたが、片付けを確認できませんでした。');
  if (!c.confirmed) showReason(cleanupMessage());
}

/** @param {number} k */
function seekFrame(k) {
  if (!controller) return;
  // 最後より後の番号はそのまま渡す（部品が最後のコマに直し、直したことを結果に残す）。負の番号は 0
  const kk = Math.max(0, Math.min(1e9, Math.trunc(k)));
  void controller.seekToFrame(kk);
}

async function onCheck() {
  if (!controller || checkRunning) return;
  checkRunning = true; checkStopRequested = false;
  updateButtons();
  const tbody = $('checkTable').querySelector('tbody');
  tbody.replaceChildren();
  log.add({ type: 'fixed-check-start', frames: FIXED_CHECK_FRAMES });
  const s = await runFixedCheck(controller, { shouldStop: () => checkStopRequested, onProgress: renderCheck });
  lastFixedCheck = s;
  log.add({ type: 'fixed-check-end', matched: s.matched, inRange: s.inRange, run: s.run, stopped: s.stopped, completed: s.completed });
  checkRunning = false;
  renderCheck(s);
  updateButtons();
}
/** @param {any} s */
function renderCheck(s) {
  const tbody = $('checkTable').querySelector('tbody');
  tbody.replaceChildren(...s.items.map((/** @type {any} */ it) => {
    const tr = document.createElement('tr');
    const r = it.result;
    const cells = [String(it.position), String(it.frameIndex),
      it.status === 'out-of-range' ? '（動画の長さに無いので飛ばした）' : r ? (r.matchedFrameIndex !== null ? String(r.matchedFrameIndex) : '-') : '',
      r ? (r.classification ? CLS_LABEL[r.classification] : '-') : '',
      r ? (OUTCOME_LABEL[r.outcome] || '') : (it.status === 'not-run' && s.stopped ? '行っていない' : '')];
    for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
    if (r && r.classification) tr.className = r.classification === 'exact' ? 'cls-exact' : 'cls-bad';
    return tr;
  }));
  const stop = s.stopped ? '（' + (s.stopped.reason === 'user-stop' ? '途中で止めました' : s.stopped.reason === 'interrupted' ? 'ページが隠れたため中断しました' : '判定できない結果・エラーのため ' + s.stopped.atPosition + ' か所目で止めました') + '）' : '';
  $('checkSummary').textContent = s.inRange + ' か所中 ' + s.matched + ' か所が一致' + (s.matchedSkipped ? '（うち ' + s.matchedSkipped + ' か所はシークを省略）' : '') + '・実行 ' + s.run + ' か所' + stop;
}

function report() {
  return buildReport({
    device: device(),
    browser: {
      userAgent: navigator.userAgent, platform: navigator.platform, language: navigator.language,
      devicePixelRatio: window.devicePixelRatio, maxTouchPoints: navigator.maxTouchPoints,
      rvfc: typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype
    },
    media, log, fixedCheck: lastFixedCheck, resources: host.getResourceCounts(), createdAt: new Date().toISOString()
  });
}
function onSave() {
  const text = JSON.stringify(report(), null, 2);
  startJsonDownload({
    text, filename: 'vs01c-preview-check-' + (device() || 'unknown') + '.json', resources: host.resources,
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
/** 前後1コマ: 基準は「待っている依頼のコマ、なければ今の位置」（連打で押した分も数える）。端では何もしない。 @param {number} delta */
function stepFrame(delta) {
  if (!controller) return;
  const k = stepTargetFrame(controller.getState(), delta, controller.timeline.lastFrameIndex);
  if (k !== null) seekFrame(k);
}
$('prevBtn').addEventListener('click', () => stepFrame(-1));
$('nextBtn').addEventListener('click', () => stepFrame(+1));
$('goBtn').addEventListener('click', () => { const k = Number($('frameInput').value); if (Number.isFinite(k)) seekFrame(k); });
$('slider').addEventListener('input', () => seekFrame(Number($('slider').value)));
// 触っている間（指・マウス・キーボード）は値を書き換えない。離したら、頼んだ最後のコマに合わせる（実際の位置は状態の通知で追いつく）
const sliderRelease = (/** @type {'pointer'|'key'} */ kind) => {
  const st = controller ? controller.getState() : null;
  sliderGuard.release(kind, st ? st.targetFrameIndex : 0);
  if (st) $('posText').textContent = frameText(st.positionFrameIndex);
};
$('slider').addEventListener('pointerdown', () => sliderGuard.hold('pointer'));
for (const ev of ['pointerup', 'pointercancel', 'change']) $('slider').addEventListener(ev, () => sliderRelease('pointer'));
$('slider').addEventListener('keydown', () => sliderGuard.hold('key'));
for (const ev of ['keyup', 'blur']) $('slider').addEventListener(ev, () => { sliderRelease('key'); if (ev === 'blur') sliderRelease('pointer'); });
$('checkBtn').addEventListener('click', onCheck);
$('checkStopBtn').addEventListener('click', () => { checkStopRequested = true; $('checkStopBtn').disabled = true; });
$('saveBtn').addEventListener('click', onSave);
$('copyBtn').addEventListener('click', onCopy);
window.addEventListener('pagehide', () => { void host.close(); });

$('moduleStatus').textContent = '部品を読み込みました（' + PREVIEW_VERSION + '）。';
updateButtons();
showResources();
