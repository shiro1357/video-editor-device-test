// 再生の確認ページ（VS-02b）の画面。表示は textContent だけ（HTML として挿入しない）。外部へ接続しない。
// 動画は保存庫（OPFS）から取り出し、この端末の中だけで処理する。記録（JSON）は許可リスト方式（report.js）。
import { createMediaStore, createOpfsBackend, opfsSupport } from '../media-store/index.js';
import { createPlaybackEngine, inspectSource, loadMediabunny, playlistFromPieces, PlaybackError } from '../playback/index.js';
import { startJsonDownload } from '../preview/save-json.js';
import { PLAYBACK_CHECK_VERSION } from './version.js';
import { buildPlaybackReport, JUNCTION_JUDGMENTS, SAME_SOURCE_PIECES_US, secondsToUs, usText } from './report.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const t0 = performance.now();
const atMs = () => Math.round(performance.now() - t0);
const mediaStore = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage });
const JUDGE_LABEL = { smooth: 'なめらか', dropout: '途切れた', overlap: '重なった・二重に聞こえた', unknown: '分からない' };
const STATE_LABEL = { idle: '準備前', loading: '準備中…', paused: '止まっている', playing: '再生中', ended: '最後まで再生した', error: 'エラーで止まった' };

/** @type {any} */ let mb = null;
/** @type {ReturnType<typeof createPlaybackEngine>|null} */ let engine = null;
/** @type {any[]} */ let rows = [];
/** @type {any[]} */ let clipsForReport = [];
/** @type {any} */ let lastStats = null;
/** @type {any} */ let resourcesAfterDestroy = null;
/** @type {any[]} */ const visibility = [];
/** @type {any[]} */ const notes = [];
/** @type {Map<number, string>} */ const junctionJudge = new Map();
let busy = false, sliderDragging = false, timeLoop = 0;

const device = () => { const r = document.querySelector('input[name="device"]:checked'); return r ? r.value : null; };
const syncJudge = () => { const r = document.querySelector('input[name="sync"]:checked'); return r ? r.value : null; };
/** @param {string} code @param {string} message */
const note = (code, message) => { notes.push({ code, message, atMs: atMs() }); };

function setReason(/** @type {string|null} */ msg) { $('reason').hidden = !msg; $('reason').textContent = msg || ''; }

// ---- 保存庫の一覧 ----
async function refreshList() {
  const box = $('storeList');
  box.replaceChildren();
  rows = [];
  const add = (/** @type {string} */ text) => { const li = document.createElement('li'); li.className = 'store-item'; const p = document.createElement('span'); p.textContent = text; li.append(p); box.append(li); return li; };
  if (!opfsSupport().getDirectory) { add('このブラウザーでは保存庫（OPFS）が使えません。'); updateButtons(); return; }
  let list;
  try { list = await mediaStore.list(); } catch (_) { add('保存庫の一覧を読めませんでした。'); updateButtons(); return; }
  if (list.length === 0) { add('保存庫に動画がありません。media-store-probe.html で取り込んでください。'); updateButtons(); return; }
  list.forEach((/** @type {any} */ e, /** @type {number} */ i) => {
    const li = document.createElement('li'); li.className = 'store-item';
    const lab = document.createElement('label'); lab.className = 'choice';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.addEventListener('change', updateButtons);
    const name = document.createElement('span'); name.textContent = '動画 ' + (i + 1) + '（' + (e.size / 1048576).toFixed(1) + ' MB）';
    lab.append(cb, name);
    const mk = (/** @type {string} */ label, /** @type {string} */ value) => { const l = document.createElement('label'); const s = document.createElement('span'); s.textContent = label + ' '; const inp = document.createElement('input'); inp.type = 'text'; inp.inputMode = 'decimal'; inp.value = value; l.append(s, inp); return { l, inp }; };
    const a = mk('開始（秒）', '0'), b = mk('終わり（秒）', '5');
    li.append(lab, a.l, b.l);
    box.append(li);
    rows.push({ id: e.id, number: i + 1, size: e.size, cb, startInp: a.inp, endInp: b.inp });
  });
  updateButtons();
}

const checked = () => rows.filter(r => r.cb.checked);

