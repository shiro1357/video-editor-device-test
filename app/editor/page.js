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
// 重ねた写真（VS-47）: 欄と画面の上の指の操作は photo-panel.js、帯は photo-strip.js。描くのは再生・書き出しと同じ関数（playback/draw-scene.js）。
// 写真（VS-26）: 1 枚の場面として、今の場面のすぐ後ろに足す。写真のファイルも同じ保存庫に置く。部品は app/image。
// クラウド保存（VS-05）: 係は cloud-control.js、画面は cloud-panel.js。ここは、端末内の保存の様子・編集の入れ替わり・書き出し中を知らせるだけ。ドライブから開くときは「ファイルから開く」と同じ道（openSaved）を通る。
// 分け方（VS-30）: ここは部品を作ってつなぐ所・表示・再生・タイムラインと映像の合わせ。開く片付ける open-close.js、保存した編集を開く slots-open.js、素材の欄 materials-panel.js、
//   取り込み importing.js、書き出し exporting.js、欄のつなぎ text-wiring.js・sound-wiring.js・image-wiring.js。分けた部品と一緒に使う値は、入れ物 page に置く。
import { createMediaStore, createOpfsBackend, opfsSupport } from '../media-store/index.js';
import { createEditLibrary, createEditStore, createIdbBackend, editFileName, editFileText, readEditFile } from '../edit-store/index.js';
import { inspectAudioFile, inspectSource, loadMediabunny, anyProjectToPlaylist } from '../playback/index.js';
import { createExportStore } from '../export/index.js';
import { frameToUs } from '../edit-core/index.js';
import { startJsonDownload } from '../preview/save-json.js';
import { createConnectivity } from '../pwa/connectivity.js';
import { readAudioStreams } from './audio-info.js';
import { cloudName, createCloudControl } from './cloud-control.js';
import { syncHome } from '../share/home-sync.js';
import { md5 } from '../cloud-store/md5.js';
import { googleMedia, googleParts } from './cloud-google.js';
import { createCloudLog } from './cloud-log.js';
import { createCloudPanel } from './cloud-panel.js';
import { createCloudSettings } from './cloud-settings.js';
import { createDesktopInput, dropKind } from './desktop.js';
import { clipIn, insertBefore } from './place.js';
import { createDriveMediaPanel } from './drive-media-panel.js';
import { createImportFrom } from '../ui2/import-from.js';
import { createLibrarySyncPanel } from '../ui2/library-sync-panel.js';
import { createDriveManager } from '../ui2/drive-manager.js';
import { createExportLog } from './export-log.js';
import { createExporting } from './exporting.js';
import { createImageWiring } from './image-wiring.js';
import { createImporting, KIND_NAME } from './importing.js';
import { createLibraryPanel } from './library-panel.js';
import { createLookWiring } from './look-panel.js';
import { createPhotoWiring } from './photo-panel.js';
import { createSpeedWiring, speedSoundText, speedText } from './speed-panel.js';
import { speedValue } from '../project/speed.js';
import { createMaterialsPanel, MAX_PICKS } from './materials-panel.js';
import { createOpenClose } from './open-close.js';
import { createSlotsOpen } from './slots-open.js';
import { createSoundWiring } from './sound-wiring.js';
import { createStartPanel } from './start-panel.js';
import { createTextWiring } from './text-wiring.js';
import { createVoicePanel } from './voice-panel.js';
import { createLastEdit, pickUpLastEdit } from './last-edit.js';
import { createMaterials } from './materials.js';
import { createPlayLog } from './play-log.js';
import { createStorageLog } from './storage-log.js';
import { createEditingLock, DELETE_TEXT, editingElsewhere, editingGone } from './stored-media.js';
import { createOpeningMark, createRippleSetting } from './settings.js';
import { secondsText } from './clip-strip.js';
import { createStripVisuals } from './strip-visuals.js';
import { frameForPlayback, seekUsForFrame } from './frames.js';
import { codeOf, messageFor, saveReason } from './messages.js';
import { buildEditorReport } from './report.js';
import { EDITOR_VERSION } from './version.js';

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
const cloud = createCloudControl({ ...googleParts(), settings: createCloudSettings(() => window.localStorage), log: cloudLog, isOnline: () => connectivity.get() !== 'offline', onChange: () => { cloudPanel.draw(); driveMedia.draw(); librarySync.draw(); driveManager?.draw(); } });
const cloudPanel = createCloudPanel({ $, control: cloud, now: () => Date.now(), isBusy: () => page.busy || page.switching || page.exporting, hasEdit: () => hasEdit(), getProject: () => (page.ed ? page.ed.session.project : null), openId: () => (page.ed ? page.ed.session : null), seen: () => seenSlots(), claim: before => claim(before), open: (text, link, claimed) => openFromCloud(text, link, claimed) });

const driveMedia = createDriveMediaPanel({ $, control: cloud, createMedia: googleMedia, mediaStore, backend: createOpfsBackend(), inspectAudio, newId, getProject: () => (page.ed ? page.ed.session.project : null), getWaiting: () => page.waiting, isBusy: () => page.busy, isExporting: () => page.exporting, run: fn => exclusive(fn), refreshList: () => refreshList() });
const librarySync = createLibrarySyncPanel({ control: cloud, createMedia: googleMedia, newId, isBusy: () => page.busy || page.exporting, isExporting: () => page.exporting });
createImportFrom({ isBusy: () => page.busy || page.switching || page.exporting }); // ファイルを選ぶ画面（端末・ドライブ。D-162）

/** ここと、分けた部品（importing.js など）が一緒に使う値の入れ物。画面の外（window）には出さない。秘密（ドライブの許可・クライアント ID）は入れない */
const page = {
  /** 開いている編集（部品一式）。 @type {{session: any, engine: any, queue: any, bridge: any, strip: any, textStrip: any, bgmStrip: any, voiceStrip: any, photoStrip: any, texts: any, fontFailed: boolean, raf: number, list: any[], materials: any, saver: any, rateNote: (list: any[]) => any, failCode: string|null, mark: object, moving: boolean}|null} texts: 文字を描くもの（フォントを持つ）。fontFailed: フォントを読めなかった。mark: この編集の印。moving: 最初に書けたとき、枠の前の中身を 1 つ前へ移す（まだ移していない） */
  ed: null,
  /** 動画が足りなくて待っている編集 @type {{missing: any[], relinked: number, resume: (relinked: number) => Promise<void>}|null} */
  waiting: null,
  /** 取り込んでいる途中なら、中止の口 @type {AbortController|null} */
  importCtl: null,
  /** 再生を止めている途中。終わるまでシークを始めない @type {Promise<any>} */
  stopping: Promise.resolve(),
  /** 動画を書き出している途中（この間は編集も再生も受け付けない） */
  exporting: false,
  /** 試験（headless Chromium）のときだけ使う差し替え。ふだんは undefined @type {any} */
  testing: undefined,
  /** 保存庫の中身。kind: video・audio（BGM に使う）・image（場面にする写真） @type {{id: string, number: number, kind: 'video'|'audio'|'image', name: string, text: string, entry: any}[]} */
  rows: [],
  /** 選んだ動画（並べる順） @type {{id: string, number: number}[]} */
  picks: [],
  /** もう一度押すのを待っている操作 @type {''|'start'|'file'|'take'|'close'} */
  confirming: '',
  /** 「新規プロジェクト」で入れた名前（無ければ null。ui2/project-panel.js が入れる） @type {string|null} */
  newName: null,
  /** 1 回目に押したときの、枠の様子（confirming と対） @type {any} */
  seen: null,
  /** 動画の「消す」を 1 回押したあと（もう一度押すのを待っている・消せない理由を見せている） @type {{id: string, kind: 'editing'|'slot'|'unknown'|'free', stamp: string, project: any}|null} */
  deleting: null,
  /** 起動時の片付け（書きかけの取り込み・前の書き出し）が終わるまで。画面はこれを待たない @type {Promise<any>} */
  tidying: Promise.resolve(),
  /** 重い処理の途中 */
  busy: false,
  /** 編集を入れ替えている途中（この間は編集の操作を受け付けない） */
  switching: false,
  /** 保存した編集を開いている途中 */
  opening: false,
  /** ページを開いたときの、タイムラインの拡大率（標準。ファイルから開いたときに戻す値） @type {number|null} */
  standardPx: null,
  /** 枠の様子（読んだときのもの）。token: 今の枠の saveToken。broken: 今の枠の中身が壊れている（読み直しても開けない） @type {{current: string, previous: string, token: string|null|undefined, broken: boolean}} */
  slots: { current: 'empty', previous: 'empty', token: null, broken: false },
  /** この画面が最後に片付けた編集と、そのときの枠の saveToken @type {{mark: object, token: string|null|undefined}|null} */
  closed: null,
  /** 再生を頼まれていて、映像の準備を待っている */
  wantPlay: false,
  /** 再生中（engine の知らせで変わる） */
  playing: false,
  /** 再生を始めている途中 */
  startingPlay: false,
  /** 帯で長さを調整している途中の値 @type {any} */
  trimPlan: null,
  /** 文字の帯で動かしている途中の値 @type {any} */
  textPlan: null,
  /** BGM の帯で動かしている途中の値 @type {any} */
  bgmPlan: null,
  /** 声の帯で動かしている途中の値 @type {any} */
  voicePlan: null,
  /** 写真の帯で動かしている途中の値 @type {any} */
  photoPlan: null,
  /** 「文字の帯」を出したか（編集を開いている間は、出したままにする。元に戻すたびに、押す場所がずれないように） */
  textRowShown: false,
  /** 画面に、文字の見本（入力中・動かしている途中）を出しているか */
  previewing: false,
  /** 片付けた後の記録のもと @type {any} */
  last: null,
  /** 「音量」を押して、音の欄を開いているか（BGM を選んでいる間は、いつも出る） */
  soundOpen: false,
  /** 「速さ」を押して、速さの欄を開いているか */
  speedOpen: false,
  /** 新しい編集画面の右の欄: 音・速さ・見せ方の欄を、選んだ物に合わせて全部いっしょに出す（ボタンで 1 つずつ開くのは editor.html） */
  together: !!document.querySelector('[data-panels="together"]')
};
/** ドライブのデータの管理（ui2/drive-manager.js）。下で作る @type {any} */ let driveManager = null;
/** 編集の一覧（library-panel.js）。下で作る @type {any} */ let libraryPanel = null;
/** 閉じる直前の編集を、まだ枠へ戻せていない（空き不足など）。2: もう一度押すと捨てる、と知らせた */ let stuck = 0;
/** ファイルを選びに行く前に確かめた、枠の様子 @type {any} */ let fileSeen = null;
/** @type {Record<string, number>} */ const openFailures = {};

