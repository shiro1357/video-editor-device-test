// 新しい画面のタイムラインの段（VS-75・VS-88）: 左の段の見出し（音・表示・ロック）、メインの左端の磁石（吸着）、上下の「＋」（段を足す）、段ごとの帯（T+1・メイン・T-1。どの段にも何でも置ける）、クリップの端への吸い付き、マーカー、「上へ」「下へ」、切り替えの印。
// 帯の操作（タップ・横に送る・端をつまむ・真ん中をつかむ）は、今の帯の部品（editor/text-strip.js・clip-strip.js）のまま。指で送る・慣性・ピンチはタイムライン本体が行う。
// 編集は editor/page.js の窓口（__editorTracks）か、命令（__editorV5.apply）。表示は textContent と SVG の要素だけ。
// 数値（見出しの幅・色）は、承認した見本の値。ほかは「実験的な初期値」。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { createPointerForwarder } from '../editor/pointer-forward.js';
import { exceedsTap, frameToX, usToFramePos } from '../editor/strip-math.js';
import { planTextMove, planTextTrim } from '../editor/text-plan.js';
import { createTextStrip } from '../editor/text-strip.js';
import { voiceLanes } from '../editor/voice-strip.js';
import { jumpTo } from './keyframes.js';
import { BIN_US, createWholeWave } from './whole-wave.js';
import { pickSnap, rowsOf } from './track-rows.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage.get();
const hooks = () => /** @type {any} */ (window).__editorTracks;
const v5 = () => /** @type {any} */ (window).__editorV5;
const frameEl = /** @type {HTMLIFrameElement} */ ($('timelineFrame'));
const make = (/** @type {string} */ tag, /** @type {string} */ className, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const button = (/** @type {string} */ className, /** @type {string} */ label, /** @type {string} */ text = '') => {
  const b = make('button', className, text);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  return b;
};
/** 線の絵（見本の形）。 @param {string} d */
function icon(d) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'tl-icon');
  path.setAttribute('d', d); svg.append(path);
  return svg;
}
const ICONS = {
  sound: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 010 6', muted: 'M4 9h4l5-4v14l-5-4H4zM16 9l5 6M21 9l-5 6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z', hidden: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM4 4l16 16',
  locked: 'M5 11h14v9H5zM8 11V8a4 4 0 018 0v3', unlocked: 'M5 11h14v9H5zM8 11V8a4 4 0 017.5-2',
  magnet: 'M5 4h4v8a3 3 0 006 0V4h4v8a7 7 0 01-14 0zM5 8h4M15 8h4', plus: 'M12 5v14M5 12h14', remove: 'M6 6l12 12M18 6L6 18', join: 'M4 6v12l8-6zM20 6v12l-8-6z'
};
/** 再生と書き出しが、まだこの切り替えに対応していないときの文。 */
const NOT_PLAYABLE = 'この切り替えは、まだ再生と書き出しが対応していないため、使えません。';

// ---- 画面の組み立て ----
const body = /** @type {HTMLElement} */ (document.querySelector('.ui2-tl-body'));
const stripRow = /** @type {HTMLElement} */ (document.querySelector('.strip-row'));
const rowsBox = make('div', 'tl-rows');
const corner = make('div', 'tl-corner'); // 目盛りの左の角。縦に送っても残る
/** 段の一番上と一番下の「＋」。 @param {'above'|'below'} side */
function addRowOf(side) {
  const row = make('div', 'tl-add'), b = button('tl-btn tl-add-btn', side === 'above' ? '上に段を足す' : '下に段を足す');
  b.id = side === 'above' ? 'tlAddBtn' : 'tlAddBelowBtn';
  b.append(icon(ICONS.plus));
  b.addEventListener('click', (/** @type {any} */ ev) => { if (ev.detail === 0) void v5().apply('addLane', { side }); }); // キーボード（指は下の emptyForwarder）
  row.append(b);
  return { row, b };
}
const addTop = addRowOf('above'), addBottom = addRowOf('below');
const mainRow = make('div', 'tl-row tl-row-main');
mainRow.dataset.kind = 'main';
const mainHead = make('div', 'tl-head'), joins = make('div', 'tl-joins');
body.insertBefore(rowsBox, stripRow);
// 「＋」の段の外側に、何も置かない段を 1 つずつ空ける
const spaceTop = make('div', 'tl-space'), spaceBottom = make('div', 'tl-space');
rowsBox.append(spaceTop, addTop.row, mainRow, addBottom.row, spaceBottom);
mainRow.append(stripRow, joins, mainHead);
body.insertBefore(corner, body.firstChild);

// 上の帯: 段を移す（マーカーの操作は、目盛りの左の角と、再生の線の上の「＋」）
const top = /** @type {HTMLElement} */ (document.querySelector('.ui2-tl-top'));
const move = make('span', 'tl-move');
const marks = make('div', 'tl-marks'), waves = make('div', 'tl-waves');
const markPrev = button('tl-side', '前のマーカーへ', '◀'), markNext = button('tl-side', '次のマーカーへ', '▶');
markPrev.id = 'tlMarkPrev'; markNext.id = 'tlMarkNext';
marks.append(markPrev, make('span', 'tl-side-name', 'マーカー'), markNext);
const wavePrev = button('tl-side', '前の波形タイプ', '◀'), waveNext = button('tl-side', '次の波形タイプ', '▶'), waveName = make('span', 'tl-side-name');
wavePrev.id = 'tlWavePrev'; waveNext.id = 'tlWaveNext'; waveName.id = 'tlWaveName';
waves.append(wavePrev, waveName, waveNext);
corner.append(marks, waves);
const upBtn = button('btn', '上の段へ移す', '↑ 上へ'), downBtn = button('btn', '下の段へ移す', '↓ 下へ');
upBtn.id = 'tlUp'; downBtn.id = 'tlDown';
move.append(upBtn, downBtn);
move.hidden = true;
top.prepend(move);

