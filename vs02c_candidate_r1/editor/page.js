// 編集画面（VS-02c）の画面の処理。部品をつなぐだけ: 保存庫 → 素材 → 編集（session）→ 再生（engine・seek-queue）・タイムライン（bridge）・帯（clip-strip）。
// 表示は textContent だけ。外部へ接続しない。編集データは保存しない（ページを閉じると消える）。
// 流れ: 命令 → session が編集データを変える → show(frame) がタイムライン（長さ・境目・位置）と映像（再生リスト）をまとめて合わせる。
import { createMediaStore, createOpfsBackend, opfsSupport } from '../media-store/index.js';
import { createPlaybackEngine, inspectSource, loadMediabunny, projectToPlaylist } from '../playback/index.js';
import { startJsonDownload } from '../preview/save-json.js';
import { buildInitialProject, createMaterials, frameRateNote } from './materials.js';
import { createEditorSession } from './session.js';
import { createSeekQueue } from './seek-queue.js';
import { createRippleSetting } from './settings.js';
import { createTimelineBridge } from './timeline-bridge.js';
import { createClipStrip, secondsText } from './clip-strip.js';
import { frameForPlayback, seekUsForFrame } from './frames.js';
import { codeOf, messageFor } from './messages.js';
import { buildEditorReport } from './report.js';
import { EDITOR_VERSION } from './version.js';

/** 1 回に選べる本数（指示書は 2〜5 本。1 本でも始められる）。 */
const MAX_PICKS = 5;
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const frameEl = /** @type {HTMLIFrameElement} */ ($('timelineFrame'));
const newId = () => crypto.randomUUID();
const mediaStore = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage });
const ripple = createRippleSetting(() => window.localStorage);
const materials = createMaterials({ store: mediaStore, inspect: async file => inspectSource(await loadMediabunny(), file), newId });

/** 開いている編集（部品一式）。 @type {{session: any, engine: any, queue: any, bridge: any, strip: any, raf: number, list: any[]}|null} */
let ed = null;
/** 再生を頼まれていて、映像の準備を待っている */
let wantPlay = false;
/** 再生中（engine の知らせで変わる） */
let playing = false;
/** 再生を止めている途中。終わるまでシークを始めない @type {Promise<any>} */
let stopping = Promise.resolve();
/** @type {{id: string, number: number, text: string}[]} */
let rows = [];
/** @type {{id: string, number: number}[]} */
let picks = [];
let busy = false, confirming = false;
/** @type {any} */ let last = null; // 片付けた後の記録のもと
/** @type {Record<string, number>} */ const openFailures = {};
/** @type {any} */ let trimPlan = null;

/** @param {any} el @param {string} v */
const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };
/** @param {string|null} text */
const say = text => setText($('message'), text || '');