function updateButtons() {
  const st = engine ? engine.getState() : 'idle';
  const loaded = !!engine && !!engine.getPlaylist() && st !== 'error';
  const n = checked().length;
  $('prepareBtn').disabled = busy || !mb || n < 2 || n > 5;
  $('sameBtn').disabled = busy || !mb || n < 1;
  $('playBtn').disabled = busy || !loaded || st === 'playing' || st === 'loading';
  $('pauseBtn').disabled = busy || !loaded || (st !== 'playing' && st !== 'loading');
  for (const id of ['backBtn', 'fwdBtn', 'nextJunctionBtn']) $(id).disabled = busy || !loaded;
  $('slider').disabled = busy || !loaded;
  $('destroyBtn').disabled = busy || !engine;
}

// ---- 準備（再生リストを作って読み込む） ----
/** @param {'multi'|'same'} mode */
async function prepare(mode) {
  if (busy) return;
  busy = true; updateButtons(); setReason(null);
  $('prepareStatus').textContent = '準備中…（動画を調べています）';
  try {
    if (engine) { await engine.destroy(); engine = null; }
    const sel = mode === 'same' ? checked().slice(0, 1) : checked();
    /** @type {{row: any, file: Blob, info: any}[]} */
    const srcs = [];
    for (const row of sel) {
      const { file } = await mediaStore.open(row.id);
      const info = await inspectSource(mb, file); // H.264 以外はここで断る（解読を始める前）
      srcs.push({ row, file, info });
    }
    /** @type {any[]} */
    const pieces = [];
    if (mode === 'same') {
      const s = srcs[0];
      if (!(s.info.video.durationSec >= 25)) throw new PlaybackError('INPUT_INVALID', 'この並びには 25 秒以上の動画が要ります（この動画は ' + s.info.video.durationSec.toFixed(1) + ' 秒）');
      SAME_SOURCE_PIECES_US.forEach(([a, b], i) => pieces.push({ clipId: 'clip-' + (i + 1), sourceKey: s.row.id, sourceInUs: a, sourceOutUs: b, sourceIndex: 0 }));
    } else {
      srcs.forEach((s, i) => {
        const a = secondsToUs(s.row.startInp.value), b = secondsToUs(s.row.endInp.value);
        if (a === null || b === null || !(a < b)) throw new PlaybackError('INPUT_INVALID', '動画 ' + s.row.number + ' の「開始」「終わり」は 0 以上の秒で、開始 < 終わり にしてください');
        if (b > Math.floor(s.info.video.durationSec * 1e6)) throw new PlaybackError('INPUT_INVALID', '動画 ' + s.row.number + ' の「終わり」が動画の長さ（' + s.info.video.durationSec.toFixed(3) + ' 秒）を超えています');
        pieces.push({ clipId: 'clip-' + (i + 1), sourceKey: s.row.id, sourceInUs: a, sourceOutUs: b, sourceIndex: i });
      });
    }
    const first = srcs[0].info.video;
    const playlist = playlistFromPieces({
      frameRate: { num: 30, den: 1 }, width: first.displayWidth, height: first.displayHeight, audioSampleRate: 48000,
      pieces: pieces.map(p => ({ clipId: p.clipId, sourceKey: p.sourceKey, sourceInUs: p.sourceInUs, sourceOutUs: p.sourceOutUs }))
    });
    clipsForReport = playlist.clips.map((c, i) => ({ ...c, sourceKey: undefined, sourceIndex: pieces[i].sourceIndex }));
    const files = new Map(srcs.map(s => [s.row.id, s.file]));
    engine = createPlaybackEngine({ canvas: $('screen'), openSource: async key => /** @type {Blob} */ (files.get(key)), options: { mediabunny: mb } });
    engine.setListener(onEngineEvent);
    resourcesAfterDestroy = null;
    junctionJudge.clear();
    await engine.load(playlist);
    $('slider').max = String(Math.floor(playlist.durationUs / 1000));
    buildJudgeUi(playlist.clips.length - 1);
    $('prepareStatus').textContent = '準備できました: ' + playlist.clips.length + ' クリップ・全体 ' + usText(playlist.durationUs) + '。「再生」を押してください。';
    note('PREPARED', mode + ' ' + playlist.clips.length + ' clips');
  } catch (e) {
    const code = e && typeof e === 'object' && 'code' in e ? String(/** @type {any} */ (e).code) : 'ERROR';
    const msg = e instanceof Error ? e.message : String(e);
    $('prepareStatus').textContent = '準備できませんでした。';
    setReason(code === 'NOT_H264' ? 'H.264 以外の動画は再生しません（' + msg + '）。' : msg + '（' + code + '）');
    note('PREPARE_FAILED', code + ' ' + msg);
  } finally { busy = false; updateButtons(); showTime(); }
}