// 上の帯の真ん中のつまみ: 上へ引っぱるとタイムラインが広がり、下へ引っぱるとプレビューが広がる。段の高さは変えない
const HEIGHT_KEY = 'editor2.timelineHeight/1';
/** いちばん低いタイムラインと、残すプレビューの高さ（実験的な初期値） */
const MIN_TIMELINE_PX = 200, MIN_PREVIEW_PX = 160;
const grip = button('tl-grip', 'タイムラインの高さを変える（上下に引っぱる）');
grip.id = 'tlGrip'; grip.title = '上下に引っぱると、タイムラインとプレビューの広さが変わります';
grip.append(make('i', ''), make('i', ''));
top.insertBefore(grip, top.querySelector('#ui2KeyBtn'));
// つまみは帯の真ん中。帯が狭くて、真ん中に置くとほかのボタンや字に重なるときだけ、空いた所に並べる
function placeGrip() {
  const row = top.getBoundingClientRect(), half = grip.offsetWidth / 2, mid = (row.left + row.right) / 2;
  const hit = [...top.children].some(e => { if (e === grip) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.right > mid - half && r.left < mid + half; });
  grip.classList.toggle('tl-grip-flow', hit);
}
const gripSizes = new ResizeObserver(placeGrip);
const watchTop = () => { gripSizes.observe(top); for (const e of top.children) if (e !== grip) gripSizes.observe(e); placeGrip(); };
new MutationObserver(watchTop).observe(top, { childList: true });
watchTop();
let tall = 0;
try { tall = Number(window.localStorage.getItem(HEIGHT_KEY)) || 0; } catch (_) { /* 覚えられなくても、初めの高さで出す */ }
function applyHeight() {
  const box = /** @type {HTMLElement} */ (document.querySelector('.ui2-timeline'));
  const head = /** @type {HTMLElement} */ (document.querySelector('.ui2-top')), bar = /** @type {HTMLElement} */ (document.querySelector('.ui2-transport'));
  const most = window.innerHeight - head.offsetHeight - bar.offsetHeight - MIN_PREVIEW_PX;
  const value = tall && !$('work').classList.contains('no-edit') ? Math.round(Math.max(MIN_TIMELINE_PX, Math.min(most, tall))) + 'px' : '';
  if (box.style.height !== value) box.style.height = box.style.minHeight = box.style.maxHeight = value;
}
let pull = /** @type {null|{id: number, y: number, from: number, moved: boolean}} */ (null);
const heightNow = () => /** @type {HTMLElement} */ (document.querySelector('.ui2-timeline')).offsetHeight;
function keepHeight() {
  tall = heightNow();
  try { window.localStorage.setItem(HEIGHT_KEY, String(tall)); } catch (_) { /* 覚えられなくても、今は変わる */ }
}
grip.addEventListener('pointerdown', (/** @type {any} */ ev) => {
  if (pull) return;
  ev.preventDefault();
  try { grip.setPointerCapture(ev.pointerId); } catch (_) { /* なくても動く */ }
  pull = { id: ev.pointerId, y: ev.clientY, from: heightNow(), moved: false };
});
grip.addEventListener('pointermove', (/** @type {any} */ ev) => { if (pull && ev.pointerId === pull.id && (pull.moved || Math.abs(pull.y - ev.clientY) > 4)) { pull.moved = true; tall = Math.max(1, pull.from + pull.y - ev.clientY); applyHeight(); } });
for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) grip.addEventListener(n, (/** @type {any} */ ev) => { if (pull && ev.pointerId === pull.id) { if (pull.moved) keepHeight(); pull = null; } });
grip.addEventListener('keydown', (/** @type {any} */ ev) => {
  if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
  ev.preventDefault();
  tall = heightNow() + (ev.key === 'ArrowUp' ? 40 : -40); applyHeight(); keepHeight();
});

// 再生の線は、目盛りから一番下の「＋」まで切れずに 1 本（タイムラインの枠の真ん中）。上の端の「＋」でマーカーを打つ
const timelineBox = /** @type {HTMLElement} */ (document.querySelector('.ui2-timeline'));
const playLine = make('div', 'tl-playline'), markToggle = button('tl-mark-btn', '今の位置にマーカーを追加');
playLine.setAttribute('aria-hidden', 'true');
markToggle.id = 'tlMarkToggle';
const markHead = make('span', 'tl-mark-head');
markHead.append(icon(ICONS.plus));
markToggle.append(markHead);
timelineBox.append(playLine, markToggle);

// ---- 今の編集の読み出し ----
const seq = () => { const s = edit().session.project; return s.sequences.find((/** @type {any} */ q) => q.id === s.activeSequenceId); };
const markerList = () => (edit() ? seq().markers || [] : []);
const markerFrame = (/** @type {any} */ m) => Math.round(usToFramePos(m.timeUs, edit().session.frameRate));
const assetName = (/** @type {string} */ id) => edit()?.session.project.assets.find((/** @type {any} */ a) => a.id === id)?.displayName || '';

// ---- クリップの端への吸い付き ----
let snapOn = true;
function toggleSnap() {
  snapOn = !snapOn;
  built = null; // 見出しを描き直す
  hooks().say(snapOn ? '吸着をオンにしました。' : '吸着をオフにしました。');
}
/**
 * 帯の部品（root.snapFrames）から呼ばれる。動かしている端が、0・再生位置・マーカー・ほかのクリップの端の SNAP_PX 以内なら、そこに合うコマ数を返す。
 * @param {{clipId: string, part: 'start'|'end'|'body', rawFrames: number, frames: number, pxPerFrame: number}} t
 */
function snapFrames(t) {
  const e = edit();
  if (!snapOn || !e || t.rawFrames === 0) return t.frames;
  const s = e.session, rate = s.frameRate, q = seq(), all = [...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])].flatMap((/** @type {any} */ tr) => tr.clips);
  const own = all.find((/** @type {any} */ c) => c.id === t.clipId);
  if (!own) return t.frames;
  const pair = (q.voiceGroups || []).find((/** @type {any} */ g) => g.textClipId === t.clipId || g.audioClipId === t.clipId);
  const skip = (/** @type {any} */ c) => c.id === t.clipId || (own.linkedGroupId !== undefined && c.linkedGroupId === own.linkedGroupId) || (!!pair && (c.id === pair.textClipId || c.id === pair.audioClipId));
  const at = (/** @type {number} */ us) => usToFramePos(us, rate);
  // 帯に見えている端（BGM と声は、動画の終わりで切って見せる）
  const sound = q.audioTracks.some((/** @type {any} */ tr) => tr.clips.includes(own));
  const end = sound ? Math.min(own.timelineEndUs, s.durationUs) : own.timelineEndUs;
  const edges = t.part === 'start' ? [at(own.timelineStartUs)] : t.part === 'end' ? [at(end)] : [at(own.timelineStartUs), at(end)];
  const targets = [0, s.clampFrame(e.bridge.getFrame()), ...markerList().map(markerFrame), ...all.filter((/** @type {any} */ c) => !skip(c)).flatMap((/** @type {any} */ c) => [at(c.timelineStartUs), at(c.timelineEndUs)])];
  const hit = pickSnap(edges, targets, t.rawFrames, t.pxPerFrame);
  return hit === null ? t.frames : hit;
}
$('strip').snapFrames = snapFrames;
$('strip').labelOf = (/** @type {any} */ c) => assetName(c.assetId);

