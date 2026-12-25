// 編集画面（VS-02c・VS-02d・VS-03）の画面の処理。部品をつなぐだけ: 保存庫 → 素材 → 編集（session）→ 再生（engine・seek-queue）・タイムライン（bridge）・帯（clip-strip）。
// 表示は textContent だけ。外部へ接続するのは、利用者が「クラウドに保存する」を使い始めたあとの Google ドライブだけ（cloud-google.js）。
// 流れ: 命令 → session が編集データを変える → show(frame) がタイムライン（長さ・境目・位置）と映像（再生リスト）をまとめて合わせる。
// 保存（VS-02d）: 編集が変わるたびに ed.saver（自動保存の係）へ渡す。別の編集を開くときは、全部開けることを確かめ（prepareOpen）、
//   今の編集を書き終え、枠を動かしてから、画面を入れ替える（openEditor）。途中でだめなら、今の編集はそのまま。
// 動画の書き出し（VS-03）: 画面は export-panel.js、中身は app/export。ここは、編集と再生を止める・保存する・解読器を手放す・元に戻すだけ（exportVideo）。
// 別の画面・閉じる直前（VS-14）: 編集を入れ替える前に枠を読み直し、確かめたときと違えばやり直す（claim）。編集を開いている間は鍵を持つ（editing）。書き終わらずに閉じる分は last-edit.js。
// 文字（VS-20）: 欄は text-panel.js、帯は text-strip.js、描くのは app/overlay（再生・書き出しと同じ関数）。フォントは、文字のある編集のときだけ読む（needFont）。
//   入力中の文は、ほかの操作・保存・離れる前に commitText で編集データへ入れる。
// BGM と動画の音（VS-23）: 欄は sound-panel.js、帯は文字の帯と同じ部品（bgmStrip）、計算は bgm-plan.js。音のファイルも、動画と同じ保存庫に置く。
//   つまみの途中の値は、ほかの操作・保存・離れる前に commitText で編集データへ入れる（文字と同じ）。
// クラウド保存（VS-05）: 係は cloud-control.js、画面は cloud-panel.js。ここは、端末内の保存の様子・編集の入れ替わり・書き出し中を知らせるだけ。ドライブから開くときは「ファイルから開く」と同じ道（openSaved）を通る。
import { createMediaStore, createOpfsBackend, isAudioEntry, opfsSupport } from '../media-store/index.js';
import { createAutosave, createEditStore, createIdbBackend, CURRENT, editFileName, editFileText, PREVIOUS, readEditFile, sameMedia } from '../edit-store/index.js';
import { createPlaybackEngine, inspectAudioFile, inspectSource, loadMediabunny, anyProjectToPlaylist } from '../playback/index.js';
import { createExportStore, exportMessage, mediaSourceOpener } from '../export/index.js';
import { frameToUs, usToFrame } from '../edit-core/index.js';
import { createTextLayer } from '../overlay/index.js';
import { startJsonDownload } from '../preview/save-json.js';
import { createConnectivity } from '../pwa/connectivity.js';
import { readAudioStreams } from './audio-info.js';
import { createCloudControl } from './cloud-control.js';
import { googleParts } from './cloud-google.js';
import { createCloudLog } from './cloud-log.js';
import { createCloudPanel } from './cloud-panel.js';
import { createCloudSettings } from './cloud-settings.js';
import { createExportLog } from './export-log.js';
import { createExportPanel, usesUnknownColor } from './export-panel.js';
import { createLastEdit, pickUpLastEdit } from './last-edit.js';
import { audioMime, buildInitialProject, checkBeforeImport, createMaterials, frameRateNote, restoredRateNote } from './materials.js';
import { createEditorSession } from './session.js';
import { createSeekQueue } from './seek-queue.js';
import { createPlayLog } from './play-log.js';
import { prepareOpen } from './prepare-open.js';
import { createStorageLog } from './storage-log.js';
import { busyElsewhere, createEditingLock, DELETE_TEXT, dropDuplicate, editingElsewhere, editingGone, inspectUse } from './stored-media.js';
import { createOpeningMark, createRippleSetting } from './settings.js';
import { createTimelineBridge } from './timeline-bridge.js';
import { createClipStrip, secondsText } from './clip-strip.js';
import { createSoundPanel } from './sound-panel.js';
import { createStripVisuals } from './strip-visuals.js';
import { createScreenDrag, createTextPanel } from './text-panel.js';
import { createTextStrip } from './text-strip.js';
import { frameAtOrAfter, frameForPlayback, seekUsForFrame } from './frames.js';
import { codeOf, importCodeOf, messageFor, saveReason } from './messages.js';
import { buildEditorReport } from './report.js';
import { EDITOR_VERSION } from './version.js';

/** 1 回に選べる本数（指示書は 2〜5 本。1 本でも始められる）。 */
const MAX_PICKS = 5;
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const frameEl = /** @type {HTMLIFrameElement} */ ($('timelineFrame'));
const newId = () => crypto.randomUUID();
/** この画面（タブ）の印。鍵・印・控えが、どの画面のものかを見分ける */
const pageId = newId();
const mediaStore = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage });
const ripple = createRippleSetting(() => window.localStorage);
const inspect = async (/** @type {Blob} */ file) => inspectSource(await loadMediabunny(), file);
const inspectAudio = async (/** @type {Blob} */ file) => inspectAudioFile(await loadMediabunny(), file);
/** 素材の置き場は、編集を開くたびに新しく作る（全部開けてから入れ替えるため）。 */
const newMaterials = () => createMaterials({ store: mediaStore, inspect, inspectAudio, newId, readAudio: async (/** @type {Blob} */ file, /** @type {number} */ originUs) => readAudioStreams(await loadMediabunny(), file, originUs) });
/** 最後に書き始めた保存の saveToken（書き終わったかは、まだ分からないことがある） @type {string|null} */ let lastToken = null;
const editStore = createEditStore({ backend: createIdbBackend(), newToken: () => (lastToken = newId()) });
const openingMark = createOpeningMark(() => window.localStorage, pageId), lastEdit = createLastEdit(() => window.localStorage, pageId), editing = createEditingLock(navigator.locks, pageId);
const playLog = createPlayLog(() => window.localStorage);
const storageLog = createStorageLog(), exportLog = createExportLog();
const exportStore = createExportStore({ navigator, newId });
const stripVisuals = createStripVisuals({ document, getStorage: () => window.localStorage, togglePlace: $('below') });
const cloudLog = createCloudLog(), connectivity = createConnectivity();
const cloud = createCloudControl({ ...googleParts(), settings: createCloudSettings(() => window.localStorage), log: cloudLog, isOnline: () => connectivity.get() !== 'offline', onChange: () => cloudPanel.draw() });
const cloudPanel = createCloudPanel({ $, control: cloud, now: () => Date.now(), isBusy: () => busy || switching || exporting, hasEdit, getProject: () => (ed ? ed.session.project : null), openId: () => (ed ? ed.session : null), seen: seenSlots, claim, open: openFromCloud });

/** 開いている編集（部品一式）。 @type {{session: any, engine: any, queue: any, bridge: any, strip: any, textStrip: any, bgmStrip: any, texts: any, fontFailed: boolean, raf: number, list: any[], materials: any, saver: any, rateNote: (list: any[]) => any, failCode: string|null, mark: object, moving: boolean}|null} texts: 文字を描くもの（フォントを持つ）。fontFailed: フォントを読めなかった。mark: この編集の印。moving: 最初に書けたとき、枠の前の中身を 1 つ前へ移す（まだ移していない） */
let ed = null;
/** 再生を頼まれていて、映像の準備を待っている */
let wantPlay = false;
/** 再生中（engine の知らせで変わる） */
let playing = false;
/** 再生を止めている途中。終わるまでシークを始めない @type {Promise<any>} */
let stopping = Promise.resolve();
/** 保存庫の中身。audio: 音のファイル（BGM に使う） @type {{id: string, number: number, audio: boolean, name: string, text: string, entry: any}[]} */
let rows = [];
/** @type {{id: string, number: number}[]} */
let picks = [];
let busy = false;
/** もう一度押すのを待っている操作 @type {''|'start'|'file'|'take'|'close'} */
let confirming = '';
/** 動画の「消す」を 1 回押したあと（もう一度押すのを待っている・消せない理由を見せている） @type {{id: string, kind: 'editing'|'slot'|'unknown'|'free', stamp: string, project: any}|null} */
let deleting = null;
/** 起動時の片付け（書きかけの取り込み・前の書き出し）が終わるまで。画面はこれを待たない @type {Promise<any>} */
let tidying = Promise.resolve();
/** 編集を入れ替えている途中（この間は編集の操作を受け付けない） */
let switching = false;
/** 動画を書き出している途中（この間は編集も再生も受け付けない） */
let exporting = false;
/** ページを開いたときの、タイムラインの拡大率（標準。ファイルから開いたときに戻す値） @type {number|null} */
let standardPx = null;
/** 試験（headless Chromium）のときだけ使う差し替え。ふだんは undefined @type {any} */
let testing;
/** 枠の様子（読んだときのもの）。token: 今の枠の saveToken。broken: 今の枠の中身が壊れている（読み直しても開けない） @type {{current: string, previous: string, token: string|null|undefined, broken: boolean}} */
let slots = { current: 'empty', previous: 'empty', token: null, broken: false };
/** 1 回目に押したときの、枠の様子（confirming と対） @type {any} */ let seen = null;
/** 次に押したら、すぐにファイルを選ぶ画面を開く（枠は確かめた） */ let fileNext = false;
/** 閉じる直前の編集を、まだ枠へ戻せていない（空き不足など）。2: もう一度押すと捨てる、と知らせた */ let stuck = 0;
/** ファイルを選びに行く前に確かめた、枠の様子 @type {any} */ let fileSeen = null;
/** この画面が最後に片付けた編集と、そのときの枠の saveToken @type {{mark: object, token: string|null|undefined}|null} */ let closed = null;
/** 動画が足りなくて待っている編集 @type {{missing: any[], relinked: number, resume: (relinked: number) => Promise<void>}|null} */
let waiting = null;
/** @type {AbortController|null} */ let importCtl = null;
let persistAsked = false, opening = false;
/** @type {any} */ let last = null; // 片付けた後の記録のもと
/** @type {Record<string, number>} */ const openFailures = {};
/** @type {any} */ let trimPlan = null;
/** 文字の帯で動かしている途中の値 @type {any} */ let textPlan = null;
/** BGM の帯で動かしている途中の値 @type {any} */ let bgmPlan = null;
/** 「音量」を押して、音の欄を開いているか（BGM を選んでいる間は、いつも出る） */ let soundOpen = false;
/** 画面に、文字の見本（入力中・動かしている途中）を出しているか */ let previewing = false;