// ---- 判定の欄 ----
function buildJudgeUi(/** @type {number} */ n) {
  const box = $('junctionJudge');
  box.replaceChildren();
  if (n <= 0) { const p = document.createElement('p'); p.textContent = 'つなぎ目がありません。'; box.append(p); return; }
  for (let i = 1; i <= n; i++) {
    const div = document.createElement('div'); div.className = 'judge-row';
    const h = document.createElement('h3'); h.textContent = 'つなぎ目 ' + i + '（クリップ ' + i + ' → ' + (i + 1) + '）の聞こえ方'; div.append(h);
    const ch = document.createElement('div'); ch.className = 'choices';
    for (const v of JUNCTION_JUDGMENTS) {
      const l = document.createElement('label'); l.className = 'choice';
      const r = document.createElement('input'); r.type = 'radio'; r.name = 'junction-' + i; r.value = v;
      r.addEventListener('change', () => junctionJudge.set(i, v));
      const s = document.createElement('span'); s.textContent = /** @type {any} */ (JUDGE_LABEL)[v];
      l.append(r, s); ch.append(l);
    }
    div.append(ch); box.append(div);
  }
}

// ---- 再生の操作 ----
function onEngineEvent(/** @type {any} */ ev) {
  if (ev.type === 'junction') $('junctionText').textContent = 'つなぎ目 ' + ev.index + ' を通過（' + usText(ev.boundaryUs) + '）';
  if (ev.type === 'error') setReason('再生中にエラー: ' + ev.message + '（' + ev.code + '）');
  if (ev.type === 'state' && ev.reason === 'interrupted') note('INTERRUPTED', '音の出力が中断された（一時停止として扱った）');
  updateButtons(); showTime();
  if (ev.type === 'state' && ev.state === 'playing') startTimeLoop();
}

function showTime() {
  const st = engine ? engine.getState() : 'idle';
  $('stateText').textContent = /** @type {any} */ (STATE_LABEL)[st] || st;
  if (!engine || !engine.getPlaylist()) return;
  const t = engine.getTimeUs();
  const pl = /** @type {any} */ (engine.getPlaylist());
  const i = pl.clips.findIndex((/** @type {any} */ c) => c.timelineStartUs <= t && t < c.timelineEndUs);
  $('timeText').textContent = usText(t) + ' / ' + usText(pl.durationUs);
  $('clipText').textContent = i >= 0 ? 'クリップ ' + (i + 1) + ' / ' + pl.clips.length : (t >= pl.durationUs ? '最後' : '隙間');
  if (!sliderDragging) $('slider').value = String(Math.floor(t / 1000));
}

function startTimeLoop() {
  if (timeLoop) return;
  const loop = () => { timeLoop = 0; showTime(); if (engine && engine.getState() === 'playing') timeLoop = requestAnimationFrame(loop); };
  timeLoop = requestAnimationFrame(loop);
}

function onPlay() {
  if (!engine) return;
  // engine.play() は、この（ボタンを押した）処理の中で、await の前に AudioContext を作る・再開する。
  engine.play().catch(e => setReason(String(e && e.message))).finally(() => { updateButtons(); showTime(); });
  updateButtons();
}
function onPause() { if (engine) void engine.pause().finally(() => { updateButtons(); showTime(); }); }
/** @param {number} tUs */
async function seekTo(tUs) {
  if (!engine) return;
  try { await engine.seek(tUs); } catch (e) { setReason(String(e && /** @type {any} */ (e).message)); }
  updateButtons(); showTime();
}
function nextJunctionTarget() {
  if (!engine || !engine.getPlaylist()) return null;
  const pl = /** @type {any} */ (engine.getPlaylist());
  const t = engine.getTimeUs();
  const next = pl.clips.slice(1).find((/** @type {any} */ c) => c.timelineStartUs - 2000000 > t + 100000) || pl.clips[1];
  return next ? Math.max(0, next.timelineStartUs - 2000000) : null;
}