// ---- 表示 ----
let uiKey = '';
function refresh() {
  const s = ed && ed.session;
  const frame = ed ? ed.bridge.getFrame() : 0;
  const sel = s ? s.selected() : null;
  const key = [!!ed, busy, playing, wantPlay, frame, ripple.get(), sel && sel.id, picks.length, confirming, trimPlan && trimPlan.deltaUs].join('|');
  if (key === uiKey && s && lastProject === s.project) return;
  uiKey = key; lastProject = s ? s.project : null;
  /** @type {any} */
  const p = s ? s.problems(frame) : null;
  const on = (/** @type {string} */ id, /** @type {string} */ k) => { $(id).disabled = !p || p[k] !== null; };
  on('playBtn', 'play'); on('undoBtn', 'undo'); on('redoBtn', 'redo'); on('splitBtn', 'split'); on('deleteBtn', 'delete'); on('prevBtn', 'movePrev'); on('nextBtn', 'moveNext');
  setText($('playBtn'), playing || wantPlay ? '一時停止' : '再生');
  $('startBtn').disabled = busy || picks.length === 0;
  $('appendBtn').disabled = busy || picks.length === 0 || !ed;
  $('clearPickBtn').disabled = busy || picks.length === 0;
  $('refreshBtn').disabled = busy;
  $('closeBtn').disabled = busy || !ed;
  for (const b of document.querySelectorAll('.pick')) /** @type {any} */ (b).disabled = busy || picks.length >= MAX_PICKS;
  setText($('startBtn'), confirming ? '今の編集を消して始める' : 'この動画で始める');
  $('confirmText').hidden = !confirming;
  setText($('confirmText'), confirming ? '今の編集の内容は消えます（まだ保存できません）。よければ、もう一度押してください。' : '');
  setText($('pickText'), picks.length ? '並べる順: ' + picks.map(x => '動画 ' + x.number).join(' → ') : 'まだ選んでいません。');
  const empty = !!s && s.clips.length === 0;
  $('screenText').hidden = !!s && !empty;
  setText($('screenText'), empty ? 'クリップがありません（「元に戻す」で戻せます）' : '下の「素材」で動画を選んで「この動画で始める」を押してください。');
  // 選んでいるクリップの長さ・元の動画の位置（長さ調整の途中なら、その値）
  if (trimPlan) {
    const c = trimPlan.clip;
    setText($('infoText'), '長さ ' + secondsText(c.sourceOutUs - c.sourceInUs) + '・元の動画の位置 ' + secondsText(c.sourceInUs) + ' 〜 ' + secondsText(c.sourceOutUs));
  } else if (sel) {
    setText($('infoText'), '選択 ' + (s.clips.indexOf(sel) + 1) + '・長さ ' + secondsText(sel.sourceOutUs - sel.sourceInUs) + '・元の動画の位置 ' + secondsText(sel.sourceInUs) + ' 〜 ' + secondsText(sel.sourceOutUs));
  } else setText($('infoText'), s && !empty ? 'クリップ ' + s.clips.length + ' 個・全体 ' + secondsText(s.durationUs) : 'クリップがありません。');
  let hint = '';
  if (trimPlan) hint = trimPlan.limit ? messageFor('TRIM_LIMIT') : '指を離すと決まります。';
  else if (s && !empty) {
    if (!sel) hint = '帯のクリップをタップすると選べます。';
    else if (p.movePrev === 'REORDER_NEEDS_RIPPLE') hint = messageFor('REORDER_NEEDS_RIPPLE');
    else if (p.split === 'NO_CLIP_AT_PLAYHEAD' || p.split === 'ZERO_LENGTH') hint = messageFor(p.split);
  }
  setText($('hintText'), hint);
}
/** @type {any} */ let lastProject = null;

// ---- 再生 ----
/** コマ → シークの時刻。 @param {number} frame */
const seekUs = frame => { const s = /** @type {any} */ (ed).session; return seekUsForFrame(s.clips, frame, s.frameRate, s.durationUs); };
const showFrame = (/** @type {number} */ frame) => { if (ed && ed.session.clips.length) ed.queue.seek(seekUs(frame)); };

/** 止める。snap: 止まった位置のコマに、タイムラインと映像を合わせる（触って止めたときは、タイムラインの方に合わせるので不要）。 @param {boolean} snap */
function stopPlayback(snap) {
  wantPlay = false;
  if (!ed) return;
  const st = ed.engine.getState();
  if (!playing && !startingPlay) return;
  if (st === 'playing' || startingPlay) { startingPlay = false; stopping = ed.engine.pause(); }
  playing = false;
  if (snap) snapToEngine();
}
let startingPlay = false;
function snapToEngine() {
  if (!ed) return;
  const s = ed.session, f = frameForPlayback(ed.engine.getTimeUs(), s.frameRate, s.frameCount);
  ed.bridge.follow(f);
  if (!ed.bridge.isInteracting()) showFrame(ed.bridge.getFrame());
}