/** @param {any} el @param {string} v */
const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };
/** @param {string|null} text */
const say = text => { $('message').classList.remove('note'); setText($('message'), text || ''); };
/** 失敗ではない知らせ。 @param {string} text */
const note = text => { say(text); $('message').classList.add('note'); };

// ---- 表示 ----
let uiKey = '';
function refresh() {
  stripVisuals.playing(playing || startingPlay || wantPlay); // 早く返る所より前
  const s = ed && ed.session;
  if (deleting && deleting.project !== (s ? s.project : null)) deleting = null; // 編集が変わったら、1 回目から
  const frame = ed ? ed.bridge.getFrame() : 0;
  const sel = s ? s.selected() : null;
  const key = [!!ed, busy, playing, wantPlay, frame, ripple.get(), sel && sel.id, picks.length, confirming, trimPlan && trimPlan.deltaUs, !!importCtl, deleting && deleting.stamp, s && s.selectedTextId, s && s.selectedBgmId, soundOpen, bgmPlan && bgmPlan.startUs + '-' + bgmPlan.endUs, textPlan && textPlan.startUs + '-' + textPlan.endUs, switching, exporting, ed && ed.fontFailed, ed && ed.texts.isReady()].join('|');
  if (key === uiKey && s && lastProject === s.project) return;
  uiKey = key; lastProject = s ? s.project : null;
  /** @type {any} */
  const p = s ? s.problems(frame) : null;
  const on = (/** @type {string} */ id, /** @type {string} */ k) => { $(id).disabled = !p || p[k] !== null; };
  on('playBtn', 'play'); on('undoBtn', 'undo'); on('redoBtn', 'redo'); on('splitBtn', 'split'); on('deleteBtn', 'delete'); on('prevBtn', 'movePrev'); on('nextBtn', 'moveNext');
  $('textAddBtn').disabled = busy || !p || p.textAdd !== null;
  $('bgmAddBtn').disabled = busy || !p || p.bgmAdd === 'NO_CLIPS';
  drawSound(s);
  const st = s ? s.selectedText() : null, headAt = s ? frameToUs(s.clampFrame(frame), s.frameRate) : 0, shown = !!st && st.timelineStartUs <= headAt && headAt < st.timelineEndUs;
  textPanel.update(st && { id: st.id, clip: st.clip, size: s.size }, { shown, locked: switching || exporting });
  $('screenBox').classList.toggle('movable', shown);
  setText($('playBtn'), playing || wantPlay ? '一時停止' : '再生');
  $('startBtn').disabled = busy || picks.length === 0;
  $('appendBtn').disabled = busy || picks.length === 0 || !ed;
  $('clearPickBtn').disabled = busy || picks.length === 0;
  $('refreshBtn').disabled = busy;
  $('closeBtn').disabled = busy || !ed;
  for (const b of document.querySelectorAll('.pick')) /** @type {any} */ (b).disabled = busy || picks.length >= MAX_PICKS;
  for (const li of /** @type {any} */ (document.querySelectorAll('#storeList .store-item[data-id]'))) {
    const d = deleting && deleting.id === li.dataset.id ? deleting : null, b = li.querySelector('.del'), n = li.querySelector('.del-note');
    b.disabled = busy;
    setText(b, d && d.kind !== 'editing' ? 'もう一度押して消す' : '消す');
    n.hidden = !d;
    const row = rows.find(r => r.id === li.dataset.id);
    setText(n, d ? (row && row.audio ? DELETE_TEXT[d.kind].replaceAll('動画', '音') : DELETE_TEXT[d.kind]) : '');
  }
  setText($('startBtn'), confirming === 'start' ? '1 つ前に移して始める' : 'この動画で始める');
  $('confirmText').hidden = confirming !== 'start';
  setText($('confirmText'), confirming === 'start' ? MOVE_TEXT : '');
  refreshStorage();
  setText($('pickText'), picks.length ? '並べる順: ' + picks.map(x => '動画 ' + x.number).join(' → ') : 'まだ選んでいません。');
  const empty = !!s && s.clips.length === 0;
  exportPanel.update(!!s && !empty && !busy, s ? s.project : null);
  $('screenText').hidden = !!s && !empty;
  setText($('screenText'), empty ? (p.undo === null ? 'クリップがありません（「元に戻す」で戻せます）' : 'クリップがありません。下の「素材」で動画を足せます。')
    : opening ? '保存した編集を開いています…' : slots.broken ? brokenText() : slots.current !== 'empty' ? '保存した編集があります。下の「続きを開く」を押してください。' : '下の「素材」で動画を選んで「この動画で始める」を押してください。');
  // 選んでいるクリップの長さ・元の動画の位置（長さ調整の途中なら、その値）
  if (trimPlan) {
    const c = trimPlan.clip;
    setText($('infoText'), '長さ ' + secondsText(c.sourceOutUs - c.sourceInUs) + '・元の動画の位置 ' + secondsText(c.sourceInUs) + ' 〜 ' + secondsText(c.sourceOutUs));
  } else if (sel) {
    setText($('infoText'), '選択 ' + (s.clips.indexOf(sel) + 1) + '・長さ ' + secondsText(sel.sourceOutUs - sel.sourceInUs) + '・元の動画の位置 ' + secondsText(sel.sourceInUs) + ' 〜 ' + secondsText(sel.sourceOutUs));
  } else if (st) {
    const t = textPlan || { startUs: st.timelineStartUs, endUs: st.timelineEndUs };
    setText($('infoText'), '文字 ' + (s.texts.indexOf(st) + 1) + '・長さ ' + secondsText(t.endUs - t.startUs) + '・' + secondsText(t.startUs) + ' 〜 ' + secondsText(t.endUs));
  } else if (s && s.selectedBgm()) {
    const b = s.selectedBgm(), t = bgmPlan || { startUs: b.timelineStartUs, endUs: Math.min(b.timelineEndUs, s.durationUs) };
    setText($('infoText'), 'BGM ' + (s.bgms.indexOf(b) + 1) + (t.endUs > t.startUs ? '・長さ ' + secondsText(t.endUs - t.startUs) + '・' + secondsText(t.startUs) + ' 〜 ' + secondsText(t.endUs) : '・動画の終わりより後ろ'));
  } else setText($('infoText'), s && !empty ? 'クリップ ' + s.clips.length + ' 個・全体 ' + secondsText(s.durationUs) : 'クリップがありません。');
  let hint = '';
  if (trimPlan) hint = trimPlan.limit ? messageFor('TRIM_LIMIT') : '指を離すと決まります。';
  else if (textPlan) hint = textPlan.limited ? messageFor('TEXT_TRIM_LIMIT') : '指を離すと決まります。';
  else if (bgmPlan) hint = bgmPlan.limited ? messageFor('BGM_TRIM_LIMIT') : '指を離すと決まります。';
  else if (s && s.texts.length && !(/** @type {any} */ (ed).texts.isReady())) hint = /** @type {any} */ (ed).fontFailed ? messageFor('TEXT_FONT_FAILED') : '文字の形を読み込んでいます…';
  else if (s && !empty) {
    if (st || s.selectedBgm()) hint = '端をつまむと時間、真ん中をつかむと全体が動きます。';
    else if (!sel) hint = '帯のクリップをタップすると選べます。';
    else if (p.movePrev === 'REORDER_NEEDS_RIPPLE') hint = messageFor('REORDER_NEEDS_RIPPLE');
    else if (p.split === 'NO_CLIP_AT_PLAYHEAD' || p.split === 'ZERO_LENGTH') hint = messageFor(p.split);
  }
  setText($('hintText'), hint);
}
/** @type {any} */ let lastProject = null;
/** 音の欄・BGM の帯の段・鳴らない部分の知らせ。 @param {any} s 今の編集（無ければ null） */
function drawSound(s) {
  const on = !!s && s.clips.length > 0, b = on ? s.selectedBgm() : null, open = on && !s.selectedText() && (soundOpen || !!b);
  const silent = on ? s.bgms.filter((/** @type {any} */ x) => x.silent) : [], away = silent.some((/** @type {any} */ x) => x.silent === 'all');
  $('soundBtn').disabled = !on;
  $('soundBtn').setAttribute('aria-pressed', String(open));
  if ($('bgmRow').hidden !== !(s && s.bgms.length)) $('bgmRow').hidden = !(s && s.bgms.length);
  $('soundResetBtn').disabled = switching || exporting;
  soundPanel.update(open ? { bgm: b && { number: s.bgms.indexOf(b) + 1, clip: b.clip, silent: b.silent }, video: s.videoSound, videoReady: !!ed && videoSoundReady(ed), hasSilent: away } : null, switching || exporting);
  $('bgmNote').hidden = !silent.length;
  setText($('bgmNote'), !silent.length ? '' : 'BGM に、鳴らない部分があります（動画の終わりより後ろ）。' + (away ? '「音量」から選べます。' : ''));
}
const MOVE_TEXT = '今の編集は「1 つ前の編集」に移ります。前にあった「1 つ前の編集」は消えます。よければ、もう一度押してください。';
/** 保存の状態と、保存・ファイル・取り込みのボタン。 */
function refreshStorage() {
  const st = ed ? ed.saver.status() : null, state = st ? st.state : '';
  let text = slots.current === 'empty' ? 'この編集はまだありません' : slots.current === 'ok' ? '保存した編集があります（開いていません）' : '保存した編集を読めません（消してはいません）';
  if (state === 'saved') text = '保存しました ' + timeText(st.savedAt);
  else if (state === 'saving' || state === 'idle') text = '保存しています…';
  else if (state === 'failed') text = '保存できませんでした: ' + saveReason(st.reason);
  else if (state === 'conflict') text = '別の画面でこの編集が保存されています（下で選んでください）';
  setText($('saveStatus'), text);
  $('saveStatus').classList.toggle('bad', state === 'failed' || state === 'conflict' || (!ed && slots.current === 'unreadable'));
  $('conflictBox').hidden = state !== 'conflict';
  $('keepMineBtn').disabled = $('takeSavedBtn').disabled = busy;
  $('takeConfirm').hidden = confirming !== 'take';
  $('missingBox').hidden = !waiting;
  $('relinkBtn').disabled = $('relinkAudioBtn').disabled = $('cancelMissingBtn').disabled = busy;
  $('resumeBtn').hidden = !!ed || slots.current === 'empty' || slots.broken; // 壊れているときは、押しても必ず失敗する
  $('resumeBtn').disabled = busy;
  $('previousBtn').disabled = busy || slots.previous === 'empty';
  $('exportBtn').disabled = !ed;
  $('openFileBtn').disabled = busy;
  setText($('openFileBtn'), confirming === 'file' ? '1 つ前に移してファイルを選ぶ' : 'ファイルから開く');
  $('fileConfirm').hidden = confirming !== 'file';
  setText($('fileConfirm'), confirming === 'file' ? MOVE_TEXT : '');
  $('importBtn').disabled = busy;
  $('cancelImportBtn').hidden = $('importBar').hidden = !importCtl;
  setText($('closeBtn'), confirming === 'close' ? '保存せずに片付ける' : '片付ける（編集を終える）');
  cloudPanel.draw();
}
/** 保存した時刻。今日でなければ日付も出す。 @param {string} iso */
function timeText(iso) {
  const d = new Date(iso), hm = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  return d.toDateString() === new Date().toDateString() ? hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
}
/** 今の枠の中身が壊れているときの文（次にすること）。 */
const brokenText = () => messageFor('SLOT_BROKEN') + messageFor(slots.previous === 'ok' ? 'SLOT_BROKEN_PREVIOUS' : 'SLOT_BROKEN_FILE');
/** 今の枠を読めないときの文（編集を開いていないとき）。 */
const unreadableText = () => (slots.broken ? brokenText() : messageFor('SLOT_UNREADABLE') + messageFor('SLOT_RETRY'));
/** 作り直して見せる。 */
const redraw = () => { uiKey = ''; refresh(); };