/** @param {any} el @param {string} v */
const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };
/** @param {string|null} text */
const say = text => { $('message').classList.remove('note'); setText($('message'), text || ''); };
/** 失敗ではない知らせ。 @param {string} text */
const note = text => { say(text); $('message').classList.add('note'); };

/** 新しい編集画面で選んでいる重ねた動画の id（今の編集の部品は、重ねた動画を選べない）。無ければ null。 @param {any} s */
const overlayVideoSel = s => {
  const id = /** @type {any} */ (window).__ui2Tracks?.videoSel();
  return s && id && !(s.selectedId || s.selectedPhotoId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId) ? id : null;
};

// ---- 表示 ----
const startPanel = createStartPanel({ document, page, onShow: () => requestAnimationFrame(() => fitFrame()) });
let uiKey = '';
function refresh() {
  stripVisuals.playing(page.playing || page.startingPlay || page.wantPlay); // 早く返る所より前
  driveMedia.draw();
  const s = page.ed && page.ed.session;
  if (page.deleting && page.deleting.project !== (s ? s.project : null)) page.deleting = null; // 編集が変わったら、1 回目から
  const frame = page.ed ? page.ed.bridge.getFrame() : 0;
  const sel = s ? s.selected() : null;
  const key = [!!page.ed, page.busy, page.playing, page.wantPlay, frame, ripple.get(), sel && sel.id, page.picks.length, page.confirming, page.trimPlan && page.trimPlan.deltaUs, !!page.importCtl, page.deleting && page.deleting.stamp, s && s.selectedTextId, s && s.selectedBgmId, page.soundOpen, page.bgmPlan && page.bgmPlan.startUs + '-' + page.bgmPlan.endUs, page.textPlan && page.textPlan.startUs + '-' + page.textPlan.endUs, page.switching, page.exporting, page.ed && page.ed.fontFailed, page.ed && page.ed.texts.isReady(), s && s.selectedPhotoId, page.photoPlan && page.photoPlan.startUs + '-' + page.photoPlan.endUs, overlayVideoSel(s)].join('|');
  if (key === uiKey && s && lastProject === s.project) return;
  uiKey = key; lastProject = s ? s.project : null;
  startPanel.update();
  /** @type {any} */
  const p = s ? s.problems(frame) : null;
  const on = (/** @type {string} */ id, /** @type {string} */ k) => { $(id).disabled = !p || p[k] !== null; };
  on('playBtn', 'play'); on('undoBtn', 'undo'); on('redoBtn', 'redo'); on('splitBtn', 'split'); on('deleteBtn', 'delete'); on('prevBtn', 'movePrev'); on('nextBtn', 'moveNext');
  if (overlayVideoSel(s)) $('deleteBtn').disabled = page.busy || page.exporting;
  $('textAddBtn').disabled = page.busy || !p || p.textAdd !== null;
  $('imageAddBtn').disabled = page.busy || !p;
  $('photoAddBtn').disabled = page.busy || !p || p.photoAdd !== null;
  if ($('photoRow').hidden !== !(s && s.photos.length)) $('photoRow').hidden = !(s && s.photos.length);
  if (s && (s.texts.length || s.bgms.length)) page.textRowShown = true;
  if ($('textRow').hidden !== !page.textRowShown) $('textRow').hidden = !page.textRowShown;
  $('bgmAddBtn').disabled = page.busy || !p || p.bgmAdd === 'NO_CLIPS';
  drawSound(s);
  voicePanel.draw(s);
  speedWiring.draw(s);
  lookWiring.draw(s, frame);
  const st = s ? s.selectedText() : null, headAt = s ? frameToUs(s.clampFrame(frame), s.frameRate) : 0, shown = !!st && st.timelineStartUs <= headAt && headAt < st.timelineEndUs;
  textPanel.update(st && { id: st.id, clip: st.clip, size: s.size }, { shown, locked: page.switching || page.exporting });
  const photo = photoWiring.draw(s, frame);
  $('screenBox').classList.toggle('movable', shown || photo);
  setText($('playBtn'), page.playing || page.wantPlay ? '一時停止' : '再生');
  $('startBtn').disabled = page.busy || page.picks.length === 0;
  $('appendBtn').disabled = page.busy || page.picks.length === 0 || !page.ed;
  $('clearPickBtn').disabled = page.busy || page.picks.length === 0;
  $('refreshBtn').disabled = page.busy;
  $('closeBtn').disabled = page.busy || !page.ed;
  for (const b of document.querySelectorAll('.pick')) /** @type {any} */ (b).disabled = page.busy || page.picks.length >= MAX_PICKS;
  for (const li of /** @type {any} */ (document.querySelectorAll('#storeList .store-item[data-id]'))) {
    const d = page.deleting && page.deleting.id === li.dataset.id ? page.deleting : null, b = li.querySelector('.del'), n = li.querySelector('.del-note');
    b.disabled = page.busy;
    setText(b, d && d.kind !== 'editing' ? 'もう一度押して消す' : '消す');
    n.hidden = !d;
    const row = page.rows.find(r => r.id === li.dataset.id);
    setText(n, d ? (row && row.kind !== 'video' ? DELETE_TEXT[d.kind].replaceAll('動画', KIND_NAME[row.kind]) : DELETE_TEXT[d.kind]) : '');
  }
  setText($('startBtn'), page.confirming === 'start' ? '1 つ前に移して始める' : 'この動画で始める');
  $('confirmText').hidden = page.confirming !== 'start';
  setText($('confirmText'), page.confirming === 'start' ? MOVE_TEXT : '');
  refreshStorage();
  setText($('pickText'), page.picks.length ? '並べる順: ' + page.picks.map(x => '動画 ' + x.number).join(' → ') : 'まだ選んでいません。');
  const empty = !!s && s.clips.length === 0;
  exportPanel.update(!!s && !empty && !page.busy, s ? s.project : null);
  $('screenText').hidden = !!s && !empty;
  setText($('screenText'), empty ? (p.undo === null ? 'クリップがありません（「元に戻す」で戻せます）' : 'クリップがありません。下の「素材」で動画を足せます。')
    : page.opening ? '保存した編集を開いています…' : page.slots.broken ? brokenText() : page.slots.current !== 'empty' ? '保存した編集があります。下の「続きを開く」を押してください。' : '下の「素材」で動画を選んで「この動画で始める」を押してください。');
  // 選んでいるクリップの長さ・元の動画の位置（長さ調整の途中なら、その値）
  const imageLength = (/** @type {any} */ c) => '画像・長さ ' + secondsText(c.timelineEndUs - c.timelineStartUs);
  // 長さは帯の上の長さ（速さを変えた場面は、元の動画の位置の幅と違う）
  const videoText = (/** @type {any} */ c) => {
    const speed = speedValue(c);
    return '長さ ' + secondsText(c.timelineEndUs - c.timelineStartUs) + '・元の動画の位置 ' + secondsText(c.sourceInUs) + ' 〜 ' + secondsText(c.sourceOutUs) +
      (speed === 1 && !c.speedCurve ? '' : '・速さ ' + (c.speedCurve ? 'カーブ（平均 ' + speedText(speed) + '）' : speedText(speed)) + '・' + speedSoundText(speed));
  };
  if (page.trimPlan) {
    const c = page.trimPlan.clip;
    if (c.kind === 'image') setText($('infoText'), imageLength(c));
    else setText($('infoText'), videoText(c));
  } else if (sel && sel.kind === 'image') {
    setText($('infoText'), '選択 ' + (s.clips.indexOf(sel) + 1) + '・' + imageLength(sel));
  } else if (sel) {
    setText($('infoText'), '選択 ' + (s.clips.indexOf(sel) + 1) + '・' + videoText(sel));
  } else if (s && s.selectedPhoto()) {
    const b = s.selectedPhoto(), t = page.photoPlan || { startUs: b.timelineStartUs, endUs: b.timelineEndUs };
    setText($('infoText'), '写真 ' + (s.photos.indexOf(b) + 1) + '・長さ ' + secondsText(t.endUs - t.startUs) + '・' + secondsText(t.startUs) + ' 〜 ' + secondsText(t.endUs));
  } else if (st) {
    const t = page.textPlan || { startUs: st.timelineStartUs, endUs: st.timelineEndUs };
    setText($('infoText'), '文字 ' + (s.texts.indexOf(st) + 1) + '・長さ ' + secondsText(t.endUs - t.startUs) + '・' + secondsText(t.startUs) + ' 〜 ' + secondsText(t.endUs));
  } else if (s && s.selectedBgm()) {
    const b = s.selectedBgm(), t = page.bgmPlan || { startUs: b.timelineStartUs, endUs: Math.min(b.timelineEndUs, s.durationUs) };
    setText($('infoText'), 'BGM ' + (s.bgms.indexOf(b) + 1) + (t.endUs > t.startUs ? '・長さ ' + secondsText(t.endUs - t.startUs) + '・' + secondsText(t.startUs) + ' 〜 ' + secondsText(t.endUs) : '・動画の終わりより後ろ'));
  } else setText($('infoText'), s && !empty ? 'クリップ ' + s.clips.length + ' 個・全体 ' + secondsText(s.durationUs) : 'クリップがありません。');
  let hint = '';
  if (page.trimPlan) hint = page.trimPlan.limit ? messageFor('TRIM_LIMIT') : '指を離すと決まります。';
  else if (page.textPlan) hint = page.textPlan.limited ? messageFor('TEXT_TRIM_LIMIT') : '指を離すと決まります。';
  else if (page.photoPlan) hint = page.photoPlan.limited ? messageFor('PHOTO_TRIM_LIMIT') : '指を離すと決まります。';
  else if (page.bgmPlan) hint = page.bgmPlan.limited ? messageFor('BGM_TRIM_LIMIT') : '指を離すと決まります。';
  else if (s && s.texts.length && !(/** @type {any} */ (page.ed).texts.isReady())) hint = /** @type {any} */ (page.ed).fontFailed ? messageFor('TEXT_FONT_FAILED') : '文字の形を読み込んでいます…';
  else if (s && !empty) {
    if (st || s.selectedBgm() || s.selectedVoice() || s.selectedPhoto()) hint = '端をつまむと時間、真ん中をつかむと全体が動きます。';
    else if (!sel) hint = page.together ? '帯か画面の映像をタップすると選べます。' : '帯のクリップをタップすると選べます。';
    else if (p.movePrev === 'REORDER_NEEDS_RIPPLE') hint = messageFor('REORDER_NEEDS_RIPPLE');
    else if (p.split === 'NO_CLIP_AT_PLAYHEAD' || p.split === 'ZERO_LENGTH' || p.split === 'SPLIT_IN_CROSSFADE') hint = messageFor(p.split);
  }
  setText($('hintText'), hint);
}
/** @type {any} */ let lastProject = null;
/** 音の欄・BGM の帯の段・鳴らない部分の知らせ。 @param {any} s 今の編集（無ければ null） */
function drawSound(s) {
  const on = !!s && s.clips.length > 0, b = on ? s.selectedBgm() : null, open = on && (page.together || !s.selectedText() && !s.selectedPhoto() && (page.soundOpen || !!b));
  const silent = on ? s.bgms.filter((/** @type {any} */ x) => x.silent) : [], away = silent.some((/** @type {any} */ x) => x.silent === 'all');
  $('soundBtn').disabled = !on;
  $('soundBtn').setAttribute('aria-pressed', String(open));
  if ($('bgmRow').hidden !== !(s && s.bgms.length)) $('bgmRow').hidden = !(s && s.bgms.length);
  $('soundResetBtn').disabled = page.switching || page.exporting;
  soundPanel.update(open ? { bgm: b && { number: s.bgms.indexOf(b) + 1, clip: b.clip, silent: b.silent }, video: s.videoSound, videoReady: !!page.ed && videoSoundReady(page.ed), hasSilent: away } : null, page.switching || page.exporting);
  $('bgmNote').hidden = !silent.length;
  setText($('bgmNote'), !silent.length ? '' : 'BGM に、鳴らない部分があります（動画の終わりより後ろ）。' + (away ? page.together ? '右の「編集」の「BGM」から選べます。' : '「音量」から選べます。' : ''));
}
const MOVE_TEXT = '今の編集は「1 つ前の編集」に移ります。前にあった「1 つ前の編集」は消えます。よければ、もう一度押してください。';
/** 保存の状態と、保存・ファイル・取り込みのボタン。 */
function refreshStorage() {
  const st = page.ed ? page.ed.saver.status() : null, state = st ? st.state : '';
  let text = page.slots.current === 'empty' ? 'この編集はまだありません' : page.slots.current === 'ok' ? '保存した編集があります（開いていません）' : '保存した編集を読めません（消してはいません）';
  if (state === 'saved') text = '保存しました ' + timeText(st.savedAt);
  else if (state === 'saving' || state === 'idle') text = '保存しています…';
  else if (state === 'failed') text = '保存できませんでした: ' + saveReason(st.reason);
  else if (state === 'conflict') text = '別の画面でこの編集が保存されています（下で選んでください）';
  setText($('saveStatus'), text);
  $('saveStatus').classList.toggle('bad', state === 'failed' || state === 'conflict' || (!page.ed && page.slots.current === 'unreadable'));
  $('conflictBox').hidden = state !== 'conflict';
  $('keepMineBtn').disabled = $('takeSavedBtn').disabled = page.busy;
  $('takeConfirm').hidden = page.confirming !== 'take';
  $('missingBox').hidden = !page.waiting;
  $('relinkBtn').disabled = $('relinkAudioBtn').disabled = $('relinkImageBtn').disabled = $('cancelMissingBtn').disabled = page.busy;
  $('resumeBtn').hidden = !!page.ed || page.slots.current === 'empty' || page.slots.broken; // 壊れているときは、押しても必ず失敗する
  $('resumeBtn').disabled = page.busy;
  $('previousBtn').disabled = page.busy || page.slots.previous === 'empty';
  $('exportBtn').disabled = !page.ed;
  $('previousBtn').classList.toggle('not-needed', !page.slots.broken); // 新しい画面では、今の編集が壊れたときだけ出す（home.css）
  $('openFileBtn').disabled = page.busy;
  setText($('openFileBtn'), page.confirming === 'file' ? '1 つ前に移してファイルを選ぶ' : 'ファイルから開く');
  $('fileConfirm').hidden = page.confirming !== 'file';
  setText($('fileConfirm'), page.confirming === 'file' ? MOVE_TEXT : '');
  $('importBtn').disabled = page.busy;
  $('cancelImportBtn').hidden = $('importBar').hidden = !page.importCtl;
  setText($('closeBtn'), page.confirming === 'close' ? '保存せずに片付ける' : '片付ける（編集を終える）');
  cloudPanel.draw();
  libraryPanel?.draw();
}
/** 保存した時刻。今日でなければ日付も出す。 @param {string} iso */
function timeText(iso) {
  const d = new Date(iso), hm = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  return d.toDateString() === new Date().toDateString() ? hm : (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
}
/** 今の枠の中身が壊れているときの文（次にすること）。 */
const brokenText = () => messageFor('SLOT_BROKEN') + messageFor(page.slots.previous === 'ok' ? 'SLOT_BROKEN_PREVIOUS' : 'SLOT_BROKEN_FILE');
/** 今の枠を読めないときの文（編集を開いていないとき）。 */
const unreadableText = () => (page.slots.broken ? brokenText() : messageFor('SLOT_UNREADABLE') + messageFor('SLOT_RETRY'));
/** 作り直して見せる。 */
const redraw = () => { uiKey = ''; refresh(); };
const { showMissing, importVideo, importMedia, relink, importVoices, relinkManyAudio } = createImporting(page, { $, setText, redraw, refreshList: () => refreshList(), mediaStore, inspect, inspectAudio, storageLog });

// ---- 再生 ----
/** コマ → シークの時刻。 @param {number} frame */
const seekUs = frame => { const s = /** @type {any} */ (page.ed).session; return seekUsForFrame(s.clips, frame, s.frameRate, s.durationUs); };
const showFrame = (/** @type {number} */ frame) => { if (page.ed && !page.exporting && page.ed.session.clips.length) page.ed.queue.seek(seekUs(frame)); };

/** 止める。snap: 止まった位置のコマに、タイムラインと映像を合わせる（触って止めたときは、タイムラインの方に合わせるので不要）。 @param {boolean} snap */
function stopPlayback(snap) {
  page.wantPlay = false;
  if (!page.ed) return;
  const st = page.ed.engine.getState();
  if (!page.playing && !page.startingPlay) return;
  if (st === 'playing' || page.startingPlay) { page.startingPlay = false; page.stopping = page.ed.engine.pause(); }
  page.playing = false;
  if (snap) snapToEngine();
}
function snapToEngine() {
  if (!page.ed) return;
  const s = page.ed.session, f = frameForPlayback(page.ed.engine.getTimeUs(), s.frameRate, s.frameCount);
  page.ed.bridge.follow(f);
  if (!page.ed.bridge.isInteracting()) showFrame(page.ed.bridge.getFrame());
}

/** 押した操作の中で呼ぶ（音の準備は、押した瞬間に始めないと許されないため）。 */
function startPlay() {
  if (!page.ed) return;
  page.wantPlay = false; page.startingPlay = true;
  page.ed.queue.invalidate();
  const { engine } = page.ed;
  stripVisuals.playing(true); // 待たない（押した中で音を始めるため）。音の出口は、onPlayButton が用意してある
  engine.play().then(() => { page.startingPlay = false; refresh(); }, (/** @type {unknown} */ e) => { page.startingPlay = false; say(messageFor(codeOf(e))); refresh(); });
}
function onPlayButton() {
  if (!page.ed || page.exporting) return;
  if ($('below')?.dataset.view === 'list') return; // ホーム（一覧）が出ている間は、キーでも再生を始めない
  if (page.playing || page.startingPlay || page.wantPlay) { stopPlayback(true); refresh(); return; }
  const { session, queue, bridge, engine } = page.ed;
  if (!session.clips.length) return;
  if (dragging() || !bridge.halt()) { refuse('TOUCHING'); return; }
  say(null);
  engine.prepareAudio(); // 映像の準備を待って始まるときも、音の出口は、押したこの場で用意する
  const frame = bridge.getFrame();
  if (queue.isBroken()) loadPlaylist(frame); // 前の差し替えに失敗していたら、押したときに 1 回だけやり直す
  else if (frame === session.frameCount - 1 && session.frameCount > 1 && engine.getState() !== 'ended') { bridge.follow(0); showFrame(0); } // 最後のコマからは頭から
  else if (engine.getState() !== 'ended') showFrame(frame);
  if (queue.isBusy()) page.wantPlay = true; else startPlay();
  refresh();
}

/** 再生が始まって、まだ控えていない */
let logDue = false;
/** @param {any} ev */
function onEngineEvent(ev) {
  if (!page.ed) return;
  if (ev.type === 'state') {
    if (ev.state === 'playing') { page.playing = true; page.startingPlay = false; }
    else if (page.playing && ev.state === 'ended') { page.playing = false; page.ed.bridge.follow(page.ed.session.frameCount - 1); }
    else if (page.playing && ev.reason === 'interrupted') { page.playing = false; say(messageFor('INTERRUPTED')); setTimeout(() => { if (!page.playing && !page.startingPlay) snapToEngine(); }, 200); } // engine が自分で止めた後片付け（読み手を閉じる）と重ならないよう、少し待つ
    else if (page.playing && (ev.state === 'error' || ev.state === 'paused')) page.playing = false;
    else if (ev.reason === 'audio-context-not-running') { page.startingPlay = false; say(messageFor('AUDIO_NOT_RUNNING')); }
    if (ev.state === 'playing') logDue = true;
    else if (logDue && ev.state !== 'loading') { logDue = false; keepPlayLog(); } // 再生が終わったときだけ（シークのたびには書かない）
  } else if (ev.type === 'sound-lost') say(messageFor(ev.code)); // 映像は続ける
  else if (ev.type === 'text-error') say(messageFor('TEXT_DRAW_FAILED'));
  else if (ev.type === 'error') say(messageFor(ev.code));
  refresh();
}

/** 再生の数字を端末に控える（開き直しても残すため）。 @param {any} [e] @param {boolean} [ended] */
function keepPlayLog(e = page.ed, ended = false) { if (e) playLog.keep(e.engine.getStats().runs, e.session.counts().operations, ended); }
/** 「音が出ないとき」: 押したこの場で、音の出口を作り直す。編集・位置・履歴はそのまま。 */
function onSoundReset() {
  if (!page.ed || page.switching || page.exporting) return;
  stopPlayback(true);
  try { page.ed.engine.resetAudio(); note('音の出口を作り直しました。「再生」を押してください。'); } catch (e) { say(messageFor(codeOf(e))); }
  refresh();
}

// ---- 編集データ → タイムライン・映像 ----
/** @param {number} frame */
function loadPlaylist(frame) {
  if (!page.ed || !page.ed.session.clips.length) return; // クリップが無い間は、映像の部品はそのまま（黒い表示で隠す）
  page.previewing = false; // 差し替えると、見本は消える
  page.ed.queue.setPlaylist(anyProjectToPlaylist(page.ed.session.project, { sourceKeyOf: a => a.id }), seekUs(frame));
  needFont();
}
/** 今の位置の絵を、もう一度取りに行く（持っているコマに描き直せなかったとき）。 */
const showAgain = () => { if (page.ed && !page.playing && !page.startingPlay) { page.ed.queue.invalidate(); showFrame(page.ed.bridge.getFrame()); } };
/** 文字のある編集なら、フォントを読む（読み終わるまで文字は出さない）。文字が無ければ読まない。 */
function needFont() {
  const e = page.ed;
  if (!e || !e.session.texts.length || e.texts.isReady()) return;
  void e.texts.load().then((/** @type {any} */ r) => {
    if (page.ed !== e) return;
    e.fontFailed = !r.ok;
    if (!r.ok) say(messageFor('TEXT_FONT_FAILED')); else if (!page.exporting && !e.engine.repaint()) showAgain();
    refresh();
  });
}
/** 編集データが変わった: 保存とクラウドの係に知らせる。 */
function changed() {
  const e = /** @type {any} */ (page.ed);
  e.saver.projectChanged(e.session.project); cloud.local({ project: e.session.project, state: e.saver.status().state, savedAt: null, timelineUs: headUs() });
}
// ---- 文字・音・写真の欄のつなぎ（text-wiring.js・sound-wiring.js・image-wiring.js） ----
const headFrame = () => /** @type {any} */ (page.ed).bridge.getFrame();
/** ほかの操作・保存・離れる前に呼ぶ（入力中の文と、動かしている途中のつまみを入れる）。 */
const commitText = () => { if (page.ed) { textPanel.commit(); soundPanel.commit(); voicePanel.commit(); lookWiring.commit(); photoWiring.commit(); } };
/** 選ぶ文字が替わる前に呼ぶ。入れられない文が欄に残っていれば、1 回だけ止めて知らせる（黙って消さない）。 */
const leaveText = () => { if (page.ed) { soundPanel.commit(); voicePanel.commit(); } if (!page.ed || textPanel.leave()) return true; refuse('TEXT_NOT_ENTERED'); return false; };
/** 帯か画面の上で、何かを指で動かしている間か。 */
const dragging = () => !!page.ed && (page.ed.strip.isTrimming() || page.ed.textStrip.isDragging() || page.ed.bgmStrip.isDragging() || page.ed.voiceStrip.isDragging() || page.ed.photoStrip.isDragging() || screenDrag.isDragging() || photoWiring.screenDrag.isDragging());
const { soundPanel, videoSoundReady, audioInfo, addBgm, useBgm } = createSoundWiring(page, { $, say, note, refresh, redraw, stale: () => { uiKey = ''; }, refuse, command, commitText, leaveText, stopPlayback, changed, loadPlaylist, headFrame, importMedia });
const { textPanel, screenDrag, onAddText } = createTextWiring(page, { $, say, refresh, refuse, command, exclusive, commitText, leaveText, stopPlayback, showFrame, showAgain, changed, loadPlaylist, audioInfo });
const { addImage, useImage } = createImageWiring(page, { $, say, note, refuse, command, leaveText, audioInfo, importMedia });
// 声・効果音の欄と、まとめて足す流れ（voice-panel.js）
const voicePanel = createVoicePanel(page, { $, say, refresh, redraw, refuse, command, exclusive: fn => exclusive(fn), commitText, leaveText, stopPlayback, changed, loadPlaylist, headFrame, audioInfo, importVoices, mediaStore, refreshList: () => refreshList(), newId });
const lookWiring = createLookWiring(page, { $, command, audioInfo, leaveText, stopPlayback, showFrame, refresh, redraw, refuse });
const speedWiring = createSpeedWiring(page, { $, command, audioInfo, leaveText, redraw });
const photoWiring = createPhotoWiring(page, { $, say, note, refresh, redraw, refuse, command, commitText, leaveText, stopPlayback, showFrame, showAgain, audioInfo, importMedia });

/** 編集のあと: 長さ・境目・位置・映像をまとめて合わせる。 @param {number} frame */
function show(frame) {
  if (!page.ed) return;
  const s = page.ed.session;
  page.ed.bridge.configure({ frameCount: s.frameCount, frameRate: s.frameRate, cuts: s.cuts, frame });
  loadPlaylist(frame);
  refresh();
}
/** @param {string} code */
function refuse(code) { if (page.ed) page.ed.session.countRefusal(code); say(messageFor(code)); refresh(); }

/** 編集の操作 1 回。 @param {(session: any, frame: number) => any} fn */
function command(fn) {
  if (!page.ed || page.switching || page.exporting) return false;
  if (dragging()) { refuse('TOUCHING'); return false; }
  commitText();
  if (!page.ed.bridge.halt()) { refuse('TOUCHING'); return false; }
  stopPlayback(true);
  say(null);
  const r = fn(page.ed.session, page.ed.bridge.getFrame());
  if (!r.ok) { say(messageFor(r.code)); refresh(); return false; }
  changed();
  show(r.frame);
  const gone = [r.removedTexts && '文字 ' + r.removedTexts + ' 個', r.removedPhotos && '重ねた写真 ' + r.removedPhotos + ' 枚', r.removedVoices && '声・効果音 ' + r.removedVoices + ' 個'].filter(Boolean);
  if (gone.length) note(r.removedPhotos ? gone.join('、') + 'も消しました（元に戻せます）。' : r.removedVoices ? (r.removedTexts ? '文字も ' + r.removedTexts + ' 個、' : '') + '声・効果音も ' + r.removedVoices + ' 個消しました（元に戻せます）。' : '文字も ' + r.removedTexts + ' 個消しました（元に戻せます）。');
  return true;
}

// ---- 開く・片付ける（open-close.js） ----
const { timelineWindow, timelineReady, fitFrame, openEditor, closeEditor, recordBase, headUs, noteView } = createOpenClose(page, { $, setText, say, refresh, redraw, refuse, show, command, commitText, leaveText, stopPlayback, showFrame, startPlay, onEngineEvent, keepPlayLog, wrote: r => wrote(r), screenDrag, frameEl, newId, ripple, editStore, lastEdit, editing, cloud, cloudPanel, stripVisuals });

function report() {
  const w = timelineWindow();
  return buildEditorReport({
    counts: { operations: {}, refusals: {} }, queue: null, stats: null, resourcesAfterClose: null, frameRate: null, materials: null, previousPage: playLog.previous(), storage: storageLog.get(), videoExport: exportLog.get(), cloud: { used: cloud.view().kind !== 'off', ...cloudLog.get() },
    ...(page.ed ? recordBase() : page.last || {}),
    openFailures, pageVersion: EDITOR_VERSION, timelineApiVersion: w ? w.timelineApi.version : null, userAgent: navigator.userAgent, createdAt: new Date().toISOString()
  });
}

/** 重い処理を 1 つずつ。 @param {() => Promise<void>} fn */
async function exclusive(fn) {
  if (page.busy) return;
  page.busy = true; refresh();
  try { await fn(); } catch (e) { const code = codeOf(e); setText($('materialStatus'), messageFor(code)); openFailures[code] = (openFailures[code] || 0) + 1; } finally { page.busy = false; uiKey = ''; refresh(); }
}
// ---- 保存した編集を開く・枠を動かす（slots-open.js） ----
const { hasEdit, seenSlots, askAgain, claim, beginOpening, endOpening, refreshSlots, wrote, leaveCurrent, currentToken, startAsCurrent, firstPicture, openSaved, openFromCloud } = createSlotsOpen(page, { $, setText, say, note, refresh, redraw, exclusive, showColorNote: () => showColorNote(), showMissing, openEditor, noteView, leaveTextPanel: () => textPanel.leave(), unreadableText, newMaterials, mediaStore, editStore, storageLog, openingMark, editing, timelineReady, beforeDrop: () => libraryPanel.beforeDrop() });

// ---- 素材（materials-panel.js） ----
const { refreshList, showColorNote, onStart, onAppend } = createMaterialsPanel(page, { $, setText, say, refresh, redraw, refuse, command, exclusive, leaveText, headFrame, useImage, useBgm, mediaStore, editStore, lastEdit, stripVisuals, newMaterials, newId, pageId, editing, openFailures, hasEdit, askAgain, claim, startAsCurrent, firstPicture, beginOpening, endOpening, onNewProject: id => cloud.startingNew(id) });

// ---- 動画の書き出し（exporting.js） ----
const exportPanel = createExporting(page, { $, setText, say, refresh, refuse, exclusive, commitText, dragging, stopPlayback, noteView, loadPlaylist, showFrame: f => showFrame(f), cloud, stripVisuals, exportStore, exportLog });

// ---- 編集の一覧（library-panel.js、VS-38） ----
const library = createEditLibrary({ backend: createIdbBackend(), newToken: newId, newId: () => 'project-' + newId(), otherScreen: () => editingElsewhere(navigator.locks, pageId), pickUp: () => pickUp() });
libraryPanel = createLibraryPanel(page, { $, setText, say, redraw, exclusive, library, editStore, mediaStore, editing, newMaterials, timelineReady, openEditor, closeEditor, headUs, cloud, leaveCurrent, openSaved, beginOpening, endOpening, firstPicture, refreshSlots, showMissing, showColorNote: () => showColorNote(), setAutoSync: setAutoSyncNow, exportProject });
driveManager = createDriveManager({ control: cloud, createMedia: googleMedia, library, mediaStore, settings: createCloudSettings(() => window.localStorage), newId, isBusy: () => page.busy || page.exporting,
  openProject: () => (page.ed ? page.ed.session.project : null), uploadProject: uploadProjectNow, removeProject: id => libraryPanel.removeProject(id), refreshMedia: () => refreshList() });

// ---- つなぐ ----
// ほかのボタンなどを押したら、入力中の文を先に入れる（iPad では、ボタンを押しても欄から抜けないことがある）
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a, input, label')) commitText(); }, true);
// 「消す」のあとに、ほかのボタンなどを押したら、1 回目からやり直しにする
document.addEventListener('click', e => {
  const b = page.deleting && e.target instanceof Element ? e.target.closest('button, a, input, label') : null;
  if (b && !(b.classList.contains('del') && b.closest('.store-item')?.getAttribute('data-id') === /** @type {any} */ (page.deleting).id)) { page.deleting = null; refresh(); }
}, true);
$('playBtn').addEventListener('click', onPlayButton);
$('soundResetBtn').addEventListener('click', onSoundReset);
$('undoBtn').addEventListener('click', () => command((s, f) => s.undo(f)));
$('redoBtn').addEventListener('click', () => command((s, f) => s.redo(f)));
$('splitBtn').addEventListener('click', () => command((s, f) => s.split(f)));
$('deleteBtn').addEventListener('click', () => {
  const video = overlayVideoSel(page.ed && page.ed.session);
  if (video) void /** @type {any} */ (window).__editorV5.apply('deleteSelection', { clipIds: [video] });
  else command((s, f) => s.deleteSelected(f));
});
$('prevBtn').addEventListener('click', () => command((s, f) => s.movePrev(f)));
$('nextBtn').addEventListener('click', () => command((s, f) => s.moveNext(f)));
$('textAddBtn').addEventListener('click', onAddText);
$('bgmAddBtn').addEventListener('click', () => { const why = page.ed ? page.ed.session.problems(headFrame()).bgmAdd : 'BGM_NEEDS_EDIT'; if (why) refuse(why); else $('bgmInput').click(); });
$('imageAddBtn').addEventListener('click', () => { if (!page.ed) refuse('IMAGE_NEEDS_EDIT'); else $('imageInput').click(); });
$('soundBtn').addEventListener('click', () => {
  if (!page.ed || !leaveText()) return;
  const open = !$('soundPanel').hidden;
  page.soundOpen = !open;
  if (open) page.ed.session.selectBgm(null); else if (page.ed.session.selectedText()) page.ed.session.selectText(null); else if (page.ed.session.selectedPhoto()) page.ed.session.selectPhoto(null);
  refresh();
});
$('rippleBox').checked = ripple.get();
$('rippleBox').addEventListener('change', () => { ripple.set($('rippleBox').checked); if (page.ed) page.ed.strip.cancelTrim(); refresh(); });
$('startBtn').addEventListener('click', onStart);
$('appendBtn').addEventListener('click', onAppend);
$('clearPickBtn').addEventListener('click', () => { page.picks = []; page.confirming = ''; refresh(); });
$('refreshBtn').addEventListener('click', () => { void refreshList(); });
$('closeBtn').addEventListener('click', () => { void exclusive(async () => {
  if (!page.ed) return;
  if (!textPanel.leave()) { setText($('materialStatus'), messageFor('TEXT_NOT_ENTERED')); return; }
  noteView();
  const force = page.confirming === 'close';
  page.confirming = '';
  if (!await page.ed.saver.flush() && !force) { page.confirming = 'close'; setText($('materialStatus'), '保存できていない編集があります。片付けると消えます。ファイルに書き出すか、よければ、もう一度押してください。'); return; }
  await closeEditor();
  editing.drop();
  await refreshSlots();
  showColorNote();
  const r = page.last.resourcesAfterClose;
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
/** 編集をファイルに書き出す（開いていない編集は「…」の「書き出す」から）。 @param {any} project @param {number} timelineUs */
function exportProject(project, timelineUs) {
  const text = editFileText(project, Date.now(), timelineUs);
  if (!text) { say(messageFor('PROJECT_INVALID')); return; }
  download(text, editFileName(new Date()));
  storageLog.exported();
  setText($('openStatus'), '編集のファイルを書き出しました（動画そのものは入っていません）。');
}
$('exportBtn').addEventListener('click', () => { if (page.ed) exportProject(page.ed.session.project, headUs()); });
$('resumeBtn').addEventListener('click', () => { page.confirming = ''; void exclusive(async () => {
  if (stuck) { // 閉じる直前の編集を、先に戻してみる
    if (await pickUp() === 'failed') {
      if (stuck === 1) { stuck = 2; setText($('openStatus'), messageFor('LAST_EDIT_GIVE_UP')); say(messageFor('LAST_EDIT_GIVE_UP')); return; }
      lastEdit.drop();
    }
    stuck = 0;
  }
  await openSaved('button');
}); });
$('previousBtn').addEventListener('click', () => { page.confirming = ''; void exclusive(() => openSaved('previous')); });
$('openFileBtn').addEventListener('click', () => {
  if (hasEdit() && page.confirming !== 'file') { askAgain('file'); return; }
  // 選ぶ画面は、押したその場で開く。iPad の Safari は、保存の読み込みなどを待ってからだと、何も言わずに開かないことがある。枠が変わっていないかは、選んだあとに確かめる
  fileSeen = page.confirming === 'file' ? page.seen : { mark: null, token: null };
  page.confirming = ''; refresh(); $('editInput').click();
});
$('takeSavedBtn').addEventListener('click', () => {
  if (page.confirming !== 'take') { page.confirming = 'take'; refresh(); return; }
  page.confirming = '';
  void exclusive(() => openSaved('conflict'));
});
$('keepMineBtn').addEventListener('click', () => { page.confirming = ''; void exclusive(async () => {
  if (!page.ed) return;
  const keep = await libraryPanel.beforeDrop();
  if (keep) { setText($('openStatus'), messageFor(keep)); say(messageFor(keep)); return; }
  page.ed.moving = true; // 書けるまでは、枠の中身は別の画面のもの（閉じるときの控えを残さない）
  if (await page.ed.saver.keepMine()) { page.waiting = null; note('この画面の内容を保存しました。'); }
  else if (page.ed && page.ed.saver.status().state === 'conflict') { setText($('openStatus'), messageFor('KEEP_MINE_FAILED')); say(messageFor('KEEP_MINE_FAILED')); }
  await refreshSlots();
}); });
$('importBtn').addEventListener('click', () => ($('mediaInput') || $('videoInput')).click());
if ($('mediaInput')) $('mediaInput').addEventListener('change', () => { const files = [...$('mediaInput').files]; $('mediaInput').value = ''; if (files.length) void importMaterials(files); });
$('relinkBtn').addEventListener('click', () => $('relinkInput').click());
$('relinkAudioBtn').addEventListener('click', () => $('relinkAudioInput').click());
$('relinkImageBtn').addEventListener('click', () => $('relinkImageInput').click());
$('cancelMissingBtn').addEventListener('click', () => { page.waiting = null; redraw(); });
$('cancelImportBtn').addEventListener('click', () => { if (page.importCtl) page.importCtl.abort(); });
/** 選ばれたファイル 1 つを受け取る（同じファイルをもう一度選べるように、すぐ空にする）。 @param {string} id @param {(f: File) => Promise<void>} fn */
const onPick = (id, fn) => $(id).addEventListener('change', () => { const f = $(id).files[0]; $(id).value = ''; if (f) void exclusive(() => fn(f)); });
/** 「動画を取り込む」で選んだ動画。 @param {File} f */
const addVideo = async f => { const got = await importVideo(f); if (!got) return false; if (page.waiting) await page.waiting.resume(page.waiting.relinked); else startPanel.imported(got.entry.id); return true; };
onPick('videoInput', async f => { await addVideo(f); });
onPick('relinkInput', f => relink(f));
$('relinkAudioInput').multiple = true; // 声は数が多いので、まとめて選び直せる
$('relinkAudioInput').addEventListener('change', () => { const files = [...$('relinkAudioInput').files]; $('relinkAudioInput').value = ''; if (files.length) void exclusive(() => relinkManyAudio(files)); });
onPick('relinkImageInput', f => relink(f, 'image'));
onPick('imageInput', addImage);
onPick('photoInput', photoWiring.addPhoto);
onPick('bgmInput', addBgm);
onPick('editInput', async f => {
  setText($('openStatus'), 'ファイルを確かめています…');
  const r = await readEditFile(f);
  storageLog.fileRead(r.ok ? null : r.code);
  if (!r.ok) { setText($('openStatus'), messageFor(r.code)); say(messageFor(r.code)); return; }
  const c = fileSeen ? await claim(fileSeen) : { state: 'ok', token: { mark: page.ed && page.ed.mark, token: await currentToken() } };
  fileSeen = null;
  if (c.state !== 'ok') { setText($('openStatus'), messageFor('SLOT_CHANGED')); say(messageFor('SLOT_CHANGED')); return; }
  await openSaved('file', 0, { ...r, claimed: c.token });
});
// ---- パソコンの操作（desktop.js、VS-46）: キー・ホイール・ドロップ ----
/**
 * 落とされたファイルを 1 つ取り込む。ボタンから選んだときと同じ処理・同じ断り方。素材が足りなくて待っている種類は「選び直し」にする。
 * @param {File} f
 */
async function dropOne(f) {
  const kind = dropKind(f);
  if (!kind) return messageFor('DROP_UNSUPPORTED');
  say(null);
  const reason = () => $('importText').textContent;
  const before = page.waiting;
  if (before && before.missing.some(m => (m.audio ? 'audio' : m.image ? 'image' : 'video') === kind)) {
    await (kind === 'audio' ? relinkManyAudio([f]) : relink(f, kind));
    if (page.waiting !== before) return null;
    say(reason());
    return reason();
  }
  if (kind === 'video') {
    if (await addVideo(f)) { if (page.ed) note(reason()); return null; }
    say(reason()); // 理由は下の欄に出る。上にも出す（落とした人は、上を見ている）
    return reason();
  }
  await (kind === 'audio' ? addBgm(f) : addImage(f));
  const top = $('message');
  return top.textContent && !top.classList.contains('note') ? top.textContent : null;
}
/**
 * タイムラインの上に落とされたファイルを、取り込んで、落とした段・時刻から順に置く。
 * @param {File} f @param {import('./place.js').PlacePlan} plan @returns {Promise<{why: string|null, next: import('./place.js').PlacePlan}>} next: 次のファイルを置く所
 */
async function dropPlaced(f, plan) {
  const kind = dropKind(f), e = page.ed;
  if (!kind) return { why: messageFor('DROP_UNSUPPORTED'), next: plan };
  if (!e) return { why: null, next: plan };
  say(null);
  const got = await importMedia(f, kind);
  if (!got) { say($('importText').textContent); return { why: $('importText').textContent, next: plan }; }
  await refreshList();
  const ready = await prepareMaterial(got.entry.id), placed = ready && placeNow(ready, plan);
  if (!placed) return { why: $('message').textContent || 'この位置には置けませんでした。素材は「メディア」にあります。', next: plan };
  const c = clipIn(e.session.project, placed.clipId);
  // メインは、今置いた場面の次の境目。段は、今置いた物のすぐ後ろ
  return { why: null, next: { row: placed.row, startUs: placed.row === 'main' ? c.timelineEndUs : c.timelineEndUs } };
}
/** @param {File[]} files @param {{x: number, y: number}} [at] 落とした所（画面の座標） */
function onDropFiles(files, at) {
  if (page.exporting || page.busy || page.switching || page.opening) { say(messageFor('DROP_BUSY')); return; }
  // タイムラインの上で、編集があり、素材の選び直しを待っていなければ、落とした所に置く
  /** @type {any} */ let plan = at && page.ed && !page.waiting ? /** @type {any} */ (window).__ui2Place?.planAt(at.x, at.y) : null;
  void exclusive(async () => {
    /** @type {string[]} */ const failures = [];
    for (const f of files) {
      let why;
      if (plan) ({ why, next: plan } = await dropPlaced(f, plan)); else why = await dropOne(f);
      if (why) failures.push(why);
    }
    if (!failures.length) return;
    const text = (files.length > 1 ? files.length + ' 個のうち ' + failures.length + ' 個は取り込めませんでした: ' : '') + [...new Set(failures)].join(' ');
    say(text); setText($('importText'), text);
  });
}
createDesktopInput({ document, frameEl, timelineReady, page, dragging, stopPlayback, showFrame, refresh, commitText, onFiles: onDropFiles });

/** その画面が、もう編集を開いていないか。 @param {string} id */
const gone = id => editingGone(navigator.locks, id);
/** 閉じる直前の編集が残っていれば、枠へ戻す。 */
const pickUp = () => pickUpLastEdit({ box: lastEdit, store: editStore, isGone: gone });
/** 待たずに保存を始める（ページが隠れる・閉じるとき）。まだ書き終わっていなければ、その場で書ける控えも残す（書き終わったら消える）。 */
const saveNow = () => {
  if (!page.ed) return;
  commitText();
  noteView(); void page.ed.saver.flush();
  if (['saving', 'failed'].includes(page.ed.saver.status().state) && !page.ed.moving) lastEdit.keep(page.ed.session.project, [page.ed.saver.token(), lastToken]);
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { stopPlayback(true); if (page.ed) { page.ed.engine.markAudioStale(); keepPlayLog(); } refresh(); saveNow(); } else cloud.resume(); });
connectivity.subscribe(s => cloud.setOnline(s !== 'offline'));
/** ドライブと編集の一覧をそろえる（ui2/welcome.js）。開いている編集の入れ替えは、「ドライブから開く」と同じ道。 */
async function syncHomeNow() {
  const parts = cloud.homeParts();
  if (!parts || page.busy || page.switching || page.exporting) return { status: 'busy', received: 0, sent: 0, both: 0, failed: 0 };
  const r = await syncHome({
    ...parts, library, buildText: editFileText, md5, now: () => Date.now(), nameOf: p => (p.name && p.name !== '編集' ? p.name : cloudName(new Date())),
    open: () => (page.ed ? { projectId: page.ed.session.project.projectId, project: page.ed.session.project } : null),
    replaceOpen: async (text, link) => {
      const c = await claim(seenSlots());
      return c.state === 'ok' && openFromCloud(text, { link: link.link, sent: link.sent }, c.token);
    }
  });
  await libraryPanel.reload();
  return r;
}
/** 「ドライブに自動で同期」の切り替え。オンにしたら、すぐにそろえる（開いていない編集も送る）。 @param {string} id @param {boolean} on */
async function setAutoSyncNow(id, on) {
  const done = cloud.setAutoSync(id, on);
  window.dispatchEvent(new CustomEvent('autosync-changed'));
  await done;
  window.dispatchEvent(new CustomEvent('autosync-changed'));
  if (on) { await syncHomeNow().catch(() => {}); cloud.relink(id); }
}
/** ドライブの管理の「アップロード」: この端末の編集を、新しいファイルとして送り、同期をオンにする。 @param {string} id @returns {Promise<string>} 'ok' か、できなかった理由 */
async function uploadProjectNow(id) {
  if (!cloud.homeParts()) return 'login-required';
  cloud.droppedRemote(id); // 前に合わせていたドライブのファイルを忘れて、新しく作る
  const parts = /** @type {any} */ (cloud.homeParts());
  await parts.removed?.clear('edit:' + id);
  const found = page.ed && page.ed.session.project.projectId === id ? { status: 'ok', doc: { project: page.ed.session.project } } : await library.peek(id);
  if (found.status !== 'ok') return found.status;
  const project = /** @type {any} */ (found).doc.project, savedAtMs = Date.now(), text = editFileText(project, savedAtMs, 0);
  if (text === null) return 'invalid-input';
  const w = await parts.storage.create({ projectId: id, name: project.name && project.name !== '編集' ? project.name : cloudName(new Date()), text });
  if (!w.id || !w.version) return w.status;
  parts.settings.setLink(id, { link: { projectId: id, id: w.id, version: w.version, fingerprint: md5(text) }, sent: { savedAtMs, timelineUs: 0 }, at: savedAtMs, seen: [md5(JSON.stringify(project))] });
  await setAutoSyncNow(id, true);
  return 'ok';
}
/** @type {any} */ (window).__editorCloud = { view: () => cloud.view(), login: () => cloud.login(), enable: () => cloud.enable(), disable: () => cloud.disable(), hasClientId: () => cloud.hasClientId(), syncHome: syncHomeNow, destination: () => cloud.destination(), setDestination: (/** @type {string} */ id) => cloud.setDestination(id), armNew: (/** @type {string|null} */ id) => cloud.armNew(id), autoSync: (/** @type {string} */ id) => cloud.autoSync(id), setAutoSync: setAutoSyncNow }; // 保存先の欄（ui2/project-panel.js）
cloud.start(); // 使っている端末だけ、ログインの部品を読む（窓は開かない）
// 再読み込み・別のページへの移動: pagehide では書き終わる前にページが消えることがあるので、その手前でも書き始める（確認の画面は出さない）。
// それでも間に合わなかった分は、saveNow が残した控えから、次に開いたときに拾う（VS-14。下の pickUpLastEdit）
window.addEventListener('beforeunload', saveNow);
window.addEventListener('pagehide', e => { saveNow(); if (!e.persisted) { exportPanel.cancel(); void closeEditor(true); } editing.drop(); });
window.addEventListener('pageshow', e => { if (e.persisted && page.ed) void editing.hold(); }); // 「戻る」で、残っていたページに戻った（離れている間は鍵を持たない）
window.addEventListener('resize', fitFrame);
window.addEventListener('orientationchange', () => setTimeout(fitFrame, 200));
void timelineReady.then(() => {
  // タイムラインの幅・高さが変わったら合わせ直す（変えるのは次の画面の更新で。ResizeObserver の中で変えると警告が出るため）
  const ro = new ResizeObserver(() => requestAnimationFrame(fitFrame));
  ro.observe(/** @type {any} */ (frameEl.contentDocument).documentElement);
  ro.observe($('work'));
});
// 前に書き出した動画と作りかけ・書きかけの取り込みを片付ける（ほかのタブが書き出し中・取り込み中なら、その分は何もしない。それを見分ける鍵が無いブラウザーでは、取り込みの片付けはしない）
page.tidying = Promise.all([exportStore.cleanUp(), opfsSupport().locks ? mediaStore.cleanupIncomplete().catch(() => null) : null]);
void exclusive(async () => {
  await refreshList();
  const picked = await pickUp();
  await refreshSlots();
  const alive = (await Promise.all(openingMark.owners().map(async id => (id !== '' && !await gone(id) ? [id] : [])))).flat(); // 今まさに開いている、ほかの画面
  const stopped = openingMark.left(alive); // 枠が空でも調べる（見つけた印は、次に開けたときに消える）
  if (picked === 'failed') { stuck = 1; setText($('openStatus'), messageFor('LAST_EDIT_FAILED')); say(messageFor('LAST_EDIT_FAILED')); return; } // 自動で開くと、続きの編集で戻せなくなる
  if (page.slots.current === 'unreadable') setText($('openStatus'), unreadableText());
  if (page.slots.current !== 'ok') return;
  if (stopped) { setText($('openStatus'), '前に編集を開いている途中で止まったようなので、自動では開きませんでした。「続きを開く」で開けます。'); return; }
  await openSaved('auto');
});
// ---- editor2.html（VS-65）から COMMANDS_V5 を呼ぶ窓口。この画面（editor.html）は使わない ----
/**
 * 命令を 1 つ呼ぶ（「元に戻す」1 回）。select があれば、描き直す前に、選び直すのに使う。
 * @param {string} name @param {any} input @param {(session: any, result: any) => void} [select] @returns {Promise<{ok: boolean, code?: string, result?: any}>}
 */
async function applyV5(name, input, select) {
  const e = page.ed;
  if (!e) return { ok: false, code: 'NO_CLIPS' };
  const info = e.session.project.schemaVersion === 1 ? await audioInfo() : null;
  if (page.ed !== e || info === undefined) return { ok: false, code: 'AUDIO_INFO_MISSING' };
  /** @type {any} */ let out = { ok: false, code: 'TOUCHING' };
  try {
    command((s, f) => { out = s.apply(name, input, f, info); if (out.ok && select) select(s, out.result); return out; });
  } catch (err) { say(messageFor(codeOf(err))); redraw(); } // 再生がまだ扱えない値（編集は入っている）
  return out;
}
/** 画像のファイルを保存庫に入れて、今の編集の素材にする（フリーズの静止画）。できなければ null。 @param {File} file */
async function addStill(file) {
  /** @type {any} */ let asset = null;
  await exclusive(async () => {
    const e = page.ed, got = e && await importMedia(file, 'image');
    if (!got || page.ed !== e) return;
    const row = page.rows.find(r => r.id === got.entry.id);
    asset = (await /** @type {any} */ (e).materials.openImage({ id: got.entry.id, number: row ? row.number : 1 })).asset;
  });
  return asset;
}
/**
 * 動画のファイルを保存庫に入れて、命令の入力にする（重ねる動画。VS-76）。できなければ null。編集データは変えない。
 * @param {File} file @returns {Promise<{input: any, durationUs: number}|null>}
 */
async function addOverlaySource(file) {
  /** @type {any} */ let out = null;
  await exclusive(async () => {
    const e = page.ed, got = e && await importMedia(file, 'video');
    if (!got || page.ed !== e) return;
    await refreshList();
    const row = page.rows.find(r => r.id === got.entry.id);
    const materials = /** @type {any} */ (e).materials, m = await materials.open({ id: got.entry.id, number: row ? row.number : 1 });
    out = { input: { ...m.input, audioStreams: await materials.audioOf(m) }, durationUs: m.sourceEndUs };
  });
  return out;
}
/**
 * 音のファイル（VOICEVOX の声。VS-73）を保存庫に入れて、今の編集の素材にする。ほかの処理の途中なら null。編集データは変えない（足すのは呼ぶ側の命令）。
 * @param {File[]} files @param {AbortSignal} signal
 * @returns {Promise<{items: {file: File, asset: any, storeId: string, fresh: boolean}[], failures: Record<string, number>}|null>} asset: 開けなければ null
 */
async function addSounds(files, signal) {
  /** @type {any} */ let out = null;
  await exclusive(async () => {
    const e = page.ed;
    if (!e) return;
    const r = await importVoices(files, { signal, onProgress: () => {} });
    await refreshList();
    const items = [];
    for (const g of r.got) {
      const row = page.rows.find(x => x.id === g.entry.id);
      /** @type {any} */ let asset = null;
      try { asset = (await e.materials.openAudio({ id: g.entry.id, number: row ? row.number : 1 })).asset; } catch (err) { const code = codeOf(err); r.failures[code] = (r.failures[code] || 0) + 1; }
      items.push({ file: g.file, asset, storeId: g.entry.id, fresh: g.fresh });
    }
    out = { items, failures: r.failures };
  });
  return out;
}
/** 足さなかった声を、保存庫に残さない（今回新しく入れた分の id だけを渡すこと）。 @param {string[]} storeIds */
async function dropSounds(storeIds) {
  if (!storeIds.length) return;
  for (const id of storeIds) try { await mediaStore.remove(id); } catch (_) { /* 消せなければ、素材の一覧の「消す」で消せる */ }
  await refreshList();
}
/**
 * 保存庫の動画・画像を、今の編集に足す（新しい画面の「追加」とドラッグ。「元に戻す」1 回）。atUs が null なら末尾。
 * @param {string} storeId @param {number|null} [atUs]
 */
async function appendMaterial(storeId, atUs = null) {
  await exclusive(async () => {
    const e = page.ed, row = e && page.rows.find(r => r.id === storeId);
    if (!e || !row) return;
    if (row.kind === 'video') {
      const m = await e.materials.open({ id: row.id, number: row.number });
      const audioStreams = e.session.project.schemaVersion !== 1 ? await e.materials.audioOf(m) : null;
      if (page.ed !== e || !command((s, frame) => {
        const input = s.project.schemaVersion !== 1 ? { ...m.input, audioStreams: audioStreams || m.audioStreams || undefined } : m.input, before = atUs === null ? null : insertBefore(s.project, atUs);
        return before === null ? s.append(input, frame) : s.insert(input, frame, before);
      })) return;
      e.list.push(m); showColorNote();
    } else if (row.kind === 'image') {
      const m = await e.materials.openImage({ id: row.id, number: row.number }), info = await audioInfo();
      if (page.ed === e && info !== undefined) command((s, _f) => s.imageAdd(m.asset, s.frameCount - 1, info, atUs === null ? undefined : insertBefore(s.project, atUs)));
    }
  });
}
/**
 * 素材を 1 つ、タイムラインへ入れる。編集が無ければ、動画で新しく始める（今の「この動画で始める」と同じ道）。
 * 音は BGM にする（atUs があれば、その位置から）。できなければ理由を出す。
 * @param {string} storeId @param {number|null} [atUs]
 */
async function addMaterial(storeId, atUs = null) {
  if (page.busy || page.switching || page.exporting || page.opening) { note('ほかの処理の途中です。終わってから、もう一度追加してください。'); return; }
  const row = page.rows.find(r => r.id === storeId);
  if (!row) return;
  if (!page.ed) {
    if (row.kind !== 'video') { note('先に動画を追加してください。' + (row.kind === 'image' ? '画像' : '音') + 'は、そのあとで追加できます。'); return; }
    page.picks = [{ id: row.id, number: row.number }]; page.confirming = '';
    redraw();
    $('startBtn').click(); // 「新規プロジェクト」の設定（ui2/project-panel.js）も、このボタンで当たる
    // 保存してある前の編集がある: 一覧に残してから入れ替えるので、もう一度は聞かない（beforeDrop が、残せないときは止める）
    if (/** @type {string} */ (page.confirming) === 'start') $('startBtn').click();
    return;
  }
  if (row.kind === 'audio') {
    await exclusive(async () => {
      const e = page.ed;
      if (!e) return;
      if (atUs !== null) e.bridge.follow(e.session.clampFrame(Math.floor(atUs * e.session.frameRate.num / (e.session.frameRate.den * 1e6))));
      const why = e.session.problems(headFrame()).bgmAdd;
      if (why) refuse(why); else if (leaveText()) await useBgm(row.entry);
    });
    return;
  }
  await appendMaterial(storeId, atUs);
}
/**
 * ドラッグで置く素材を、指を離す前に開いておく（波形と写しの見積もりに要る）。編集データは変えない。
 * @param {string} storeId @returns {Promise<{item: import('./place.js').PlaceItem, info: any, material: any, name: string}|null>}
 */
async function prepareMaterial(storeId) {
  const e = page.ed, row = e && page.rows.find(r => r.id === storeId);
  if (!e || !row) return null;
  const at = { id: row.id, number: row.number };
  /** @type {any} */ let item, material = null;
  if (row.kind === 'video') {
    material = await e.materials.open(at);
    item = { kind: 'video', input: { ...material.input, audioStreams: await e.materials.audioOf(material) }, durationUs: material.sourceEndUs };
  } else if (row.kind === 'image') item = { kind: 'image', asset: (await e.materials.openImage(at)).asset };
  else item = { kind: 'audio', asset: (await e.materials.openAudio(at)).asset };
  const info = e.session.project.schemaVersion === 1 ? await audioInfo() : null;
  return page.ed === e && info !== undefined ? { item, info, material, name: row.name } : null;
}
/** 開いておいた素材を、指定の段・時刻に置く（exclusive の中から呼ぶ）。 @param {any} got @param {import('./place.js').PlacePlan} plan */
function placeNow(got, plan) {
  const e = page.ed;
  /** @type {any} */ let placed = null;
  if (!e || !command((s, frame) => { const r = s.place(plan, got.item, frame, got.info); if (r.ok) placed = r.result; return r; })) return null;
  if (got.material && !e.list.includes(got.material)) e.list.push(got.material);
  if (got.item.kind === 'video') { showColorNote(); if (placed.row !== 'main') /** @type {any} */ (window).__ui2Tracks?.setVideoSel(placed.clipId); }
  return placed;
}
/** 素材を、指定の段・時刻に置く。置けなければ理由を出す。 @param {string} storeId @param {import('./place.js').PlacePlan} plan */
async function placeMaterial(storeId, plan) {
  if (page.busy || page.switching || page.exporting || page.opening) { note('ほかの処理の途中です。終わってから、もう一度追加してください。'); return; }
  await exclusive(async () => {
    const got = await prepareMaterial(storeId);
    if (got) placeNow(got, plan);
  });
}
/** 素材を見るためのファイル（プレビュー・小さな絵）。 @param {string} storeId */
async function materialFile(storeId) {
  const row = page.rows.find(r => r.id === storeId);
  if (!row) return null;
  const { file, entry } = await mediaStore.open(storeId);
  return { kind: row.kind, name: row.name, file: file.slice(0, file.size, entry.mime || file.type) };
}
/** 「素材を取り込む」で選んだファイル（動画・画像・音）を、保存庫に入れる。タイムラインには足さない。 @param {File[]} files */
async function importMaterials(files) {
  await exclusive(async () => {
    /** @type {string[]} */ const failures = [];
    for (const f of files) {
      const kind = dropKind(f);
      if (!kind) { failures.push(messageFor('DROP_UNSUPPORTED')); continue; }
      if (kind === 'video' ? !await addVideo(f) : !await importMedia(f, kind)) failures.push($('importText').textContent);
    }
    if (failures.length) { const text = (files.length > 1 ? files.length + ' 個のうち ' + failures.length + ' 個は取り込めませんでした: ' : '') + [...new Set(failures)].join(' '); say(text); setText($('importText'), text); }
  });
}
/** 「新規プロジェクト」: 今の編集を片付けて、空の画面にする（編集は保存してあり、一覧に残る）。 @returns {Promise<boolean>} */
async function clearForNew() {
  // 開いてすぐは、前の編集を裏で読み込んでいる。待たずに進むと、あとから前の編集が出てしまう
  for (const until = performance.now() + 30000; page.busy || page.switching;) {
    if (performance.now() > until) { note('ほかの処理の途中です。終わってから、もう一度「作成する」を押してください。'); return false; }
    await new Promise(r => setTimeout(r, 50));
  }
  let done = !page.ed;
  await exclusive(async () => {
    if (!page.ed) return;
    if (!leaveText()) return;
    noteView();
    if (!await page.ed.saver.flush()) { say('保存できていない編集があるので、そのままにしました。'); return; }
    await closeEditor();
    editing.drop();
    await refreshSlots();
    showColorNote();
    done = true;
  });
  return done;
}
/**
 * 図形の画像（VS-94）を保存庫に入れて、名前を付けた素材にする。同じ名前の素材が今の編集にあれば、それを使う。できなければ null。
 * @param {{displayName: string, originalFileName: string}} names originalFileName に形と色が入る（ui2/shape-draw.js） @param {() => Promise<File>} make
 */
async function addNamedStill(names, make) {
  /** @type {any} */ let asset = null;
  await exclusive(async () => {
    const e = page.ed;
    if (!e) return;
    const materials = /** @type {any} */ (e).materials, had = e.session.project.assets.find((/** @type {any} */ a) => a.kind === 'image' && a.originalFileName === names.originalFileName);
    if (had) try { materials.fileOfAsset(had.id); asset = had; return; } catch (_) { /* 開いていなければ、作り直す */ }
    const got = await importMedia(await make(), 'image');
    if (!got || page.ed !== e) return;
    const row = page.rows.find(r => r.id === got.entry.id), item = { id: got.entry.id, number: row ? row.number : 1 };
    const opened = (await materials.openImage(item)).asset;
    asset = opened.originalFileName === names.originalFileName ? opened : (await materials.restoreImage({ ...opened, id: 'asset-' + newId(), ...names }, item)).asset;
  });
  return asset;
}
/** 保存庫にある動画・画像を、入れ替え（VS-94）の入力にする。できなければ null。編集データは変えない。 @param {string} storeId @returns {Promise<any>} */
async function openStored(storeId) {
  /** @type {any} */ let out = null;
  await exclusive(async () => {
    const e = page.ed, row = e && page.rows.find(r => r.id === storeId);
    if (!e || !row) return;
    const materials = /** @type {any} */ (e).materials, item = { id: row.id, number: row.number };
    if (row.kind === 'image') out = { image: (await materials.openImage(item)).asset };
    else if (row.kind === 'video') { const m = await materials.open(item); out = { video: { ...m.input, audioStreams: await materials.audioOf(m) }, durationUs: m.sourceEndUs }; }
  });
  return out;
}
/** @type {any} */ (window).__editorV5 = { apply: applyV5, audioInfo, addStill, addSounds, dropSounds, addRecording: voicePanel.addRecording, appendMaterial, addMaterial, prepareMaterial, placeMaterial, materialFile, importMaterials, clearForNew, addOverlaySource, addNamedStill, openStored, addText: onAddText, nameNext: (/** @type {string|null} */ name) => { page.newName = name; } };
/** editor2.html の段（VS-75。ui2/tracks.js）の帯が使う窓口。今の帯（open-close.js）と同じ順の扱いで、選ぶ・動かす。 */
const DRAG_PLAN = /** @type {const} */ ({ text: 'textPlan', bgm: 'bgmPlan', voice: 'voicePlan', photo: 'photoPlan' });
const SELECT = /** @type {const} */ ({ text: 'selectText', bgm: 'selectBgm', voice: 'selectVoice', photo: 'selectPhoto', scene: 'select' });
/** @type {any} */ (window).__editorTracks = {
  /** @param {keyof typeof SELECT} kind @param {string|null} id */
  select(kind, id) {
    if (!page.ed) return false;
    if (screenDrag.isDragging()) { refuse('TOUCHING'); return false; }
    if (!leaveText()) return false;
    say(null);
    if (kind === 'voice' || kind === 'photo') page.soundOpen = false;
    page.ed.session[SELECT[kind]](id);
    redraw();
    return true;
  },
  dragStart() {
    if (!page.ed) return false;
    commitText();
    if (screenDrag.isDragging() || !page.ed.bridge.halt()) { refuse('TOUCHING'); return false; }
    stopPlayback(true); say(null);
    return true;
  },
  /** @param {keyof typeof DRAG_PLAN} kind @param {any} plan */
  preview(kind, plan) { page[DRAG_PLAN[kind]] = plan; refresh(); },
  /** @param {'text'|'bgm'|'voice'|'photo'} kind @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t */
  drag(kind, t) { command((s, frame) => s[kind + 'Drag'](t, frame)); },
  redraw, say: note
};
/**
 * 保存したクリップ（VS-81）の素材を、今の編集で使えるように開く。編集データは変えない。
 * 保存庫に無い・開けないものの名前を返す（全部開ければ空）。ほかの処理の途中なら null。
 * @param {any[]} assets @returns {Promise<string[]|null>}
 */
async function openAssets(assets) {
  /** @type {string[]|null} */ let missing = null;
  await exclusive(async () => {
    const e = page.ed;
    if (!e) return;
    await refreshList();
    const lost = [];
    for (const a of assets) {
      const ref = String(a.storageRef), row = page.rows.find(r => 'media-store:' + r.id === ref && r.kind === a.kind);
      if (!row) { lost.push(a.displayName); continue; }
      try {
        const item = { id: row.id, number: row.number }, materials = /** @type {any} */ (e).materials;
        if (a.kind === 'video') e.list.push(await materials.restore(a, item, 2));
        else await materials[a.kind === 'audio' ? 'restoreAudio' : 'restoreImage'](a, item);
      } catch (_) { lost.push(a.displayName); }
    }
    missing = lost;
  });
  return missing;
}
/** @type {any} */ (window).__editorClips = { openAssets };
/** editor2.html の書き出し画面（VS-70）の窓口 */
/** @type {any} */ (window).__editorExport = exportPanel.screen;
/** 読み直すと途中のものが止まる間は true（ui2/update-notice.js）。 */
/** @type {any} */ (window).__editorBusy = () => !!(page.busy || page.exporting || page.switching);

// 試験（headless Chromium）から状態を読むための窓口。画面の動きには使わない
/** @type {any} */ (window).__editorPage = { get: () => page.ed, idle: () => !!page.ed && !page.busy && !page.switching && !page.exporting, report, isPlaying: () => page.playing, leave: () => { stopPlayback(true); say(null); refresh(); }, headFrame: () => headFrame(), visuals: stripVisuals, setTesting: (/** @type {any} */ v) => { page.testing = v; } };