// ---- 段ごとの帯 ----
/** 重ねた動画を選んでいるとき（今の編集の部品は、重ねた動画を選べないので、ここで持つ） @type {string|null} */
let videoSel = null;
// 複数選択・リンク（VS-81）が使う窓口: 重ねた動画の選びは、この部品だけが持っている
/** @type {any} */ (window).__ui2Tracks = {
  videoSel: () => videoSel,
  /** @param {string|null} id */
  setVideoSel(id) { videoSel = id; hooks().redraw(); },
  /** 段の種類によらず、ID で 1 つ選ぶ。 @param {string} id */
  select(id) {
    const s = edit()?.session;
    if (!s) return;
    videoSel = null;
    if (seq().videoTracks.some((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === id && c.kind === 'video')) && !s.clips.some((/** @type {any} */ c) => c.id === id)) {
      if (hooks().select('scene', null)) videoSel = id;
    } else for (const kind of /** @type {const} */ (['scene', 'photo', 'text', 'voice', 'bgm'])) {
      if (!hooks().select(kind, id)) return;
      if (s.selectedId || s.selectedPhotoId || s.selectedTextId || s.selectedVoiceId || s.selectedBgmId) break;
    }
    hooks().redraw();
  }
};
/** @type {Map<number, any>} */
const lanes = new Map();
const allTracks = () => { const q = seq(); return [...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])]; };
const tracksOf = (/** @type {string[]} */ ids) => allTracks().filter((/** @type {any} */ t) => ids.includes(t.id));
const trackWith = (/** @type {string|null} */ clipId) => allTracks().find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === clipId));
const lockedMessage = 'この段はロックされています。鍵のボタンで解除できます。';
/** 帯の物の種類 → 見た目の色の名前 */
const CSS = { text: 'text', voice: 'voice', bgm: 'bgm', photo: 'photo', video: 'photo' };

/** その段に出すもの（帯の部品に渡す形）。違う種類が同じ段に並ぶ。 @param {any} lane */
function modelOf(lane) {
  const e = edit();
  if (!e) return null;
  const s = e.session, chosen = [s.selectedTextId, s.selectedVoiceId, s.selectedBgmId, s.selectedPhotoId, videoSel];
  const c = lane.cache;
  if (c && c.project === s.project && c.chosen === chosen.join()) return c;
  const q = seq(), tracks = tracksOf(lane.trackIds), ids = new Set(tracks.flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ x) => x.id)));
  const span = (/** @type {any} */ b, /** @type {string} */ kind, /** @type {number} */ endUs = b.timelineEndUs) => ({ id: b.id, kind, timelineStartUs: b.timelineStartUs, timelineEndUs: endUs, clip: b.clip });
  const sounds = (/** @type {any[]} */ list, /** @type {string} */ kind) => list.filter((/** @type {any} */ b) => ids.has(b.id) && b.silent !== 'all').map((/** @type {any} */ b) => span(b, kind, Math.min(b.timelineEndUs, s.durationUs)));
  /** @type {any[]} */
  const found = [
    ...tracks.filter((/** @type {any} */ t) => q.videoTracks.includes(t)).flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ x) => span({ id: x.id, timelineStartUs: x.timelineStartUs, timelineEndUs: x.timelineEndUs, clip: x }, x.kind === 'video' ? 'video' : 'photo'))),
    ...s.texts.filter((/** @type {any} */ t) => ids.has(t.id)).map((/** @type {any} */ t) => span(t, 'text')),
    ...sounds(s.voices, 'voice'), ...sounds(s.bgms, 'bgm')
  ].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  const steps = voiceLanes(found); // 重なったものは、少し下げて見せる
  const items = found.map((x, i) => ({ ...x, css: CSS[/** @type {'text'} */ (x.kind)], zOrder: steps[i], trackId: lane.trackIds[0] }));
  const selectedId = chosen.find(id => id && items.some(x => x.id === id)) || null;
  lane.cache = { project: s.project, chosen: chosen.join(), texts: items, frameRate: s.frameRate, selectedId };
  return lane.cache;
}
/** 箱に出す文（クリップの名前）。 @param {any} item */
function labelOf(item) {
  const s = edit().session, c = item.clip, kind = item.kind;
  if (kind === 'text') return c.text.replace(/\n/g, ' ');
  if (kind === 'video') return '動画・' + assetName(c.assetId);
  if (kind === 'photo') return '写真 ' + (s.photos.findIndex((/** @type {any} */ b) => b.id === item.id) + 1) + '・' + assetName(c.assetId);
  const list = kind === 'bgm' ? s.bgms : s.voices;
  return (kind === 'bgm' ? 'BGM ' : '声 ') + (list.findIndex((/** @type {any} */ b) => b.id === item.id) + 1) + '・' + Math.round(c.gain * 100) + ' %・' + assetName(c.assetId);
}
/** @param {any} lane @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t */
function planVideo(lane, t) {
  const s = edit().session, base = { texts: modelOf(lane).texts, clipId: t.clipId, frames: t.frames, rate: s.frameRate, durationUs: s.durationUs };
  return t.part === 'body' ? planTextMove(base) : planTextTrim({ ...base, edge: t.part });
}
const PLAN = { text: 'planText', voice: 'planVoice', bgm: 'planBgm', photo: 'planPhoto' };
// ---- 真ん中を掴んで、上下の段へ動かす（見本と同じ。左右と同時に動く） ----
/** 目盛りと波形の段を合わせた高さ（tracks.css の .tl-corner と同じ） */
const RULER_PX = 43;
/** 端のこの距離まで寄せると、縦に送る（実験的な初期値） */
const EDGE_PX = 36;
/** @type {null|{lane: any, clipId: string, dy: number, y: number, top: number, scroll: number, to: number}} */
let lift = null;
const ghost = make('div', 'tl-ghost'), ghostLabel = make('div', '');
ghost.setAttribute('aria-hidden', 'true');
ghost.append(ghostLabel);
const laneRow = (/** @type {number} */ n) => rowsOf(seq()).find(r => r.lane === n);
/** その段へ移せるか。メインとロックした段は不可。声と字幕の組は、相手の行き先も要る。 @param {string} clipId @param {number} from @param {number} to */
function canEnter(clipId, from, to) {
  const open = (/** @type {number} */ n) => { const row = laneRow(n); return !!row && row.kind === 'lane' && !row.tracks.some((/** @type {any} */ t) => t.locked); };
  if (!open(to)) return false;
  const g = (seq().voiceGroups || []).find((/** @type {any} */ x) => x.textClipId === clipId || x.audioClipId === clipId);
  if (!g) return true;
  const mate = trackWith(g.textClipId === clipId ? g.audioClipId : g.textClipId);
  const row = rowsOf(seq()).find(r => r.tracks.includes(mate));
  return !!row && open(row.lane + to - from);
}
/** 指の動きから行き先の段を決める。メインやロックした段の上では、直前の段のまま。 */
function aim() {
  if (!lift) return;
  const rows = /** @type {HTMLElement[]} */ ([...rowsBox.querySelectorAll('.tl-row')]), y = lift.top + lift.dy + body.scrollTop - lift.scroll;
  const row = rows.find(r => y < r.offsetTop + r.offsetHeight + 4) || rows[rows.length - 1], n = Number(row.dataset.lane || 0);
  if (n !== lift.to && (n === lift.lane.number || (n !== 0 && canEnter(lift.clipId, lift.lane.number, n)))) lift.to = n;
}
/** 帯の部品から: 指が dy だけ上下に動いた。行き先の段（今の段なら null）を返す。 @param {any} lane @param {number} dy @param {number} y */
function laneAt(lane, dy, y) {
  const clipId = modelOf(lane)?.selectedId;
  if (!clipId) return null;
  if (!lift || lift.lane !== lane || lift.clipId !== clipId) lift = { lane, clipId, dy, y, top: lane.row.offsetTop + lane.row.offsetHeight / 2, scroll: body.scrollTop, to: lane.number };
  lift.dy = dy; lift.y = y;
  aim();
  return lift.to === lane.number ? null : lift.to;
}
/** 動かしている間: 行き先の段に写しを出し、端では縦に送る。 */
function drawLift() {
  if (lift && !lift.lane.strip.isDragging()) lift = null;
  if (lift) {
    const box = body.getBoundingClientRect(), top = box.top + RULER_PX, over = lift.y - (box.bottom - EDGE_PX), under = top + EDGE_PX - lift.y;
    if (over > 0) body.scrollTop += Math.min(8, over / 4); else if (under > 0) body.scrollTop -= Math.min(8, under / 4);
    aim();
  }
  const target = lift && lift.to !== lift.lane.number ? lanes.get(lift.to) : null, own = target && /** @type {any} */ (lift).lane.root.querySelector('.selected');
  for (const l of lanes.values()) l.root.classList.toggle('tl-lifted', !!own && l === /** @type {any} */ (lift).lane);
  if (!target || !own) { if (ghost.isConnected) ghost.remove(); return; }
  if (ghost.parentNode !== target.root) target.root.append(ghost);
  ghost.className = 'tl-ghost ' + own.className;
  ghost.style.transform = own.style.transform; ghost.style.width = own.style.width;
  ghostLabel.className = own.firstChild.className; ghostLabel.style.transform = own.firstChild.style.transform;
  if (ghostLabel.textContent !== own.textContent) ghostLabel.textContent = own.textContent;
}