// ---- 再生 ----
/** コマ → シークの時刻。 @param {number} frame */
const seekUs = frame => { const s = /** @type {any} */ (ed).session; return seekUsForFrame(s.clips, frame, s.frameRate, s.durationUs); };
const showFrame = (/** @type {number} */ frame) => { if (ed && !exporting && ed.session.clips.length) ed.queue.seek(seekUs(frame)); };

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
  stripVisuals.playing(true); // 待たない（押した中で音を始めるため）。音の出口は、onPlayButton が用意してある
  engine.play().then(() => { startingPlay = false; refresh(); }, (/** @type {unknown} */ e) => { startingPlay = false; say(messageFor(codeOf(e))); refresh(); });
}
function onPlayButton() {
  if (!ed || exporting) return;
  if (playing || startingPlay || wantPlay) { stopPlayback(true); refresh(); return; }
  const { session, queue, bridge, engine } = ed;
  if (!session.clips.length) return;
  if (dragging() || !bridge.halt()) { refuse('TOUCHING'); return; }
  say(null);
  engine.prepareAudio(); // 映像の準備を待って始まるときも、音の出口は、押したこの場で用意する
  const frame = bridge.getFrame();
  if (queue.isBroken()) loadPlaylist(frame); // 前の差し替えに失敗していたら、押したときに 1 回だけやり直す
  else if (frame === session.frameCount - 1 && session.frameCount > 1 && engine.getState() !== 'ended') { bridge.follow(0); showFrame(0); } // 最後のコマからは頭から
  else if (engine.getState() !== 'ended') showFrame(frame);
  if (queue.isBusy()) wantPlay = true; else startPlay();
  refresh();
}

/** 再生が始まって、まだ控えていない */
let logDue = false;
/** @param {any} ev */
function onEngineEvent(ev) {
  if (!ed) return;
  if (ev.type === 'state') {
    if (ev.state === 'playing') { playing = true; startingPlay = false; }
    else if (playing && ev.state === 'ended') { playing = false; ed.bridge.follow(ed.session.frameCount - 1); }
    else if (playing && ev.reason === 'interrupted') { playing = false; say(messageFor('INTERRUPTED')); setTimeout(() => { if (!playing && !startingPlay) snapToEngine(); }, 200); } // engine が自分で止めた後片付け（読み手を閉じる）と重ならないよう、少し待つ
    else if (playing && (ev.state === 'error' || ev.state === 'paused')) playing = false;
    else if (ev.reason === 'audio-context-not-running') { startingPlay = false; say(messageFor('AUDIO_NOT_RUNNING')); }
    if (ev.state === 'playing') logDue = true;
    else if (logDue && ev.state !== 'loading') { logDue = false; keepPlayLog(); } // 再生が終わったときだけ（シークのたびには書かない）
  } else if (ev.type === 'sound-lost') say(messageFor(ev.code)); // 映像は続ける
  else if (ev.type === 'text-error') say(messageFor('TEXT_DRAW_FAILED'));
  else if (ev.type === 'error') say(messageFor(ev.code));
  refresh();
}

/** 再生の数字を端末に控える（開き直しても残すため）。 @param {any} [e] @param {boolean} [ended] */
function keepPlayLog(e = ed, ended = false) { if (e) playLog.keep(e.engine.getStats().runs, e.session.counts().operations, ended); }
/** 「音が出ないとき」: 押したこの場で、音の出口を作り直す。編集・位置・履歴はそのまま。 */
function onSoundReset() {
  if (!ed || switching || exporting) return;
  stopPlayback(true);
  try { ed.engine.resetAudio(); note('音の出口を作り直しました。「再生」を押してください。'); } catch (e) { say(messageFor(codeOf(e))); }
  refresh();
}

// ---- 編集データ → タイムライン・映像 ----
/** @param {number} frame */
function loadPlaylist(frame) {
  if (!ed || !ed.session.clips.length) return; // クリップが無い間は、映像の部品はそのまま（黒い表示で隠す）
  previewing = false; // 差し替えると、見本は消える
  ed.queue.setPlaylist(anyProjectToPlaylist(ed.session.project, { sourceKeyOf: a => a.id }), seekUs(frame));
  needFont();
}
/** 今の位置の絵を、もう一度取りに行く（持っているコマに描き直せなかったとき）。 */
const showAgain = () => { if (ed && !playing && !startingPlay) { ed.queue.invalidate(); showFrame(ed.bridge.getFrame()); } };
/** 文字のある編集なら、フォントを読む（読み終わるまで文字は出さない）。文字が無ければ読まない。 */
function needFont() {
  const e = ed;
  if (!e || !e.session.texts.length || e.texts.isReady()) return;
  void e.texts.load().then((/** @type {any} */ r) => {
    if (ed !== e) return;
    e.fontFailed = !r.ok;
    if (!r.ok) say(messageFor('TEXT_FONT_FAILED')); else if (!exporting && !e.engine.repaint()) showAgain();
    refresh();
  });
}
/** 選んでいる文字の見本を画面に出す（編集データは変えない）。null で元に戻す。 @param {any} change */
function previewText(change) {
  if (!ed || exporting || (!change && !previewing)) return;
  previewing = !!change;
  if (!ed.engine.setTextPreview(change ? ed.session.previewTracks(change) : null) && !ed.queue.isBusy()) showAgain(); // 取りに行っている途中なら、その絵に見本も出る
}
/** 編集データが変わった: 保存とクラウドの係に知らせる。 */
function changed() {
  const e = /** @type {any} */ (ed);
  e.saver.projectChanged(e.session.project); cloud.local({ project: e.session.project, state: e.saver.status().state, savedAt: null, timelineUs: headUs() });
}
/** 入力中の文を編集データに入れる（1 回の入力が、元に戻す 1 回）。長さも位置も変わらないので、タイムラインは止めない。 @param {string} text */
function applyText(text) {
  if (!ed) return false;
  if (exporting) return null;
  const r = ed.session.textEdit({ text }, ed.bridge.getFrame());
  if (!r.ok) { if (r.code !== 'NO_CHANGE') say(messageFor(r.code)); return false; }
  stopPlayback(true);
  changed();
  loadPlaylist(ed.bridge.getFrame());
  refresh();
  return true;
}
const textPanel = createTextPanel({
  $, onDraft: text => previewText(text === null ? null : { text }), onCommit: applyText,
  onChange: change => { command((s, f) => s.textEdit(change, f)); }, onDelete: () => { command((s, f) => s.textDelete(f)); },
  onGo: () => { const t = ed && ed.session.selectedText(); if (!ed || !t) return; if (!ed.bridge.halt()) { refuse('TOUCHING'); return; } stopPlayback(false); const f = ed.session.clampFrame(frameAtOrAfter(t.timelineStartUs, ed.session.frameRate)); ed.bridge.follow(f); showFrame(f); refresh(); }
});
/**
 * 番号 1 の編集で動画の音を変えるときに要る情報。音の欄を開いたときに先に読んでおく（つまみの値を、その場で編集データに入れるため。あとから入れると、保存や次の操作に間に合わないことがある）。
 * info: 読めた値。null は読んでいる途中か、読めなかった（failed）
 * @type {{e: any, key: string, info: any, failed: boolean}|null}
 */