/** 押した操作の中で呼ぶ（音の準備は、押した瞬間に始めないと許されないため）。 */
function startPlay() {
  if (!ed) return;
  wantPlay = false; startingPlay = true;
  ed.queue.invalidate();
  const { engine } = ed;
  engine.play().then(() => { startingPlay = false; refresh(); }, (/** @type {unknown} */ e) => { startingPlay = false; say(messageFor(codeOf(e))); refresh(); });
}
function onPlayButton() {
  if (!ed) return;
  if (playing || startingPlay || wantPlay) { stopPlayback(true); refresh(); return; }
  const { session, queue, bridge, engine } = ed;
  if (!session.clips.length) return;
  if (!bridge.halt()) { refuse('TOUCHING'); return; }
  say(null);
  const frame = bridge.getFrame();
  if (queue.isBroken()) loadPlaylist(frame); // 前の差し替えに失敗していたら、押したときに 1 回だけやり直す
  else if (frame === session.frameCount - 1 && session.frameCount > 1 && engine.getState() !== 'ended') { bridge.follow(0); showFrame(0); } // 最後のコマからは頭から
  else if (engine.getState() !== 'ended') showFrame(frame);
  if (queue.isBusy()) wantPlay = true; else startPlay();
  refresh();
}

/** @param {any} ev */
function onEngineEvent(ev) {
  if (!ed) return;
  if (ev.type === 'state') {
    if (ev.state === 'playing') { playing = true; startingPlay = false; }
    else if (playing && ev.state === 'ended') { playing = false; ed.bridge.follow(ed.session.frameCount - 1); }
    else if (playing && ev.reason === 'interrupted') { playing = false; say(messageFor('INTERRUPTED')); setTimeout(() => { if (!playing && !startingPlay) snapToEngine(); }, 200); } // engine が自分で止めた後片付け（読み手を閉じる）と重ならないよう、少し待つ
    else if (playing && (ev.state === 'error' || ev.state === 'paused')) playing = false;
    else if (ev.reason === 'audio-context-not-running') { startingPlay = false; say(messageFor('AUDIO_NOT_RUNNING')); }
  } else if (ev.type === 'error') say(messageFor(ev.code));
  refresh();
}

// ---- 編集データ → タイムライン・映像 ----
/** @param {number} frame */
function loadPlaylist(frame) {
  if (!ed || !ed.session.clips.length) return; // クリップが無い間は、映像の部品はそのまま（黒い表示で隠す）
  ed.queue.setPlaylist(projectToPlaylist(ed.session.project, { sourceKeyOf: a => a.storageRef }), seekUs(frame));
}
/** 編集のあと: 長さ・境目・位置・映像をまとめて合わせる。 @param {number} frame */
function show(frame) {
  if (!ed) return;
  const s = ed.session;
  ed.bridge.configure({ frameCount: s.frameCount, frameRate: s.frameRate, cuts: s.cuts, frame });
  loadPlaylist(frame);
  refresh();
}
/** @param {string} code */
function refuse(code) { if (ed) ed.session.countRefusal(code); say(messageFor(code)); refresh(); }

/** 編集の操作 1 回。 @param {(session: any, frame: number) => any} fn */
function command(fn) {
  if (!ed) return false;
  if (ed.strip.isTrimming() || !ed.bridge.halt()) { refuse('TOUCHING'); return false; }
  stopPlayback(true);
  say(null);
  const r = fn(ed.session, ed.bridge.getFrame());
  if (!r.ok) { say(messageFor(r.code)); refresh(); return false; }
  show(r.frame);
  return true;
}