/** 帯の部品に渡す 1 段。 @param {number} number 段の番号 */
function createLane(number) {
  const row = make('div', 'tl-row'), head = make('div', 'tl-head'), laneBox = make('div', 'tl-lane text-strip-row');
  const root = make('div', 'strip text-strip');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'T' + (number > 0 ? '+' : '') + number + ' の段');
  row.dataset.kind = 'lane'; row.dataset.lane = String(number);
  laneBox.append(root); row.append(laneBox, head);
  root.snapFrames = snapFrames;
  /** @type {any} */ (root).labelInset = 146;
  const lane = { number, row, head, root, trackIds: /** @type {string[]} */ ([]), strip: /** @type {any} */ (null), cache: /** @type {any} */ (null), dragKind: 'text' };
  const kindOf = (/** @type {string} */ id) => modelOf(lane)?.texts.find((/** @type {any} */ x) => x.id === id)?.kind;
  /** @param {string|null} id */
  const select = id => {
    const kind = id === null ? null : kindOf(id);
    if (kind === 'video') { if (hooks().select('photo', null)) videoSel = id; } else { videoSel = null; hooks().select(/** @type {any} */ (kind || 'text'), id); }
    hooks().redraw();
  };
  lane.strip = createTextStrip({
    root, send: (type, p) => edit()?.bridge.send(type, p), getView: () => edit().bridge.view(), getModel: () => modelOf(lane),
    words: { name: '選んだもの', css: 'text', empty: '' },
    labelOf,
    plan: t => {
      const kind = kindOf(t.clipId);
      lane.dragKind = kind || lane.dragKind;
      return kind === 'video' ? planVideo(lane, t) : edit().session[PLAN[/** @type {'text'} */ (lane.dragKind)]](t);
    },
    onSelect: select,
    laneAt: (dy, y) => laneAt(lane, dy, y),
    onDragStart: () => {
      if (trackWith(modelOf(lane)?.selectedId)?.locked) { hooks().say(lockedMessage); return false; }
      return hooks().dragStart();
    },
    onPreview: p => { if (lane.dragKind !== 'video') hooks().preview(/** @type {any} */ (lane.dragKind), p); },
    onDrag: t => {
      if (t.lane !== undefined) { // 段も変わる: 時刻と一緒に、元に戻す 1 回で
        const kind = kindOf(t.clipId), at = t.frames === 0 ? null : kind === 'video' ? planVideo(lane, t) : edit().session[PLAN[/** @type {'text'} */ (kind)]](t);
        void v5().apply('moveToLane', { clipId: t.clipId, lane: t.lane, ...(at && at.deltaUs !== 0 ? { startUs: at.startUs } : {}) });
        return;
      }
      if (videoSel !== t.clipId) { hooks().drag(/** @type {any} */ (kindOf(t.clipId)), t); return; }
      const r = planVideo(lane, t);
      if (r.deltaUs !== 0) void v5().apply(t.part === 'body' ? 'moveItem' : 'trimItemEdge', t.part === 'body' ? { clipId: t.clipId, startUs: r.startUs } : { clipId: t.clipId, edge: t.part, deltaUs: r.deltaUs });
    }
  });
  lane.strip.setWidth(0);
  return lane;
}
function disposeLanes() {
  for (const l of lanes.values()) { l.strip.dispose(); l.row.remove(); }
  lanes.clear();
}