let videoSoundInfo = null;
/** 動画の音のつまみを使えるか。使えないなら読み始める。 @param {any} e */
function videoSoundReady(e) {
  if (e.session.project.schemaVersion !== 1) return true;
  const key = e.session.project.assets.map((/** @type {any} */ a) => a.id).join();
  if (!videoSoundInfo || videoSoundInfo.e !== e || videoSoundInfo.key !== key) {
    /** @type {any} */ const mine = videoSoundInfo = { e, key, info: null, failed: false };
    e.materials.audioInfoFor(e.session.project).then((/** @type {any} */ info) => { mine.info = info; }, () => { mine.failed = true; if (ed === e && videoSoundInfo === mine) refuse('AUDIO_INFO_MISSING'); }).then(() => { uiKey = ''; if (ed === e) refresh(); });
  }
  return videoSoundInfo.info !== null;
}
/** 動画の音・BGM の命令に要る、動画の音の情報（番号 1 のときだけ読む）。読めなければ断って undefined。 @returns {Promise<any>} */
async function audioInfo() {
  const e = ed;
  if (!e) return undefined;
  if (e.session.project.schemaVersion !== 1) return null;
  try { const info = await e.materials.audioInfoFor(e.session.project); return ed === e ? info : undefined; } catch (_) { refuse('AUDIO_INFO_MISSING'); return undefined; }
}
const soundPanel = createSoundPanel({
  $, onBgm: change => applySound(s => s.bgmEdit(change, headFrame())),
  onVideo: change => { if (ed && videoSoundReady(ed)) applySound(s => s.setVideoSound(change, headFrame(), videoSoundInfo && videoSoundInfo.e === ed ? videoSoundInfo.info : null)); else redraw(); },
  onDelete: () => { command((s, f) => s.bgmDelete(f)); }, onToStart: () => { command((s, f) => s.bgmToStart(f)); },
  onPickSilent: () => { const b = ed && ed.session.bgms.find((/** @type {any} */ x) => x.silent === 'all'); if (b && leaveText()) { say(null); /** @type {any} */ (ed).session.selectBgm(b.id); refresh(); } },
  onClose: () => { soundOpen = false; if (ed) { commitText(); ed.session.selectBgm(null); } refresh(); }
});
const headFrame = () => /** @type {any} */ (ed).bridge.getFrame();
/** つまみの値を編集データに入れる（1 回だけ）。長さも位置も変わらないので、タイムラインは止めない。 @param {(s: any) => any} fn */
function applySound(fn) {
  if (!ed || switching || exporting) return false;
  const r = fn(ed.session);
  if (!r.ok) { if (r.code !== 'NO_CHANGE') say(messageFor(r.code)); redraw(); return false; }
  stopPlayback(true);
  changed();
  loadPlaylist(headFrame());
  refresh();
  return true;
}
/** ほかの操作・保存・離れる前に呼ぶ（入力中の文と、動かしている途中のつまみを入れる）。 */
const commitText = () => { if (ed) { textPanel.commit(); soundPanel.commit(); } };
/** 選ぶ文字が替わる前に呼ぶ。入れられない文が欄に残っていれば、1 回だけ止めて知らせる（黙って消さない）。 */
const leaveText = () => { if (ed) soundPanel.commit(); if (!ed || textPanel.leave()) return true; refuse('TEXT_NOT_ENTERED'); return false; };
/** 帯か画面の上で、何かを指で動かしている間か。 */
const dragging = () => !!ed && (ed.strip.isTrimming() || ed.textStrip.isDragging() || ed.bgmStrip.isDragging() || screenDrag.isDragging());
const screenDrag = createScreenDrag({
  el: $('screenBox'),
  getTarget: () => { const s = ed && ed.session, t = s && s.selectedText(); return t && !switching && !exporting && $('screenBox').classList.contains('movable') ? { clip: t.clip, size: s.size } : null; },
  onStart: () => { commitText(); if (!ed || ed.strip.isTrimming() || ed.textStrip.isDragging() || ed.bgmStrip.isDragging() || !ed.bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
  onMove: (transform, id) => { if (ed) { const t = ed.session.selectedText(); if (t && t.id === id) previewText({ transform: { ...t.clip.transform, ...transform } }); } },
  onEnd: (transform, id) => { const t = ed && ed.session.selectedText(); if (!transform || !t || t.id !== id || !command((s, f) => s.textEdit({ transform }, f))) previewText(null); }
});
const onAddText = () => { void exclusive(async () => {
  const e = ed;
  if (!e || !leaveText()) return;
  const info = await audioInfo();
  if (info !== undefined && command((s, f) => s.textAdd(f, info))) textPanel.focus();
}); };
/** BGM を足す。選んだファイルを確かめて保存庫に入れ（同じ音があれば使い回す）、置いて選ぶ。 @param {File} file */
async function addBgm(file) {
  if (!ed || !ed.session.clips.length) { say(messageFor('BGM_NEEDS_EDIT')); return; }
  const before = ed, why = ed.session.problems(headFrame()).bgmAdd;
  if (why) { refuse(why); return; }
  if (!leaveText()) return;
  note('音を取り込んでいます…');
  const got = await importMedia(file, true);
  if (ed !== before) return;
  if (!got) { say($('importText').textContent); return; }
  await useBgm(got.entry);
}
/** 保存庫の音を BGM として置く。 @param {any} entry */
async function useBgm(entry) {
  const e = ed;
  if (!e) return;
  const row = rows.find(r => r.id === entry.id);
  /** @type {any} */ let m;
  try { m = await e.materials.openAudio({ id: entry.id, number: row ? row.number : 1 }); } catch (err) { if (ed === e) refuse(codeOf(err)); return; }
  const info = await audioInfo();
  if (ed !== e || info === undefined) return;
  command((s, f) => s.bgmAdd(m.asset, f, info));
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
  if (!ed || switching || exporting) return false;
  if (dragging()) { refuse('TOUCHING'); return false; }
  commitText();
  if (!ed.bridge.halt()) { refuse('TOUCHING'); return false; }
  stopPlayback(true);
  say(null);
  const r = fn(ed.session, ed.bridge.getFrame());
  if (!r.ok) { say(messageFor(r.code)); refresh(); return false; }
  changed();
  show(r.frame);
  if (r.removedTexts) note('文字も ' + r.removedTexts + ' 個消しました（元に戻せます）。');
  return true;
}

// ---- 開く・片付ける ----
/** @returns {any} */
const timelineWindow = () => { try { const w = /** @type {any} */ (frameEl.contentWindow); return w && w.timelineApi ? w : null; } catch (_) { return null; } };
const timelineReady = new Promise(resolve => {
  const ok = () => { const w = timelineWindow(); if (w) { if (standardPx === null) standardPx = w.timelineApi.getView().pxPerFrame; fitFrame(); resolve(undefined); } };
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
  for (const id of ['strip', 'textStrip', 'bgmStrip']) { $(id).style.marginLeft = (b.left - row.left) + 'px'; $(id).style.width = b.width + 'px'; }
  ed.strip.setWidth(b.width); ed.textStrip.setWidth(b.width); ed.bgmStrip.setWidth(b.width);
}

/**
 * 画面を、この編集に入れ替える（枠にはもう入っているか、saver.unsaved で渡す）。
 * @param {{project: any, materials: any, list: any[], rateNote: (list: any[]) => any, saver: any, view?: {frame: number, pxPerFrame: number}|null, viewSaved?: boolean, how?: string, cloud?: any}} o list: 使っている素材。viewSaved: view が端末に残してあったもの（なら、同じ値を書き直さない）。how・cloud: 開き方と、ドライブのどのファイルか（クラウド保存の係に渡す）
 */
async function openEditor(o) {
  const { project, materials } = o;
  await timelineReady;
  const session = createEditorSession({ project, newClipId: () => 'clip-' + newId(), getRipple: ripple.get, sourceEndUsOf: materials.sourceEndUsOf });
  await closeEditor(false, project.projectId); // ここまでに失敗したら、今の編集はそのまま
  const texts = createTextLayer({ FontFace: window.FontFace, fonts: document.fonts, createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } });
  const engine = createPlaybackEngine({ canvas: $('screen'), openSource: async key => materials.fileOfAsset(key), options: { texts } });
  engine.setListener(onEngineEvent);
  const queue = createSeekQueue({
    seek: async t => { await stopping; await engine.seek(t); },
    setPlaylist: async (pl, t) => { await stopping; await engine.setPlaylist(pl, { timelineUs: t }); },
    onError: e => { wantPlay = false; if (ed) ed.failCode = codeOf(e); say(messageFor(codeOf(e))); refresh(); },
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
    onTap: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); session.tap(id); refresh(); },
    onTrimStart: () => { if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
    onTrimPreview: p => { trimPlan = p; refresh(); },
    onTrim: t => { command((s, frame) => s.trim(t, frame)); },
    visuals: stripVisuals.open({ fileOf: materials.fileOfAsset, getProject: () => session.project })
  });
  const textStrip = createTextStrip({
    root: $('textStrip'), send: bridge.send, getView: bridge.view, getModel: () => textModel(session), plan: session.planText,
    onSelect: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); session.selectText(id); refresh(); },
    onDragStart: () => { commitText(); if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
    onPreview: p => { textPlan = p; refresh(); },
    onDrag: t => { command((s, frame) => s.textDrag(t, frame)); }
  });
  const bgmStrip = createTextStrip({
    root: $('bgmStrip'), send: bridge.send, getView: bridge.view, getModel: () => bgmModel(session), plan: session.planBgm,
    words: { name: 'BGM', css: 'bgm', empty: 'BGM は、動画の終わりより後ろにあります' }, labelOf: t => 'BGM ' + (session.bgms.findIndex((/** @type {any} */ b) => b.id === t.id) + 1) + '・' + Math.round(t.clip.gain * 100) + ' %',
    onSelect: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); session.selectBgm(id); refresh(); },
    onDragStart: () => { commitText(); if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
    onPreview: p => { bgmPlan = p; refresh(); },
    onDrag: t => { command((s, frame) => s.bgmDrag(t, frame)); }
  });
  const saver = createAutosave({
    store: editStore, projectId: project.projectId, view: (o.viewSaved && o.view) || null, ...o.saver,
    setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t), now: () => performance.now(),
    onStatus: s => { if (s.state === 'saved' || s.state === 'conflict') lastEdit.clear(); if (ed && ed.saver === saver) cloud.local({ project: ed.session.project, state: s.state, savedAt: s.savedAt, timelineUs: headUs() }); redraw(); },
    onWrite: r => { if (r.status === 'saved' && ed && ed.saver === saver) ed.moving = false; wrote(r); }
  });
  ed = { session, engine, queue, bridge, strip, textStrip, bgmStrip, texts, fontFailed: false, raf: 0, list: o.list.slice(), materials, saver, rateNote: o.rateNote, failCode: null, mark: {}, moving: !!(o.saver && o.saver.unsaved) };
  void editing.hold();
  last = null; stripBox = '';
  setText($('resourceText'), '');
  placeStrip();
  if (o.view) bridge.setView(o.view.pxPerFrame);
  show(o.view ? session.clampFrame(o.view.frame) : 0);
  const st = saver.status();
  cloud.attach({ projectId: project.projectId, project, savedAt: st.savedAt, saved: st.state === 'saved', timelineUs: headUs(), how: o.how || '', cloud: o.cloud });
  cloudPanel.reset();
  const loop = () => {
    if (!ed) return;
    ed.raf = requestAnimationFrame(loop);
    if (playing) ed.bridge.follow(frameForPlayback(engine.getTimeUs(), session.frameRate, session.frameCount));
    else bridge.flush();
    // タイムラインが描いた後（同じ画面の更新の中）に帯を描く。iframe の順番待ちの後ろに入る
    timelineWindow().requestAnimationFrame(() => { strip.render(); textStrip.render(); bgmStrip.render(); });
    noteView();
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
/** @type {any} */ let textCache = null;
/** 文字の帯に渡す値。 @param {any} s */
function textModel(s) {
  if (!textCache || textCache.texts !== s.texts || textCache.selectedId !== s.selectedTextId) textCache = { texts: s.texts, frameRate: s.frameRate, selectedId: s.selectedTextId };
  return textCache;
}
/** @type {any} */ let bgmCache = null;
/** BGM の帯に渡す値。見せるのは動画の終わりまで（鳴る所だけ）。 @param {any} s */
function bgmModel(s) {
  if (!bgmCache || bgmCache.of !== s.bgms || bgmCache.selectedId !== s.selectedBgmId) {
    const texts = s.bgms.filter((/** @type {any} */ b) => b.silent !== 'all').map((/** @type {any} */ b) => ({ id: b.id, zOrder: 0, timelineStartUs: b.timelineStartUs, timelineEndUs: Math.min(b.timelineEndUs, s.durationUs), clip: b.clip }));
    bgmCache = { of: s.bgms, texts, frameRate: s.frameRate, selectedId: s.selectedBgmId };
  }
  return bgmCache;
}

/** 再生ヘッドの位置（コマの始まりの時刻）。編集のファイルに入れるもの。 */
const headUs = () => { const e = /** @type {any} */ (ed); return frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate); };
/** 画面の位置を、自動保存の係に知らせる（変わったときだけ書かれる）。 */
const noteView = () => { if (ed) ed.saver.viewChanged(ed.bridge.getFrame(), ed.bridge.view().pxPerFrame); };