// ---- 記録 ----
function report() {
  if (engine) lastStats = engine.getStats();
  return buildPlaybackReport({
    device: device(), userAgent: navigator.userAgent, pageVersion: PLAYBACK_CHECK_VERSION, createdAt: new Date().toISOString(),
    clips: clipsForReport, stats: lastStats || {}, visibility,
    judgments: { junctions: [...junctionJudge].map(([index, value]) => ({ index, value })), sync: syncJudge() },
    resourcesAfterDestroy, notes
  });
}
const downloadResources = { createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) };
function onSave() {
  const text = JSON.stringify(report(), null, 2);
  startJsonDownload({
    text, filename: 'vs02b-playback-check-' + (device() || 'unknown') + '.json', resources: /** @type {any} */ (downloadResources),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
}
async function onCopy() {
  const text = JSON.stringify(report(), null, 2);
  try { await navigator.clipboard.writeText(text); $('copyStatus').textContent = 'コピーしました。'; } catch (_) {
    const ta = $('copyArea'); ta.hidden = false; ta.value = text; ta.focus(); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
    $('copyStatus').textContent = ok ? 'コピーしました。' : '自動でコピーできませんでした。下の欄を選んでコピーしてください。';
  }
}
async function onDestroy() {
  if (!engine || busy) return;
  busy = true; updateButtons();
  try {
    lastStats = engine.getStats();
    await engine.destroy();
    resourcesAfterDestroy = engine.getResources();
    $('resourceText').textContent = '片付けました: 音のノード ' + resourcesAfterDestroy.audioNodes + '・コマ ' + resourcesAfterDestroy.framesHeld + '・読み手 ' + resourcesAfterDestroy.readers + '・開いた動画 ' + resourcesAfterDestroy.inputs + '・AudioContext ' + resourcesAfterDestroy.audioContext;
    engine = null;
  } finally { busy = false; updateButtons(); showTime(); }
}

// ---- つなぐ ----
document.addEventListener('visibilitychange', () => { visibility.push({ state: document.visibilityState, atMs: atMs() }); });
$('refreshBtn').addEventListener('click', () => void refreshList());
$('prepareBtn').addEventListener('click', () => void prepare('multi'));
$('sameBtn').addEventListener('click', () => void prepare('same'));
$('playBtn').addEventListener('click', onPlay);
$('pauseBtn').addEventListener('click', onPause);
$('backBtn').addEventListener('click', () => { if (engine) void seekTo(engine.getTimeUs() - 1000000); });
$('fwdBtn').addEventListener('click', () => { if (engine) void seekTo(engine.getTimeUs() + 1000000); });
$('nextJunctionBtn').addEventListener('click', () => { const t = nextJunctionTarget(); if (t !== null) void seekTo(t); });
$('slider').addEventListener('input', () => { sliderDragging = true; $('timeText').textContent = usText(Number($('slider').value) * 1000); });
$('slider').addEventListener('change', () => { sliderDragging = false; void seekTo(Number($('slider').value) * 1000); });
$('saveBtn').addEventListener('click', onSave);
$('copyBtn').addEventListener('click', () => void onCopy());
$('destroyBtn').addEventListener('click', () => void onDestroy());

// 試験（headless Chromium）用の窓口。画面の操作と同じことしかしない。
/** @type {any} */ (window).__pbPage = { report, getEngine: () => engine, refreshList, prepare, seekTo, rowSizes: () => rows.map(r => r.size) };

(async () => {
  try { mb = await loadMediabunny(); $('moduleStatus').textContent = '部品を読み込みました（' + PLAYBACK_CHECK_VERSION + '）。'; } catch (_) { $('moduleStatus').textContent = '部品（Mediabunny）を読み込めませんでした。'; }
  await refreshList();
})();