// ---- 開く・片付ける ----
/** @returns {any} */
const timelineWindow = () => { try { const w = /** @type {any} */ (frameEl.contentWindow); return w && w.timelineApi ? w : null; } catch (_) { return null; } };
const timelineReady = new Promise(resolve => {
  const ok = () => { if (timelineWindow()) { fitFrame(); resolve(undefined); } };
  frameEl.addEventListener('load', ok);
  if (frameEl.contentDocument && frameEl.contentDocument.readyState === 'complete') ok();
});
/** タイムラインの枠を、中身が切れない高さに合わせ、帯の左右をタイムラインの絵に合わせる。 */
function fitFrame() {
  const d = frameEl.contentDocument;
  if (d && d.documentElement) { const h = Math.ceil(d.documentElement.offsetHeight); if (h > 100 && Math.abs(frameEl.clientHeight - h) > 1) frameEl.style.height = h + 'px'; }
  placeStrip();
}
let stripBox = '';
function placeStrip() {
  if (!ed) return;
  const b = ed.bridge.canvasBox(), row = $('strip').parentElement.getBoundingClientRect();
  const k = (b.left - row.left) + '/' + b.width;
  if (k === stripBox || !(b.width > 0)) return;
  stripBox = k;
  $('strip').style.marginLeft = (b.left - row.left) + 'px';
  $('strip').style.width = b.width + 'px';
  ed.strip.setWidth(b.width);
}