/** 編集を終えて、全部片付ける。記録のもとは残す。まだ書いていない分は、先に呼び出し側が saver.flush() で書く。 @param {boolean} [leaving] ページが閉じるところ（書いている途中の保存を止めない） @param {string|null} [next] 次に開く編集 */
async function closeEditor(leaving, next = null) {
  if (!ed) return;
  const e = ed;
  const base = recordBase();
  ed = null; wantPlay = false; playing = false; startingPlay = false; trimPlan = null; modelCache = null; textPlan = null; textCache = null; bgmPlan = null; bgmCache = null; previewing = false;
  cancelAnimationFrame(e.raf);
  if (!leaving) { e.saver.stop(); cloud.detach(next); lastEdit.clear(); closed = { mark: e.mark, token: e.saver.token() }; }
  e.queue.close();
  e.strip.dispose(); e.textStrip.dispose(); e.bgmStrip.dispose(); e.bridge.dispose();
  const visualsGone = stripVisuals.close(), destroyed = e.engine.destroy(); // 再生中なら、destroy を呼んだその場で止まり、記録がそろう
  keepPlayLog(e, true);
  await destroyed; await visualsGone;
  e.texts.dispose();
  e.materials.clear();
  last = { ...base, queue: e.queue.stats(), stats: e.engine.getStats(), resourcesAfterClose: e.engine.getResources() };
  stopping = Promise.resolve();
}

const recordBase = () => {
  const e = /** @type {any} */ (ed);
  return {
    counts: e.session.counts(), textCount: e.session.texts.length, bgmCount: e.session.bgms.length, queue: e.queue.stats(), stats: e.engine.getStats(), resourcesAfterClose: null,
    frameRate: e.rateNote(e.list), materials: { count: new Set(e.list.map((/** @type {any} */ m) => m.storageRef)).size, unknownColor: new Set(e.list.filter((/** @type {any} */ m) => m.color === 'unknown').map((/** @type {any} */ m) => m.storageRef)).size }
  };
};
function report() {
  const w = timelineWindow();
  return buildEditorReport({
    counts: { operations: {}, refusals: {} }, queue: null, stats: null, resourcesAfterClose: null, frameRate: null, materials: null, previousPage: playLog.previous(), storage: storageLog.get(), videoExport: exportLog.get(), cloud: { used: cloud.view().kind !== 'off', ...cloudLog.get() },
    ...(ed ? recordBase() : last || {}),
    openFailures, pageVersion: EDITOR_VERSION, timelineApiVersion: w ? w.timelineApi.version : null, userAgent: navigator.userAgent, createdAt: new Date().toISOString()
  });
}

// ---- 素材 ----
async function refreshList() {
  const box = $('storeList');
  deleting = null;
  /** @param {string} text */
  const only = text => { const li = document.createElement('li'); li.className = 'store-item'; const s = document.createElement('span'); s.className = 'name'; s.textContent = text; li.append(s); box.replaceChildren(li); return li; };
  if (!opfsSupport().getDirectory) { only('このブラウザーでは保存庫（OPFS）が使えません。'); return; }
  let list;
  try { list = await mediaStore.list(); } catch (_) { only('保存庫の一覧を読めませんでした。'); return; }
  // 番号は、動画と音で別々に数える
  const count = { video: 0, audio: 0 };
  rows = list.map((/** @type {any} */ e) => { const audio = isAudioEntry(e), number = ++count[audio ? 'audio' : 'video'], name = (audio ? '音 ' : '動画 ') + number; return { id: e.id, number, audio, name, text: name + '（' + (e.size / 1048576).toFixed(1) + ' MB）', entry: e }; });
  picks = picks.map(p => rows.find(r => r.id === p.id)).filter(r => r !== undefined).map(r => ({ id: r.id, number: r.number }));
  if (!rows.length) {
    const li = only('保存庫に動画がありません。');
    const a = document.createElement('a'); a.href = './media-store-probe.html'; a.textContent = '動画を保存庫に入れるページを開く';
    li.append(a);
  } else {
    box.replaceChildren(...rows.map(r => {
      const li = document.createElement('li'); li.className = 'store-item';
      const s = document.createElement('span'); s.className = 'name'; s.textContent = r.text;
      const b = document.createElement('button'); b.type = 'button'; b.className = r.audio ? 'btn use-bgm' : 'btn pick'; b.textContent = r.audio ? 'BGM に使う' : '選ぶ'; b.setAttribute('aria-label', r.name + (r.audio ? ' を BGM に使う' : ' を選ぶ'));
      if (r.audio) b.addEventListener('click', () => { void exclusive(async () => { const why = ed && ed.session.problems(headFrame()).bgmAdd; if (!ed) say(messageFor('BGM_NEEDS_EDIT')); else if (why) refuse(why); else if (leaveText()) await useBgm(r.entry); }); });
      else b.addEventListener('click', () => { if (picks.length < MAX_PICKS) { picks.push({ id: r.id, number: r.number }); confirming = ''; refresh(); } });
      const d = document.createElement('button'); d.type = 'button'; d.className = 'btn del'; d.textContent = '消す'; d.setAttribute('aria-label', r.name + ' を消す');
      d.addEventListener('click', () => onDelete(r));
      const n = document.createElement('p'); n.className = 'warn del-note'; n.setAttribute('role', 'status'); n.hidden = true;
      li.dataset.id = r.id;
      li.append(s, b, d, n);
      return li;
    }));
  }
  showColorNote();
  redraw();
}

/**
 * 動画を消す。1 回目は、使っているかを調べて知らせるだけ。同じボタンをもう一度押したときに調べ直し、1 回目と同じ様子なら消す。
 * @param {{id: string, number: number, name: string, entry: any}} r
 */
function onDelete(r) {
  void exclusive(async () => {
    const first = deleting && deleting.id === r.id ? deleting : null;
    deleting = null; confirming = '';
    setText($('materialStatus'), '');
    await tidying;
    const other = await busyElsewhere(navigator.locks);
    if (other) { setText($('materialStatus'), messageFor(other)); return; }
    if (await editingElsewhere(navigator.locks, pageId)) { setText($('materialStatus'), messageFor('OTHER_EDITING')); return; } // 別の画面の、まだ書いていない編集・元に戻す分が使っているかもしれない
    if (ed) await ed.saver.flush(); // 書いていない編集があれば、先に枠へ入れる（だめでも、今の編集は usesMedia で調べる）
    const project = ed ? ed.session.project : null;
    const use = await inspectUse({ entry: r.entry, mediaStore, editStore, isEditing: ed ? ed.session.usesMedia : undefined, kept: (lastEdit.read() || { project: null }).project });
    if (use.kind === 'editing' || !first || first.stamp !== use.stamp || first.project !== project) { deleting = { id: r.id, kind: use.kind, stamp: use.stamp, project }; return; }
    let gone = true;
    try { await mediaStore.remove(r.id); } catch (_) { gone = false; }
    await refreshList();
    setText($('materialStatus'), gone ? r.name + ' を消しました。' : messageFor('DELETE_FAILED'));
    if (gone) await stripVisuals.forget(r.entry, rows.map(x => x.entry));
  });
}