// ---- タイムラインの空いた所（上の帯・左の角と段の見出し・「＋」の段・キーフレームの行・下の余白）: 横に引くと送る。「＋」は押すと段を足す ----
/** 押したときにタイムラインが流れていた（止めるためのタップでは、選びを外さない） */
let wasMoving = false;
/** 何もない所をタップしたら、選んでいる物を外す。 */
function deselect() {
  const s = edit()?.session;
  if (!s || !(s.selectedId || movable())) return;
  if (!hooks().select('scene', null)) return;
  videoSel = null;
  hooks().redraw();
}
const emptyForwarder = createPointerForwarder({
  send: (type, p) => edit()?.bridge.send(type, p),
  onTap(x, y) {
    const at = document.elementFromPoint(x, y);
    const b = /** @type {HTMLButtonElement|null|undefined} */ (at?.closest('.tl-add-btn'));
    if (b) { if (!b.disabled) void v5().apply('addLane', { side: b.id === 'tlAddBtn' ? 'above' : 'below' }); return; }
    if (!wasMoving && !at?.closest('.kf-lane')) deselect();
  }
});
timelineBox.addEventListener('pointerdown', ev => {
  const t = /** @type {Element} */ (ev.target);
  if (!edit() || (ev.pointerType === 'mouse' && ev.button !== 0) || (t.closest('button, .kf-point, .kf-seg') && !t.closest('.tl-add-btn'))) return;
  if (!(t === body || t === rowsBox || t.classList.contains('tl-row') || t.closest('.ui2-tl-top, .tl-corner, .tl-head, .tl-add, .tl-space, .kf-lane'))) return;
  wasMoving = !!edit().bridge.isInteracting();
  ev.preventDefault();
  try { timelineBox.setPointerCapture(ev.pointerId); } catch (_) { /* なくても動く */ }
  emptyForwarder.down(ev);
});
for (const n of /** @type {const} */ (['move', 'up', 'cancel'])) timelineBox.addEventListener('pointer' + n, (/** @type {any} */ ev) => emptyForwarder[n](ev));