/** @param {any[]} list 素材（並べる順） */
async function openEditor(list) {
  await timelineReady;
  const project = buildInitialProject(list, newId);
  await closeEditor();
  const session = createEditorSession({ project, newClipId: () => 'clip-' + newId(), getRipple: ripple.get, sourceEndUsOf: materials.sourceEndUsOf });
  const engine = createPlaybackEngine({ canvas: $('screen'), openSource: async key => materials.fileOf(key) });
  engine.setListener(onEngineEvent);
  const queue = createSeekQueue({
    seek: async t => { await stopping; await engine.seek(t); },
    setPlaylist: async (pl, t) => { await stopping; await engine.setPlaylist(pl, { timelineUs: t }); },
    onError: e => { wantPlay = false; say(messageFor(codeOf(e))); refresh(); },
    onIdle: () => { if (wantPlay && ed && !ed.queue.isBroken()) startPlay(); refresh(); }
  });
  const bridge = createTimelineBridge({
    win: timelineWindow(),
    onTouch: () => { stopPlayback(false); refresh(); },
    onUserFrame: f => { stopPlayback(false); showFrame(f); refresh(); },
    onSettled: f => { if (!playing) showFrame(f); refresh(); }
  });
  const strip = createClipStrip({
    root: $('strip'), send: bridge.send, getView: bridge.view,
    getModel: () => model(session),
    planTrim: session.planTrim,
    onTap: id => { say(null); session.tap(id); refresh(); },
    onTrimStart: () => { if (!bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
    onTrimPreview: p => { trimPlan = p; refresh(); },
    onTrim: t => { command((s, frame) => s.trim(t, frame)); }
  });
  ed = { session, engine, queue, bridge, strip, raf: 0, list: list.slice() };
  last = null; stripBox = '';
  setText($('resourceText'), '');
  placeStrip();
  show(0);
  const loop = () => {
    if (!ed) return;
    ed.raf = requestAnimationFrame(loop);
    if (playing) ed.bridge.follow(frameForPlayback(engine.getTimeUs(), session.frameRate, session.frameCount));
    else bridge.flush();
    // タイムラインが描いた後（同じ画面の更新の中）に帯を描く。iframe の順番待ちの後ろに入る
    timelineWindow().requestAnimationFrame(strip.render);
    refresh();
  };
  ed.raf = requestAnimationFrame(loop);
}
/** @type {any} */ let modelCache = null;
/** 帯に渡す値。変わらない間は同じ入れ物を返す（描き直しを省くため）。 @param {any} s */
function model(s) {
  if (!modelCache || modelCache.clips !== s.clips || modelCache.selectedId !== s.selectedId) modelCache = { clips: s.clips, frameRate: s.frameRate, selectedId: s.selectedId };
  return modelCache;
}

/** 編集を終えて、全部片付ける。記録のもとは残す。 */
async function closeEditor() {
  if (!ed) return;
  const e = ed;
  const base = recordBase();
  ed = null; wantPlay = false; playing = false; startingPlay = false; trimPlan = null; modelCache = null;
  cancelAnimationFrame(e.raf);
  e.queue.close();
  e.strip.dispose(); e.bridge.dispose();
  await e.engine.destroy();
  last = { ...base, queue: e.queue.stats(), stats: e.engine.getStats(), resourcesAfterClose: e.engine.getResources() };
  stopping = Promise.resolve();
}

const recordBase = () => {
  const e = /** @type {any} */ (ed);
  return {
    counts: e.session.counts(), queue: e.queue.stats(), stats: e.engine.getStats(), resourcesAfterClose: null,
    frameRate: frameRateNote(e.list), materials: { count: new Set(e.list.map((/** @type {any} */ m) => m.storageRef)).size, unknownColor: new Set(e.list.filter((/** @type {any} */ m) => m.color === 'unknown').map((/** @type {any} */ m) => m.storageRef)).size }
  };
};
function report() {
  const w = timelineWindow();
  return buildEditorReport({
    counts: { operations: {}, refusals: {} }, queue: null, stats: null, resourcesAfterClose: null, frameRate: null, materials: null,
    ...(ed ? recordBase() : last || {}),
    openFailures, pageVersion: EDITOR_VERSION, timelineApiVersion: w ? w.timelineApi.version : null, userAgent: navigator.userAgent, createdAt: new Date().toISOString()
  });
}

// ---- 素材 ----
async function refreshList() {
  const box = $('storeList');
  /** @param {string} text */
  const only = text => { const li = document.createElement('li'); li.className = 'store-item'; const s = document.createElement('span'); s.className = 'name'; s.textContent = text; li.append(s); box.replaceChildren(li); return li; };
  if (!opfsSupport().getDirectory) { only('このブラウザーでは保存庫（OPFS）が使えません。'); return; }
  let list;
  try { list = await mediaStore.list(); } catch (_) { only('保存庫の一覧を読めませんでした。'); return; }
  rows = list.map((/** @type {any} */ e, /** @type {number} */ i) => ({ id: e.id, number: i + 1, text: '動画 ' + (i + 1) + '（' + (e.size / 1048576).toFixed(1) + ' MB）' }));
  picks = picks.map(p => rows.find(r => r.id === p.id)).filter(r => r !== undefined).map(r => ({ id: r.id, number: r.number }));
  if (!rows.length) {
    const li = only('保存庫に動画がありません。');
    const a = document.createElement('a'); a.href = './media-store-probe.html'; a.textContent = '動画を保存庫に入れるページを開く';
    li.append(a);
  } else {
    box.replaceChildren(...rows.map(r => {
      const li = document.createElement('li'); li.className = 'store-item';
      const s = document.createElement('span'); s.className = 'name'; s.textContent = r.text;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn pick'; b.textContent = '選ぶ'; b.setAttribute('aria-label', '動画 ' + r.number + ' を選ぶ');
      b.addEventListener('click', () => { if (picks.length < MAX_PICKS) { picks.push({ id: r.id, number: r.number }); confirming = false; refresh(); } });
      li.append(s, b);
      return li;
    }));
  }
  uiKey = ''; refresh();
}

/** 選んだ動画を順に開く。1 本でも開けなければ null（今の編集はそのまま）。 */
async function openPicks() {
  const out = [];
  for (const p of picks) {
    setText($('materialStatus'), '動画 ' + p.number + ' を調べています…');
    try { out.push(await materials.open(p)); } catch (e) {
      const code = codeOf(e);
      openFailures[code] = (openFailures[code] || 0) + 1;
      setText($('materialStatus'), '動画 ' + p.number + ' を開けませんでした: ' + messageFor(code) + (ed ? '（今の編集はそのままです）' : ''));
      return null;
    }
  }
  return out;
}
function showColorNote() {
  const n = ed ? [...new Set(ed.list.filter(m => m.color === 'unknown').map(m => m.number))] : [];
  $('colorNote').hidden = n.length === 0;
  setText($('colorNote'), n.length ? n.map(x => '動画 ' + x).join('、') + ': 色の情報が無い動画です。書き出しの前に指定が要ります' : '');
}
/** 重い処理を 1 つずつ。 @param {() => Promise<void>} fn */
async function exclusive(fn) {
  if (busy) return;
  busy = true; refresh();
  try { await fn(); } catch (e) { const code = codeOf(e); setText($('materialStatus'), messageFor(code)); openFailures[code] = (openFailures[code] || 0) + 1; } finally { busy = false; uiKey = ''; refresh(); }
}
const onStart = () => {
  if (ed && !confirming) { confirming = true; refresh(); return; }
  confirming = false;
  void exclusive(async () => {
    const list = await openPicks();
    if (!list) return;
    await openEditor(list);
    picks = []; say(null);
    showColorNote();
    setText($('materialStatus'), list.length + ' 本を並べました。');
    window.scrollTo(0, 0);
  });
};
const onAppend = () => { void exclusive(async () => {
  const list = await openPicks();
  if (!list || !ed) return;
  let n = 0;
  for (const m of list) { if (!command((s, frame) => s.append(m.input, frame))) break; ed.list.push(m); n++; }
  picks = picks.slice(n);
  showColorNote();
  setText($('materialStatus'), n === list.length ? n + ' 本を末尾に足しました。' : n + ' 本を足しました。残りは足せませんでした（理由は上に出ています）。');
}); };

// ---- つなぐ ----
$('playBtn').addEventListener('click', onPlayButton);
$('undoBtn').addEventListener('click', () => command((s, f) => s.undo(f)));
$('redoBtn').addEventListener('click', () => command((s, f) => s.redo(f)));
$('splitBtn').addEventListener('click', () => command((s, f) => s.split(f)));
$('deleteBtn').addEventListener('click', () => command((s, f) => s.deleteSelected(f)));
$('prevBtn').addEventListener('click', () => command((s, f) => s.movePrev(f)));
$('nextBtn').addEventListener('click', () => command((s, f) => s.moveNext(f)));
$('rippleBox').checked = ripple.get();
$('rippleBox').addEventListener('change', () => { ripple.set($('rippleBox').checked); if (ed) ed.strip.cancelTrim(); refresh(); });
$('startBtn').addEventListener('click', onStart);
$('appendBtn').addEventListener('click', onAppend);
$('clearPickBtn').addEventListener('click', () => { picks = []; confirming = false; refresh(); });
$('refreshBtn').addEventListener('click', () => { void refreshList(); });
$('closeBtn').addEventListener('click', () => { void exclusive(async () => {
  await closeEditor();
  materials.clear(); showColorNote();
  const r = last.resourcesAfterClose;
  setText($('materialStatus'), '片付けました。');
  setText($('resourceText'), '片付け後の資源: 音のノード ' + r.audioNodes + '・持っているコマ ' + r.framesHeld + '・読み手 ' + r.readers + '・開いている動画 ' + r.inputs + '・タイマー ' + (r.raf + r.timers) + '・音の部品 ' + r.audioContext);
}); });
$('saveBtn').addEventListener('click', () => {
  startJsonDownload({
    text: JSON.stringify(report(), null, 2), filename: 'vs02c-editor.json',
    resources: /** @type {any} */ ({ createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) }),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { stopPlayback(true); refresh(); } });
window.addEventListener('pagehide', e => { if (!e.persisted) void closeEditor(); });
window.addEventListener('resize', fitFrame);
window.addEventListener('orientationchange', () => setTimeout(fitFrame, 200));
void timelineReady.then(() => {
  // タイムラインの幅・高さが変わったら合わせ直す（変えるのは次の画面の更新で。ResizeObserver の中で変えると警告が出るため）
  const ro = new ResizeObserver(() => requestAnimationFrame(fitFrame));
  ro.observe(/** @type {any} */ (frameEl.contentDocument).documentElement);
  ro.observe($('work'));
});
void refreshList();
// 試験（headless Chromium）から状態を読むための窓口。画面の動きには使わない
/** @type {any} */ (window).__editorPage = { get: () => ed, report, isPlaying: () => playing };