/** 選んだ動画を順に開く。1 本でも開けなければ null（今の編集はそのまま）。 @param {any} materials */
async function openPicks(materials) {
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
  const n = ed ? [...new Set(ed.list.filter(m => m.color === 'unknown').map(m => { const r = rows.find(x => x.id === m.storeId); return r ? r.number : m.number; }))].sort((a, b) => a - b) : [];
  $('colorNote').hidden = n.length === 0;
  setText($('colorNote'), n.length ? n.map(x => '動画 ' + x).join('、') + ': 色の情報が無い動画です。書き出すときは、今見えている色のままになります' : '');
}
/** 重い処理を 1 つずつ。 @param {() => Promise<void>} fn */
async function exclusive(fn) {
  if (busy) return;
  busy = true; refresh();
  try { await fn(); } catch (e) { const code = codeOf(e); setText($('materialStatus'), messageFor(code)); openFailures[code] = (openFailures[code] || 0) + 1; } finally { busy = false; uiKey = ''; refresh(); }
}
function hasEdit() { return !!ed || slots.current !== 'empty'; }
/** 1 回目に押したときの、枠の様子を覚える（別の画面が変えていることがあるので、押したときに読み直す）。 */
function seenSlots() { return { mark: ed && ed.mark, token: ed ? null : refreshSlots() }; }
/** もう一度押してもらう。 @param {'start'|'file'} what */
function askAgain(what) { confirming = what; seen = seenSlots(); refresh(); }
/**
 * 今の編集を 1 つ前へ移してよいかを、枠を読み直して確かめる。before: 1 回目の様子（聞いていなければ null）。
 * ok なら token を startAsCurrent に渡す（入れ替える瞬間にも、もう一度比べる）。ask: 聞いていないのに編集があった。changed: 確かめたときと違う。
 * @param {any} before @returns {Promise<{state: 'ok'|'ask'|'changed', token?: any}>}
 */
async function claim(before) {
  const mark = ed && ed.mark;
  if (before && before.mark !== mark) return { state: 'changed' };
  if (before && mark) return { state: 'ok', token: { mark } }; // 開いている編集の枠は、自動保存の係が saveToken で見張っている
  const first = before ? await before.token : null, now = await refreshSlots();
  if (before ? now !== first : hasEdit()) return { state: before ? 'changed' : 'ask' };
  return { state: 'ok', token: { mark: null, token: now } };
}
/** 編集を開き始める・開き終わった（印と鍵）。鍵を持ってから印を付ける: ほかの画面が、印だけを見て「止まった」と間違えないように。 */
const beginOpening = async () => { await editing.hold(); openingMark.set(); };
const endOpening = () => { openingMark.clear(); if (!ed) editing.drop(); };
const onStart = () => {
  if (hasEdit() && confirming !== 'start') { askAgain('start'); return; }
  const before = confirming === 'start' ? seen : null;
  confirming = '';
  void exclusive(async () => {
    const c = await claim(before);
    if (c.state === 'ask') { askAgain('start'); return; }
    if (c.state === 'changed') { setText($('materialStatus'), messageFor('SLOT_CHANGED')); return; }
    const materials = newMaterials();
    await editing.hold(); // 動画を調べている間に、ほかの画面に消されないように
    try {
      const list = await openPicks(materials);
      if (!list) return;
      const project = buildInitialProject(list, newId);
      await beginOpening();
      const code = await startAsCurrent({ project, materials, list, rateNote: frameRateNote, claimed: c.token });
      if (code) { setText($('materialStatus'), messageFor(code)); say(messageFor(code)); return; }
      say(null);
      await firstPicture(); // 映らなければ、理由が上に出る
      picks = []; waiting = null;
      showColorNote();
      setText($('materialStatus'), list.length + ' 本を並べました。');
      window.scrollTo(0, 0);
    } finally { endOpening(); }
  });
};
const onAppend = () => { void exclusive(async () => {
  if (!ed) return;
  const list = await openPicks(ed.materials);
  if (!list || !ed) return;
  let n = 0;
  for (const m of list) {
    // 番号 2（文字のある編集）では、足す動画の音の情報も要る
    const audioStreams = ed && ed.session.project.schemaVersion === 2 ? await ed.materials.audioOf(m) : null;
    if (!ed || !command((s, frame) => s.append(s.project.schemaVersion === 2 ? { ...m.input, audioStreams: audioStreams || m.audioStreams || undefined } : m.input, frame))) break;
    ed.list.push(m); n++; }
  picks = picks.slice(n);
  showColorNote();
  setText($('materialStatus'), n === list.length ? n + ' 本を末尾に足しました。' : n + ' 本を足しました。残りは足せませんでした（理由は上に出ています）。');
}); };

// ---- 保存した編集を開く・枠を動かす ----
/** 枠を読み直す。 @returns {Promise<string|null|undefined>} 今の枠の saveToken */
async function refreshSlots() {
  const [c, p] = /** @type {any[]} */ (await Promise.all([editStore.load(CURRENT), editStore.load(PREVIOUS)]));
  slots = { current: c.status, previous: p.status, token: c.token, broken: c.status === 'unreadable' && c.reason === 'invalid' };
  redraw();
  return c.token;
}
/** 枠への書き込みが 1 回終わった。最初に保存できたときだけ、消されにくくする依頼を出す（断られても続ける）。 @param {{status: string, ms: number}} r */
function wrote(r) {
  storageLog.write(r);
  if (r.status !== 'saved' || persistAsked) return;
  persistAsked = true;
  void mediaStore.requestPersist().then(x => storageLog.persist(x));
}
/** 今の編集を離れる前: まだ書いていない分を書く。だめなら理由の code。 */
async function leaveCurrent() {
  if (!ed) return null;
  if (!textPanel.leave()) return 'TEXT_NOT_ENTERED';
  noteView();
  if (await ed.saver.flush()) return null;
  return ed.saver.status().state === 'conflict' ? 'CONFLICT_FIRST' : 'UNSAVED_CURRENT';
}
/** いまの枠の saveToken。 */
const currentToken = async () => (ed ? ed.saver.token() : (await editStore.load(CURRENT)).token);
/** 枠を動かす。 @param {() => Promise<any>} fn */
async function moveSlots(fn) {
  const t0 = performance.now(), r = await fn();
  wrote({ status: r.status, ms: performance.now() - t0 });
  if (r.status === 'conflict' && ed) ed.saver.markConflict(ed.session.project);
  return r;
}
/** 新しい編集を「今の編集」にする（前のものは 1 つ前へ）。できたら null、だめなら理由の code（今の編集はそのまま）。 @param {any} o openEditor の入力（saver を除く）と、claimed: claim() の token（確かめたときの枠。違っていたら入れ替えない） */
async function startAsCurrent(o) {
  switching = true;
  try {
    const stop = await leaveCurrent();
    if (stop) return stop;
    // 確かめたときに開いていた編集を、この画面で片付けたあとなら、そのとき書き終えた枠
    const token = ed ? ed.saver.token() : o.claimed.mark && closed && closed.mark === o.claimed.mark ? closed.token : o.claimed.token;
    const r = await moveSlots(() => editStore.replace({ project: o.project, expectedToken: token }));
    if (r.status === 'conflict') { await refreshSlots(); return ed ? 'CONFLICT_FIRST' : 'SLOT_CHANGED'; }
    if (r.status !== 'saved' && ed) return 'UNSAVED_CURRENT';
    // 保存できない端末でも編集は始められる。最初に書けたときに、前のものを 1 つ前へ移す
    await openEditor({ ...o, saver: r.status === 'saved' ? { token: r.token, savedAt: r.savedAt } : { token, unsaved: { project: o.project, moveCurrent: true, reason: r.status } } });
    await refreshSlots();
    return null;
  } finally { switching = false; }
}
/** 最初の絵が出る（または失敗する）まで待つ。 */
const firstPicture = async () => { if (ed) await ed.queue.idle(); };

const OPENED = /** @type {Record<string, string>} */ ({ auto: '前回の続きを開きました', button: '前回の続きを開きました', previous: '1 つ前の編集を開きました', file: 'ファイルの編集を開きました', conflict: '保存されている方を開きました', cloud: 'ドライブの編集を開きました' });
/**
 * 保存した編集（枠・ファイル）を開く。全部開けることを確かめてから、枠と画面を入れ替える。だめでも枠は消さない。
 * @param {'auto'|'button'|'previous'|'file'|'conflict'|'cloud'} how @param {number} [relinked] 選び直した本数 @param {any} [fromFile] readEditFile の結果（how が file・cloud のとき。cloud なら、どのファイルかの控え cloud も付く。claimed は claim() の token）
 */
async function openSaved(how, relinked = 0, fromFile = null) {
  const t0 = performance.now();
  waiting = null; opening = true;
  setText($('openStatus'), '編集を開いています…');
  redraw();
  await beginOpening();
  /** @type {string|null} */ let code = null;
  try {
    code = await openSavedInner(how, relinked, fromFile);
    if (code === null) { await firstPicture(); code = ed && ed.queue.isBroken() ? ed.failCode : null; }
  } catch (e) { code = codeOf(e); } finally { opening = false; endOpening(); }
  storageLog.open({ how, ok: code === null, code, ms: performance.now() - t0, relinked });
  await refreshSlots();
  showColorNote();
  const text = code === null ? OPENED[how] + '（元に戻すの履歴は残りません）' : code === 'SLOT_UNREADABLE' && !ed && (how === 'auto' || how === 'button') ? unreadableText() : messageFor(code);
  setText($('openStatus'), text);
  if (code === null) { note(text); window.scrollTo(0, 0); } else say(text);
}
/** @param {string} how @param {number} relinked @param {any} fromFile @returns {Promise<string|null>} 開けたら null */
async function openSavedInner(how, relinked, fromFile) {
  /** @type {any} */
  const from = fromFile ? { status: 'ok', doc: fromFile.doc } : await editStore.load(how === 'previous' ? PREVIOUS : CURRENT);
  if (from.status !== 'ok') return from.status === 'empty' ? 'SLOT_EMPTY' : 'SLOT_UNREADABLE';
  const { project } = from.doc;
  const p = await prepareOpen({ project, store: mediaStore, createMaterials: newMaterials, onProgress: (n, total) => setText($('openStatus'), '編集を開いています…（素材 ' + n + ' / ' + total + '）') });
  if (!p.ok) {
    if (p.missing) { waiting = { missing: p.missing, relinked, resume: n => openSaved(/** @type {any} */ (how), n, fromFile) }; showMissing(p.missing); }
    return p.code;
  }
  const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
  // 開く位置（D-057）: ファイルは、ファイルの中の位置（無ければ先頭）と標準の拡大率。端末に残っている位置は使わない。
  // 枠は、端末に残っている位置。1 つ前の編集で残っていなければ、先頭と標準の拡大率
  await timelineReady;
  const left = fromFile ? null : await editStore.loadView(project.projectId);
  /** 位置 → コマ（範囲外なら最後のコマ。openEditor の clampFrame が直す） */
  const plain = { frame: fromFile && fromFile.timelineUs !== null ? usToFrame(fromFile.timelineUs, seq.frameRate) : 0, pxPerFrame: /** @type {number} */ (standardPx) };
  const next = { project, materials: p.materials, list: p.list, view: left || (fromFile || how === 'previous' ? plain : null), viewSaved: !!left, rateNote: (/** @type {any[]} */ list) => restoredRateNote(seq.frameRate, list), how, cloud: fromFile && fromFile.cloud };
  if (fromFile) return startAsCurrent({ ...next, claimed: fromFile.claimed });
  switching = true;
  try {
    if (how === 'previous') {
      const stop = await leaveCurrent();
      if (stop) return stop;
      const token = await currentToken();
      const r = await moveSlots(() => editStore.swap({ expectedToken: token, expectedPreviousToken: from.token }));
      if (r.status !== 'saved') return r.status === 'conflict' ? 'SLOT_CHANGED' : 'UNSAVED_CURRENT';
    }
    await openEditor({ ...next, saver: { token: from.token, savedAt: from.doc.savedAt } });
  } finally { switching = false; }
  return null;
}