// 目盛り（タイムラインの枠の中）のタップでも外す。本物の指の操作だけを見る（帯から送り直した操作は、isTrusted が false）
let rulerDown = /** @type {null|{id: number, x: number, y: number}} */ (null);
function watchRuler() {
  const d = frameEl.contentDocument, canvas = d?.getElementById('t');
  if (!d || !canvas || canvas.dataset.tap) return;
  canvas.dataset.tap = '1';
  d.addEventListener('pointerdown', ev => {
    if (!ev.isTrusted) return;
    rulerDown = rulerDown || !edit() || edit().bridge.isInteracting() ? null : { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
  }, true); // 本体が受け取る前に、流れていたかを見る
  d.addEventListener('pointerup', ev => {
    const p = rulerDown;
    if (!ev.isTrusted || !p || ev.pointerId !== p.id) return;
    rulerDown = null;
    if (!exceedsTap(ev.clientX - p.x, ev.clientY - p.y)) deselect();
  }, true);
  d.addEventListener('pointercancel', ev => { if (ev.isTrusted) rulerDown = null; }, true);
}

// ---- 段の見出し ----
/** @param {any} head @param {string} name @param {{key: string, label: string, d: string, on: boolean, off?: string, act: () => void}[]} buttons */
function drawHead(head, name, buttons) {
  const key = JSON.stringify([name, buttons.map(b => [b.key, b.on, !!b.off, b.d])]);
  if (head.dataset.key === key) return;
  head.dataset.key = key;
  const label = make('span', 'tl-name', name), box = make('span', 'tl-btns');
  for (const b of buttons) {
    const e = button('tl-btn', name + 'の' + b.label);
    e.dataset.act = b.key;
    e.setAttribute('aria-pressed', String(b.on));
    if (b.off) { e.setAttribute('aria-disabled', 'true'); e.title = b.off; }
    e.append(icon(b.d));
    e.addEventListener('click', () => { if (b.off) hooks().say(b.off); else b.act(); });
    box.append(e);
  }
  head.replaceChildren(label, box);
}
/** メインの段の切り替え。左端は磁石（吸着）。表示を切ると映像だけが消え、音はミュートで決める。 @param {any} track */
function mainButtons(track) {
  const own = seq().audioTracks.filter((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined));
  const muted = own.length > 0 && own.every((/** @type {any} */ t) => t.muted), hidden = track.enabled === false, locked = !!track.locked;
  const set = (/** @type {any} */ patch) => { void v5().apply('setTrack', { trackId: track.id, ...patch }); };
  return [
    { key: 'snap', label: '吸着', d: ICONS.magnet, on: snapOn, act: toggleSnap },
    { key: 'mute', label: 'ミュート', d: muted ? ICONS.muted : ICONS.sound, on: muted, act: () => set({ muted: !muted }) },
    { key: 'view', label: '表示', d: hidden ? ICONS.hidden : ICONS.eye, on: hidden, act: () => set({ visible: hidden }) },
    { key: 'lock', label: 'ロック', d: locked ? ICONS.locked : ICONS.unlocked, on: locked, act: () => set({ locked: !locked }) }
  ];
}
/** ほかの段の切り替え。段のトラックが 2 本以上なら、まとめて変える。 @param {{lane: number, tracks: any[]}} r */
function laneButtons(r) {
  const q = seq(), tracks = r.tracks;
  const set = (/** @type {any} */ patch) => { void v5().apply(...(/** @type {[string, any]} */ (tracks.length === 1 ? ['setTrack', { trackId: tracks[0].id, ...patch }] : ['setLane', { lane: r.lane, ...patch }]))); };
  const filled = tracks.filter((/** @type {any} */ t) => t.clips.length > 0);
  // 音のある物（音の段と、重ねた動画の段）
  const loud = filled.filter((/** @type {any} */ t) => q.audioTracks.includes(t) || t.clips.some((/** @type {any} */ c) => c.kind === 'video'));
  // 表示の切り替えは、どの段にも出す（音の段を隠すと、音も鳴らない）
  const seen = filled.length ? filled : tracks;
  const muted = loud.length > 0 && loud.every((/** @type {any} */ t) => !!t.muted), hidden = seen.every((/** @type {any} */ t) => t.enabled === false), locked = tracks.every((/** @type {any} */ t) => !!t.locked);
  /** @type {any[]} */
  const list = [];
  if (loud.length) list.push({ key: 'mute', label: 'ミュート', d: muted ? ICONS.muted : ICONS.sound, on: muted, act: () => set({ muted: !muted }) });
  list.push({ key: 'view', label: '表示', d: hidden ? ICONS.hidden : ICONS.eye, on: hidden, act: () => set({ visible: hidden }) });
  list.push({ key: 'lock', label: 'ロック', d: locked ? ICONS.locked : ICONS.unlocked, on: locked, act: () => set({ locked: !locked }) });
  if (!filled.length) list.push({ key: 'remove', label: '段を消す', d: ICONS.remove, on: false, act: () => { void v5().apply('removeLane', { lane: r.lane }); } });
  return list;
}

// ---- 段の並びを合わせる ----
let built = /** @type {any} */ (null), owner = /** @type {any} */ (null), shown = '';
/** 選んだ物が変わったら、その段が目盛りの下に見えるように縦に送る。 */
function reveal() {
  const id = movable() || '';
  if (id === shown) return;
  const el = id && [...lanes.values()].map(l => l.root.querySelector('.selected')).find(Boolean);
  if (id && !el) return; // 描く前
  shown = id;
  if (!el) return;
  const row = /** @type {HTMLElement} */ (el.closest('.tl-row')).getBoundingClientRect(), box = body.getBoundingClientRect(), over = row.bottom - box.bottom, under = box.top + RULER_PX - row.top;
  if (under > 0) body.scrollTop -= under; else if (over > 0) body.scrollTop += over;
}
/** メインの段と、そのすぐ下の 1 段が見える所まで送る。 */
const showMain = () => { body.scrollTop = Math.max(0, mainRow.offsetTop + mainRow.offsetHeight + 98 - body.clientHeight); };
function sync() {
  const e = edit();
  if (owner !== e) {
    disposeLanes(); owner = e; built = null; videoSel = null; shown = '';
    // 開いたときは、メインの段を見せる
    requestAnimationFrame(() => requestAnimationFrame(showMain));
  }
  if (!e) return;
  const project = e.session.project;
  if (built === project) return;
  built = project;
  const rows = rowsOf(seq()), keep = new Set(rows.map(r => r.lane));
  for (const [key, l] of lanes) if (!keep.has(key)) { l.strip.dispose(); l.row.remove(); lanes.delete(key); }
  let before = /** @type {any} */ (addTop.row.nextSibling);
  for (const r of rows) {
    let row, head;
    if (r.kind === 'main') { row = mainRow; head = mainHead; } else {
      let lane = lanes.get(r.lane);
      if (!lane) { lane = createLane(r.lane); lanes.set(r.lane, lane); }
      lane.cache = null; lane.trackIds = r.tracks.map((/** @type {any} */ t) => t.id); row = lane.row; head = lane.head;
    }
    row.dataset.tracks = r.tracks.map((/** @type {any} */ t) => t.id).join(' ');
    row.classList.toggle('tl-off', r.tracks.every((/** @type {any} */ t) => t.enabled === false));
    row.classList.toggle('tl-locked', r.tracks.every((/** @type {any} */ t) => !!t.locked));
    if (before && before.classList.contains('kf-lane')) before = before.nextSibling; // キーフレームの行は、選んだ物の段のすぐ下に付いたまま
    if (row !== before) rowsBox.insertBefore(row, before); else before = before.nextSibling;
    drawHead(head, r.name, r.kind === 'main' ? mainButtons(r.tracks[0]) : laneButtons(r));
  }
  // 重ねた動画の選びは、消えていれば外す
  if (videoSel && !trackWith(videoSel)) videoSel = null;
}

// ---- マーカー ----
const here = () => edit().session.clampFrame(edit().bridge.getFrame());
function toggleMark() {
  const e = edit();
  if (!e) return;
  e.bridge.halt();
  const frame = here(), found = markerList().find((/** @type {any} */ m) => markerFrame(m) === frame);
  if (found) void v5().apply('deleteMarker', { markerId: found.id });
  else void v5().apply('addMarker', { markerId: 'marker-' + crypto.randomUUID(), timeUs: frameToUs(frame, e.session.frameRate) });
}
const markForwarder = createPointerForwarder({ send: (type, p) => edit()?.bridge.send(type, p), onTap: () => toggleMark() });
markToggle.addEventListener('pointerdown', (/** @type {any} */ ev) => { if (markToggle.disabled) return; ev.preventDefault(); try { markToggle.setPointerCapture(ev.pointerId); } catch (_) { /* なくても動く */ } markForwarder.down(ev); });
for (const n of /** @type {const} */ (['move', 'up', 'cancel'])) markToggle.addEventListener('pointer' + n, (/** @type {any} */ ev) => markForwarder[n](ev));
markToggle.addEventListener('click', (/** @type {any} */ ev) => { if (ev.detail === 0) toggleMark(); }); // キーボード
/** @param {1|-1} dir */
function goMark(dir) {
  if (!edit()) return;
  const frames = markerList().map(markerFrame), now = here();
  const to = dir < 0 ? frames.filter((/** @type {number} */ f) => f < now).pop() : frames.find((/** @type {number} */ f) => f > now);
  if (to === undefined) hooks().say(dir < 0 ? '前にマーカーはありません。' : '次にマーカーはありません。'); else jumpTo(to);
}
markPrev.addEventListener('click', () => goMark(-1));
markNext.addEventListener('click', () => goMark(1));
// 目盛りの上の印。タイムライン本体（timeline_only.html）は変えず、枠の上に重ねて描く（位置の式は帯と同じ）
const markLayer = make('div', 'tl-flags');
markLayer.setAttribute('aria-hidden', 'true');
body.insertBefore(markLayer, rowsBox);
/** @param {number} width @param {number} left */
function drawMarks(width, left) {
  const e = edit(), frames = e ? markerList().map(markerFrame) : [];
  while (markLayer.children.length > frames.length) markLayer.lastChild.remove();
  while (markLayer.children.length < frames.length) markLayer.append(make('i', 'tl-flag'));
  if (!e || !(width > 0)) return;
  const view = { ...e.bridge.view(), width };
  frames.forEach((/** @type {number} */ f, /** @type {number} */ i) => {
    const el = /** @type {HTMLElement} */ (markLayer.children[i]), x = frameToX(f, view);
    el.hidden = x < 0 || x > width;
    el.style.transform = 'translateX(' + (left + x - 5) + 'px)';
  });
}

// ---- 動画全体の音の波形（目盛りの下の段） ----
const WAVE_TYPES = ['下から伸びる棒', '上下に伸びる棒', 'つながった形'];
const WAVE_KEY = 'editor2.waveType/1';
let waveType = 0;
try { waveType = Math.max(0, Math.min(WAVE_TYPES.length - 1, Number(window.localStorage.getItem(WAVE_KEY)) || 0)); } catch (_) { /* 覚えられなくても、初めの形で出す */ }
const waveLayer = make('div', 'tl-wavebox'), waveCanvas = /** @type {HTMLCanvasElement} */ (make('canvas', 'tl-wave'));
waveCanvas.setAttribute('role', 'img'); waveCanvas.setAttribute('aria-label', '動画全体の音の波形');
waveLayer.append(waveCanvas);
body.insertBefore(waveLayer, rowsBox);
let waveDrawn = '';
/** 動画全体でいちばん大きい音（これが段の高さいっぱいになる） */
let peakOf = /** @type {any} */ (null), peak = 0;
const wholeWave = createWholeWave({
  edit, onChange: () => { waveDrawn = ''; },
  busy: () => { const e = edit(); return !e || /** @type {any} */ (window).__editorPage.isPlaying() || !/** @type {any} */ (window).__editorPage.idle() || e.bridge.isInteracting(); }
});
/** ドラッグで置く前の見積もりで、新しく置く分の範囲（色を変えて見せる） @type {{startUs: number, endUs: number}|null} */
let waveRange = null;
/** @type {any} */ (window).__ui2Wave = {
  /** @param {any} project 置いたとしたときの編集データ。null で今の編集に戻す @param {{startUs: number, endUs: number}|null} [range] */
  preview(project, range = null) { wholeWave.preview(project); waveRange = range; waveDrawn = ''; },
  read: () => wholeWave.read()
};
/** @param {number} step */
function pickWave(step) {
  waveType = (waveType + step + WAVE_TYPES.length) % WAVE_TYPES.length;
  try { window.localStorage.setItem(WAVE_KEY, String(waveType)); } catch (_) { /* 覚えられなくても、今は切り替わる */ }
  waveDrawn = '';
}
wavePrev.addEventListener('click', () => pickWave(-1));
waveNext.addEventListener('click', () => pickWave(1));
/** @param {number} width 目盛りの幅 */
function drawWholeWave(width) {
  const name = '波形 ' + (waveType + 1);
  if (waveName.textContent !== name) { waveName.textContent = name; waveName.title = '波形タイプ: ' + WAVE_TYPES[waveType]; }
  const e = edit(), data = wholeWave.read(), g = waveCanvas.getContext('2d');
  if (!g || !(width > 0)) return;
  const view = e ? e.bridge.view() : null, scale = Math.min(2, window.devicePixelRatio || 1), height = 21;
  const key = [width, scale, waveType, view?.pos, view?.pxPerFrame, data.length, waveRange?.startUs, waveRange?.endUs].join();
  if (key === waveDrawn) return;
  waveDrawn = key;
  waveCanvas.width = Math.round(width * scale); waveCanvas.height = height * scale;
  waveCanvas.style.width = width + 'px'; waveCanvas.style.height = height + 'px';
  g.setTransform(scale, 0, 0, scale, 0, 0);
  if (!e || !view || !data.length) return;
  const rate = e.session.frameRate, usPerPx = 1e6 * rate.den / rate.num / view.pxPerFrame, startUs = view.pos * 1e6 * rate.den / rate.num - width / 2 * usPerPx;
  if (peakOf !== data) { peakOf = data; peak = 0; for (let i = 0; i < data.length; i++) if (data[i] > peak) peak = data[i]; }
  const full = Math.max(peak, 0.05); // ほぼ無音の動画の雑音は、大きく見せない
  if (waveRange) {
    const a = (waveRange.startUs - startUs) / usPerPx, b = (waveRange.endUs - startUs) / usPerPx;
    g.fillStyle = 'rgba(84, 196, 186, 0.4)';
    g.fillRect(a, 0, b - a, height);
  }
  g.fillStyle = 'rgba(214, 218, 224, 0.85)';
  const step = waveType === 2 ? 1 : 3, tops = [];
  for (let x = 0; x < width; x += step) {
    const a = Math.floor((startUs + x * usPerPx) / BIN_US), b = Math.max(a + 1, Math.floor((startUs + (x + step) * usPerPx) / BIN_US));
    let top = 0;
    for (let i = Math.max(0, a); i < Math.min(data.length, b); i++) if (data[i] > top) top = data[i];
    tops.push(b > 0 && a < data.length ? Math.max(Math.sqrt(top / full) * (height - 1), 1) : 0); // 小さな音も見えるように、動画の中の最大に合わせて、平方根でふくらませる
  }
  if (waveType === 2) {
    g.beginPath();
    tops.forEach((h, x) => { if (h) g.rect(x, (height - h) / 2, 1, h); });
    g.fill();
  } else tops.forEach((h, i) => { if (h) g.fillRect(i * step, waveType === 0 ? height - h : (height - h) / 2, 2, h); });
}

// ---- 上へ・下へ ----
const movable = () => { const s = edit()?.session; return s ? s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || s.selectedPhotoId || videoSel : null; };
/** @param {'up'|'down'} direction */
async function moveTrack(direction) {
  const id = movable();
  if (!id) return;
  const r = await v5().apply('moveToAdjacentTrack', { clipId: id, direction });
  if (!r.ok && r.code === 'NO_CHANGE') hooks().say(direction === 'up' ? 'これより上には移動できません。' : 'これより下には移動できません。');
  const q = seq(), track = r.ok ? trackWith(id) : null;
  if (track && track.lane < 0 && !q.audioTracks.includes(track)) hooks().say('メインより下の段の絵や文字は、メインの映像の後ろになります。');
}
upBtn.addEventListener('click', () => { void moveTrack('up'); });
downBtn.addEventListener('click', () => { void moveTrack('down'); });

// ---- 切り替えの印（メインの場面の境目） ----
/** 段の左の見出しの幅（tracks.css の .tl-head と同じ）。帯はこの下まで伸びているので、名前などはこの右に出す。 */
const HEAD_PX = 146;
$('strip').labelInset = HEAD_PX;
/** @type {Map<string, {el: any, forwarder: any}>} */
const joinPool = new Map();
/** @param {string} clipId */
function createJoin(clipId) {
  const el = button('tl-join', 'トランジション');
  const box = make('span', 'tl-join-box');
  box.append(icon(ICONS.join));
  el.append(box);
  el.dataset.clip = clipId;
  // 指で横に動かしたときは、帯と同じようにタイムラインを送る
  const forwarder = createPointerForwarder({
    send: (type, p) => edit()?.bridge.send(type, p),
    onTap() {
      if (!hooks().select('scene', clipId)) return;
      videoSel = null;
      if ($('below').dataset.view !== 'transition') /** @type {any} */ (document.querySelector('.ui2-rail [data-open="transition"]')).click();
    }
  });
  el.addEventListener('pointerdown', (/** @type {any} */ ev) => { ev.preventDefault(); try { el.setPointerCapture(ev.pointerId); } catch (_) { /* なくても動く */ } forwarder.down(ev); });
  for (const n of /** @type {const} */ (['move', 'up', 'cancel'])) el.addEventListener('pointer' + n, (/** @type {any} */ ev) => forwarder[n](ev));
  el.addEventListener('click', (/** @type {any} */ ev) => { if (ev.detail === 0) { if (hooks().select('scene', clipId) && $('below').dataset.view !== 'transition') /** @type {any} */ (document.querySelector('.ui2-rail [data-open="transition"]')).click(); } }); // キーボード
  joins.append(el);
  return { el, forwarder };
}
/** @param {number} width 帯の幅 @param {number} left 帯の左端（段の中） */
function drawJoins(width, left) {
  const e = edit(), used = new Set();
  if (e && width > 0 && !e.strip.isTrimming()) {
    const s = e.session, view = { ...e.bridge.view(), width };
    const x = (/** @type {number} */ us) => frameToX(usToFramePos(us, s.frameRate), view);
    for (let i = 1; i < s.clips.length; i++) {
      const a = s.clips[i - 1], b = s.clips[i], at = x(b.timelineStartUs);
      if (b.timelineStartUs > a.timelineEndUs || at < HEAD_PX + 22 || at > width - 22) continue;
      // 短い場面と、選んでいる場面の両端（つまみがある）には出さない
      if (x(a.timelineEndUs) - x(a.timelineStartUs) < 60 || x(b.timelineEndUs) - at < 60 || a.id === s.selectedId || b.id === s.selectedId) continue;
      used.add(b.id);
      let j = joinPool.get(b.id);
      if (!j) { j = createJoin(b.id); joinPool.set(b.id, j); }
      j.el.style.transform = 'translateX(' + (left + at - 22) + 'px)';
    }
  }
  for (const [id, j] of joinPool) if (!used.has(id)) { j.forwarder.cancelAll(); j.el.remove(); joinPool.delete(id); }
}

/** 再生の線と「＋」を、タイムラインの枠の真ん中に合わせる。編集がまだ無いときも、線は下の段まで出す（「＋」は編集があるときだけ）。 */
function drawPlayLine() {
  const shown = frameEl.getBoundingClientRect().width > 0;
  if (playLine.hidden === shown) playLine.hidden = !shown;
  const noMark = !shown || !edit();
  if (markToggle.hidden !== noMark) markToggle.hidden = noMark;
  if (!shown) return;
  const f = frameEl.getBoundingClientRect(), t = timelineBox.getBoundingClientRect(), b = body.getBoundingClientRect();
  const x = f.left + f.width / 2 - t.left, y = b.top - t.top;
  const at = 'translate(' + x + 'px, ' + y + 'px)';
  if (playLine.style.transform !== at) { playLine.style.transform = at; markToggle.style.transform = at; }
  if (playLine.style.height !== b.height + 'px') playLine.style.height = b.height + 'px';
}
// ---- 毎フレーム ----
let kfSeen = 0;
function draw() {
  watchRuler();
  sync();
  const e = edit();
  const strip = $('strip'), left = parseFloat(strip.style.marginLeft) || 0, width = parseFloat(strip.style.width) || 0;
  for (const l of lanes.values()) {
    if (l.root.style.marginLeft !== left + 'px') l.root.style.marginLeft = left + 'px';
    if (l.root.style.width !== width + 'px') l.root.style.width = width + 'px';
    l.strip.setWidth(width);
    l.strip.render();
  }
  const kf = /** @type {HTMLElement|null} */ (document.querySelector('.kf-lane'));
  if (kf && (kf.style.marginLeft !== left + 'px' || kf.style.width !== width + 'px')) { kf.style.marginLeft = left + 'px'; kf.style.width = width + 'px'; }
  applyHeight();
  drawLift();
  // キーフレームの行が出た・増えたら、見える所まで送る（段が下に続くので、いちばん下とは限らない）
  const kfHeight = kf ? kf.offsetHeight : 0;
  if (kf && kfHeight > kfSeen) { const over = kf.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom; if (over > 0) body.scrollTop += over; }
  kfSeen = kfHeight;
  drawJoins(width, left);
  drawMarks(width, left);
  reveal();
  drawPlayLine();
  drawWholeWave(width);
  const none = !e || !e.session.clips.length;
  for (const b of [markPrev, markToggle, markNext, addTop.b, addBottom.b]) if (b.disabled !== none) b.disabled = none;
  const marked = !none && markerList().some((/** @type {any} */ m) => markerFrame(m) === here());
  if (markToggle.dataset.marked !== String(marked)) {
    markToggle.dataset.marked = String(marked);
    markToggle.setAttribute('aria-label', marked ? '今の位置のマーカーを消す' : '今の位置にマーカーを追加');
    markHead.replaceChildren(icon(marked ? ICONS.remove : ICONS.plus));
  }
  const hide = !movable();
  if (move.hidden !== hide) move.hidden = hide;
  // 段が多くて入りきらないときだけ、指で縦に送れるようにする
  const scroll = body.scrollHeight > body.clientHeight + 1;
  if (body.classList.contains('tl-scroll') !== scroll) body.classList.toggle('tl-scroll', scroll);
  if (e && videoSel && (e.session.selectedId || e.session.selectedTextId || e.session.selectedBgmId || e.session.selectedVoiceId || e.session.selectedPhotoId)) videoSel = null;
}
function tick() {
  requestAnimationFrame(tick);
  // タイムラインが描いた後に帯を描く（editor/open-close.js と同じ順）
  const w = /** @type {any} */ (frameEl.contentWindow);
  if (w?.requestAnimationFrame && edit()) w.requestAnimationFrame(draw); else draw();
}
tick();