/** ドライブから読んだ編集を、「ファイルから開く」と同じ道で開く。 @param {string} text @param {any} link ドライブのどのファイルか @param {any} claimed claim() の token @returns {Promise<boolean>} ほかの処理の途中なら false */
async function openFromCloud(text, link, claimed) {
  if (busy) return false;
  confirming = '';
  await exclusive(async () => {
    const r = await readEditFile({ size: new TextEncoder().encode(text).length, text: async () => text });
    if (!r.ok) { setText($('openStatus'), messageFor(r.code)); say(messageFor(r.code)); return; }
    await openSaved('cloud', 0, { ...r, cloud: link, claimed });
  });
  return true;
}

// ---- 動画の書き出し ----
/** 解読器を手放すときに、全部のクリップを後ろへずらす量。先頭が長い隙間になり、読み手もコマも要らなくなる（次のクリップの準備も始まらない長さ）。 */
const PARK_US = 10000000;
const playlistOf = (/** @type {any} */ e) => anyProjectToPlaylist(e.session.project, { sourceKeyOf: a => a.id });
/** 編集・再生を止めて fn（書き出し）を動かし、終わったら同じ位置に戻す。 @param {(ctx: {fileOf: (key: string) => Blob, saved: boolean}) => Promise<void>} fn */
function exportVideo(fn) {
  void exclusive(async () => {
    if (!ed) return;
    commitText();
    if (dragging() || !ed.bridge.halt()) { refuse('TOUCHING'); return; }
    stopPlayback(true);
    say(null);
    const e = ed;
    // 文字のある編集は、文字の形を読めなければ始めない（前に書き出した動画も消さない）
    exporting = true; refresh(); // 待っている間に、再生・編集を始めさせない
    if (e.session.texts.length && !(await e.texts.load().catch(() => ({ ok: false }))).ok) { exporting = false; e.fontFailed = true; setText($('exportStatus'), exportMessage('TEXT_FONT_FAILED')); say(messageFor('TEXT_FONT_FAILED')); return; }
    cloud.hold(true); // 書き出しの間は送らない
    try {
      noteView();
      const saved = await e.saver.flush(); // 保存できなくても書き出しは続ける（保存の失敗は上に出ている）
      await stripVisuals.hold('export');
      await stopping; await e.queue.idle();
      // 再生用の解読器を手放す: 先頭が隙間の再生リストに替えて、その先頭へ（元の動画は開いたまま）
      const { textTracks: _, audio: __, ...pl } = playlistOf(e);
      e.queue.setPlaylist({ ...pl, durationUs: pl.durationUs + PARK_US, clips: pl.clips.map((/** @type {any} */ c) => ({ ...c, timelineStartUs: c.timelineStartUs + PARK_US, timelineEndUs: c.timelineEndUs + PARK_US })) }, 0);
      await e.queue.idle();
      await fn({ fileOf: e.materials.fileOfAsset, saved });
    } finally {
      exporting = false;
      cloud.hold(false);
      if (ed === e) { loadPlaylist(e.bridge.getFrame()); await e.queue.idle(); }
      stripVisuals.release('export');
    }
  });
}
const exportPanel = createExportPanel({
  $, store: exportStore, log: exportLog, run: exportVideo, createOpener: mediaSourceOpener, getTesting: () => testing, getTexts: () => (ed ? ed.texts : undefined),
  getPlan: () => (ed && ed.session.clips.length ? { playlist: playlistOf(ed), project: ed.session.project, unknownColor: usesUnknownColor(ed.session.project, ed.session.clips) } : null)
});

// ---- 動画の取り込み・選び直し ----
/** @param {any[]} missing */
function showMissing(missing) {
  $('missingList').replaceChildren(...missing.map(m => {
    const li = document.createElement('li'); li.className = 'store-item';
    const sec = Math.round(m.durationUs / 1e6);
    li.textContent = (m.audio ? '音 ' : '動画 ') + m.number + '（約 ' + (m.sizeBytes < 1e6 ? '1 MB 未満' : Math.round(m.sizeBytes / 1e6) + ' MB') + '・' + Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒）';
    return li;
  }));
  $('relinkBtn').hidden = missing.every(m => m.audio); $('relinkAudioBtn').hidden = !missing.some(m => m.audio);
}
const importVideo = (/** @type {File} */ file) => importMedia(file, false);
/**
 * 動画（audio なら音のファイル）を 1 本、保存庫へ取り込む。使えない動画は、写し始める前に断る。同じ動画が前からあれば、取り込んだ方だけを消して、前からある方を返す。だめなら null。
 * @param {File} file @param {boolean} audio @returns {Promise<{entry: any, duplicate: boolean, left: boolean}|null>}
 */
async function importMedia(file, audio) {
  const t0 = performance.now(), ctl = importCtl = new AbortController();
  $('importBar').value = 0;
  setText($('importText'), audio ? '音を調べています…' : '動画を調べています…');
  redraw();
  /** @type {string|null} */ let code = null;
  /** @type {{entry: any, duplicate: boolean, left: boolean}|null} */ let got = null;
  try {
    let mime = file.type;
    if (audio) mime = audioMime((await inspectAudio(file)).stream.codec); else await checkBeforeImport(file, { inspect, signal: ctl.signal });
    const { entry: added } = await mediaStore.importFile(file, {
      signal: ctl.signal, mime,
      onProgress: p => { $('importBar').value = p.total ? p.bytes / p.total : 1; setText($('importText'), '取り込んでいます… ' + (p.bytes / 1048576).toFixed(1) + ' / ' + (p.total / 1048576).toFixed(1) + ' MB'); }
    });
    got = await dropDuplicate(mediaStore, added);
  } catch (e) { code = importCodeOf(e); } finally { importCtl = null; }
  storageLog.imported(performance.now() - t0, code);
  setText($('importText'), code !== null ? messageFor(code) : got && got.duplicate ? messageFor(got.left ? 'DUPLICATE_MEDIA_LEFT' : audio ? 'DUPLICATE_AUDIO' : 'DUPLICATE_MEDIA') : audio ? '音を取り込みました。' : '動画を取り込みました。');
  if (got) await refreshList();
  redraw();
  return got;
}
/** @param {string} code @param {boolean} audio */
const wrongText = (code, audio) => (audio ? messageFor(code).replace('別の動画', '別の音') : messageFor(code));
/** 足りない動画（audio なら音）を選び直す。違うものなら、今取り込んだ分だけを消す。 @param {File} file @param {boolean} [audio] */
async function relink(file, audio = false) {
  const w = waiting;
  if (!w) return;
  const same = w.missing.filter(m => !!m.audio === audio && m.sizeBytes === file.size);
  if (!same.length) { const t = wrongText('WRONG_SIZE', audio); setText($('importText'), t); setText($('openStatus'), t); return; }
  const got = await importMedia(file, audio);
  if (!got) { setText($('openStatus'), $('importText').textContent); return; }
  const { entry } = got;
  if (!same.some(m => sameMedia(m.fingerprint, entry))) {
    let code = 'WRONG_MEDIA';
    // 前からある動画と同じだったときは、取り込んだ方はもう消えている。前からある方は消さない
    if (got.duplicate) code = got.left ? 'WRONG_MEDIA_LEFT' : code;
    else try { await mediaStore.remove(entry.id); } catch (_) { code = 'WRONG_MEDIA_LEFT'; }
    await refreshList();
    setText($('importText'), wrongText(code, audio)); setText($('openStatus'), wrongText(code, audio));
    return;
  }
  await w.resume(w.relinked + 1);
}

// ---- つなぐ ----
// ほかのボタンなどを押したら、入力中の文を先に入れる（iPad では、ボタンを押しても欄から抜けないことがある）
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a, input, label')) commitText(); }, true);
// 「消す」のあとに、ほかのボタンなどを押したら、1 回目からやり直しにする
document.addEventListener('click', e => {
  const b = deleting && e.target instanceof Element ? e.target.closest('button, a, input, label') : null;
  if (b && !(b.classList.contains('del') && b.closest('.store-item')?.getAttribute('data-id') === /** @type {any} */ (deleting).id)) { deleting = null; refresh(); }
}, true);
$('playBtn').addEventListener('click', onPlayButton);
$('soundResetBtn').addEventListener('click', onSoundReset);
$('undoBtn').addEventListener('click', () => command((s, f) => s.undo(f)));
$('redoBtn').addEventListener('click', () => command((s, f) => s.redo(f)));
$('splitBtn').addEventListener('click', () => command((s, f) => s.split(f)));
$('deleteBtn').addEventListener('click', () => command((s, f) => s.deleteSelected(f)));
$('prevBtn').addEventListener('click', () => command((s, f) => s.movePrev(f)));
$('nextBtn').addEventListener('click', () => command((s, f) => s.moveNext(f)));
$('textAddBtn').addEventListener('click', onAddText);
$('bgmAddBtn').addEventListener('click', () => { const why = ed ? ed.session.problems(headFrame()).bgmAdd : 'BGM_NEEDS_EDIT'; if (why) refuse(why); else $('bgmInput').click(); });
$('soundBtn').addEventListener('click', () => {
  if (!ed || !leaveText()) return;
  const open = !$('soundPanel').hidden;
  soundOpen = !open;
  if (open) ed.session.selectBgm(null); else if (ed.session.selectedText()) ed.session.selectText(null);
  refresh();
});
$('rippleBox').checked = ripple.get();
$('rippleBox').addEventListener('change', () => { ripple.set($('rippleBox').checked); if (ed) ed.strip.cancelTrim(); refresh(); });
$('startBtn').addEventListener('click', onStart);
$('appendBtn').addEventListener('click', onAppend);
$('clearPickBtn').addEventListener('click', () => { picks = []; confirming = ''; refresh(); });
$('refreshBtn').addEventListener('click', () => { void refreshList(); });
$('closeBtn').addEventListener('click', () => { void exclusive(async () => {
  if (!ed) return;
  if (!textPanel.leave()) { setText($('materialStatus'), messageFor('TEXT_NOT_ENTERED')); return; }
  noteView();
  const force = confirming === 'close';
  confirming = '';
  if (!await ed.saver.flush() && !force) { confirming = 'close'; setText($('materialStatus'), '保存できていない編集があります。片付けると消えます。ファイルに書き出すか、よければ、もう一度押してください。'); return; }
  await closeEditor();
  editing.drop();
  await refreshSlots();
  showColorNote();
  const r = last.resourcesAfterClose;
  setText($('materialStatus'), '片付けました。');
  setText($('resourceText'), '片付け後の資源: 音のノード ' + r.audioNodes + '・持っているコマ ' + r.framesHeld + '・読み手 ' + r.readers + '・開いている動画 ' + r.inputs + '・タイマー ' + (r.raf + r.timers) + '・音の部品 ' + r.audioContext);
}); });
$('saveBtn').addEventListener('click', () => {
  download(JSON.stringify(report(), null, 2), 'vs02c-editor.json');
});
/** @param {string} text @param {string} name */
function download(text, name) {
  startJsonDownload({
    text, filename: name,
    resources: /** @type {any} */ ({ createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) }),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
}
$('exportBtn').addEventListener('click', () => {
  if (!ed) return;
  const text = editFileText(ed.session.project, Date.now(), headUs());
  if (!text) { say(messageFor('PROJECT_INVALID')); return; }
  download(text, editFileName(new Date()));
  storageLog.exported();
  setText($('openStatus'), '編集のファイルを書き出しました（動画そのものは入っていません）。');
});
$('resumeBtn').addEventListener('click', () => { confirming = ''; void exclusive(async () => {
  if (stuck) { // 閉じる直前の編集を、先に戻してみる
    if (await pickUp() === 'failed') {
      if (stuck === 1) { stuck = 2; setText($('openStatus'), messageFor('LAST_EDIT_GIVE_UP')); say(messageFor('LAST_EDIT_GIVE_UP')); return; }
      lastEdit.drop();
    }
    stuck = 0;
  }
  await openSaved('button');
}); });
$('previousBtn').addEventListener('click', () => { confirming = ''; void exclusive(() => openSaved('previous')); });
$('openFileBtn').addEventListener('click', () => {
  if (hasEdit() && confirming !== 'file') { askAgain('file'); return; }
  // 2 回目: 選ぶ画面は、押したその場でしか開けない。枠が変わっていないかは、選んだあとに確かめる
  if (confirming === 'file' || fileNext) { fileSeen = fileNext ? { mark: null, token: null } : seen; fileNext = false; confirming = ''; refresh(); $('editInput').click(); return; }
  void exclusive(async () => {
    if ((await claim(null)).state === 'ask') { askAgain('file'); return; } // 別の画面が、編集を始めていた
    fileSeen = { mark: null, token: null };
    if (navigator.userActivation && !navigator.userActivation.isActive) { fileNext = true; setText($('openStatus'), 'もう一度「ファイルから開く」を押してください。'); return; } // 読むのに時間がかかり、押したことにならなくなった
    $('editInput').click();
  });
});
$('takeSavedBtn').addEventListener('click', () => {
  if (confirming !== 'take') { confirming = 'take'; refresh(); return; }
  confirming = '';
  void exclusive(() => openSaved('conflict'));
});
$('keepMineBtn').addEventListener('click', () => { confirming = ''; void exclusive(async () => {
  if (!ed) return;
  ed.moving = true; // 書けるまでは、枠の中身は別の画面のもの（閉じるときの控えを残さない）
  if (await ed.saver.keepMine()) { waiting = null; note('この画面の内容を保存しました。'); }
  else if (ed && ed.saver.status().state === 'conflict') { setText($('openStatus'), messageFor('KEEP_MINE_FAILED')); say(messageFor('KEEP_MINE_FAILED')); }
  await refreshSlots();
}); });
$('importBtn').addEventListener('click', () => $('videoInput').click());
$('relinkBtn').addEventListener('click', () => $('relinkInput').click());
$('relinkAudioBtn').addEventListener('click', () => $('relinkAudioInput').click());
$('cancelMissingBtn').addEventListener('click', () => { waiting = null; redraw(); });
$('cancelImportBtn').addEventListener('click', () => { if (importCtl) importCtl.abort(); });
/** 選ばれたファイル 1 つを受け取る（同じファイルをもう一度選べるように、すぐ空にする）。 @param {string} id @param {(f: File) => Promise<void>} fn */
const onPick = (id, fn) => $(id).addEventListener('change', () => { const f = $(id).files[0]; $(id).value = ''; if (f) void exclusive(() => fn(f)); });
onPick('videoInput', async f => { if (await importVideo(f) && waiting) await waiting.resume(waiting.relinked); });
onPick('relinkInput', f => relink(f));
onPick('relinkAudioInput', f => relink(f, true));
onPick('bgmInput', addBgm);
onPick('editInput', async f => {
  setText($('openStatus'), 'ファイルを確かめています…');
  const r = await readEditFile(f);
  storageLog.fileRead(r.ok ? null : r.code);
  if (!r.ok) { setText($('openStatus'), messageFor(r.code)); say(messageFor(r.code)); return; }
  const c = fileSeen ? await claim(fileSeen) : { state: 'ok', token: { mark: ed && ed.mark, token: await currentToken() } };
  fileSeen = null;
  if (c.state !== 'ok') { setText($('openStatus'), messageFor('SLOT_CHANGED')); say(messageFor('SLOT_CHANGED')); return; }
  await openSaved('file', 0, { ...r, claimed: c.token });
});
/** その画面が、もう編集を開いていないか。 @param {string} id */
const gone = id => editingGone(navigator.locks, id);
/** 閉じる直前の編集が残っていれば、枠へ戻す。 */
const pickUp = () => pickUpLastEdit({ box: lastEdit, store: editStore, isGone: gone });
/** 待たずに保存を始める（ページが隠れる・閉じるとき）。まだ書き終わっていなければ、その場で書ける控えも残す（書き終わったら消える）。 */
const saveNow = () => {
  if (!ed) return;
  commitText();
  noteView(); void ed.saver.flush();
  if (['saving', 'failed'].includes(ed.saver.status().state) && !ed.moving) lastEdit.keep(ed.session.project, [ed.saver.token(), lastToken]);
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { stopPlayback(true); if (ed) { ed.engine.markAudioStale(); keepPlayLog(); } refresh(); saveNow(); } else cloud.resume(); });
connectivity.subscribe(s => cloud.setOnline(s !== 'offline'));
cloud.start(); // 使っている端末だけ、ログインの部品を読む（窓は開かない）
// 再読み込み・別のページへの移動: pagehide では書き終わる前にページが消えることがあるので、その手前でも書き始める（確認の画面は出さない）。
// それでも間に合わなかった分は、saveNow が残した控えから、次に開いたときに拾う（VS-14。下の pickUpLastEdit）
window.addEventListener('beforeunload', saveNow);
window.addEventListener('pagehide', e => { saveNow(); if (!e.persisted) { exportPanel.cancel(); void closeEditor(true); } editing.drop(); });
window.addEventListener('pageshow', e => { if (e.persisted && ed) void editing.hold(); }); // 「戻る」で、残っていたページに戻った（離れている間は鍵を持たない）
window.addEventListener('resize', fitFrame);
window.addEventListener('orientationchange', () => setTimeout(fitFrame, 200));
void timelineReady.then(() => {
  // タイムラインの幅・高さが変わったら合わせ直す（変えるのは次の画面の更新で。ResizeObserver の中で変えると警告が出るため）
  const ro = new ResizeObserver(() => requestAnimationFrame(fitFrame));
  ro.observe(/** @type {any} */ (frameEl.contentDocument).documentElement);
  ro.observe($('work'));
});
// 前に書き出した動画と作りかけ・書きかけの取り込みを片付ける（ほかのタブが書き出し中・取り込み中なら、その分は何もしない。それを見分ける鍵が無いブラウザーでは、取り込みの片付けはしない）
tidying = Promise.all([exportStore.cleanUp(), opfsSupport().locks ? mediaStore.cleanupIncomplete().catch(() => null) : null]);
void exclusive(async () => {
  await refreshList();
  const picked = await pickUp();
  await refreshSlots();
  const alive = (await Promise.all(openingMark.owners().map(async id => (id !== '' && !await gone(id) ? [id] : [])))).flat(); // 今まさに開いている、ほかの画面
  const stopped = openingMark.left(alive); // 枠が空でも調べる（見つけた印は、次に開けたときに消える）
  if (picked === 'failed') { stuck = 1; setText($('openStatus'), messageFor('LAST_EDIT_FAILED')); say(messageFor('LAST_EDIT_FAILED')); return; } // 自動で開くと、続きの編集で戻せなくなる
  if (slots.current === 'unreadable') setText($('openStatus'), unreadableText());
  if (slots.current !== 'ok') return;
  if (stopped) { setText($('openStatus'), '前に編集を開いている途中で止まったようなので、自動では開きませんでした。「続きを開く」で開けます。'); return; }
  await openSaved('auto');
});
// 試験（headless Chromium）から状態を読むための窓口。画面の動きには使わない
/** @type {any} */ (window).__editorPage = { get: () => ed, report, isPlaying: () => playing, visuals: stripVisuals, setTesting: (/** @type {any} */ v) => { testing = v; } };
