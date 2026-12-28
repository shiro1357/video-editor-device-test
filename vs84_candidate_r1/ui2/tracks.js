// 新しい画面のタイムラインの段（VS-75）: 左の段の見出し（音・表示・ロック・吸着・段を足す）、段ごとの帯、クリップの端への吸い付き、マーカー、「上へ」「下へ」、切り替えの印。
// 帯の操作（タップ・横に送る・端をつまむ・真ん中をつかむ）は、今の帯の部品（editor/text-strip.js・clip-strip.js）のまま。指で送る・慣性・ピンチはタイムライン本体が行う。
// 編集は editor/page.js の窓口（__editorTracks）か、命令（__editorV5.apply）。表示は textContent と SVG の要素だけ。
// 数値（吸い付きの 12px・見出しの幅・色）は、承認した見本の値。ほかは「実験的な初期値」。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { createPointerForwarder } from '../editor/pointer-forward.js';
import { frameToX, usToFramePos } from '../editor/strip-math.js';
import { planTextMove, planTextTrim } from '../editor/text-plan.js';
import { createTextStrip } from '../editor/text-strip.js';
import { voiceLanes } from '../editor/voice-strip.js';
import { jumpTo } from './keyframes.js';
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
  magnet: 'M5 4h4v8a3 3 0 006 0V4h4v8a7 7 0 01-14 0zM5 8h4M15 8h4', plus: 'M12 5v14M5 12h14', join: 'M4 6v12l8-6zM20 6v12l-8-6z'
};
/** 再生と書き出しが、まだこの切り替えに対応していないときの文。 */
const NOT_PLAYABLE = 'この切り替えは、まだ再生と書き出しが対応していないため、使えません。';

// ---- 画面の組み立て ----
const body = /** @type {HTMLElement} */ (document.querySelector('.ui2-tl-body'));
const stripRow = /** @type {HTMLElement} */ (document.querySelector('.strip-row'));
const rowsBox = make('div', 'tl-rows');
const addRow = make('div', 'tl-add');
const addBtn = button('tl-btn tl-add-btn', '段を足す'), snapBtn = button('tl-btn tl-snap', '吸着');
addBtn.id = 'tlAddBtn'; snapBtn.id = 'tlSnapBtn';
addBtn.append(icon(ICONS.plus));
snapBtn.append(icon(ICONS.magnet), make('span', '', '吸着'));
const menu = make('div', 'tl-menu');
menu.id = 'tlAddMenu';
menu.hidden = true;
const ADD = /** @type {const} */ ([['text', '文字の段', { kind: 'text' }], ['voice', '声・効果音の段', { kind: 'audio', followMode: 'follow-main', name: '効果音' }], ['bgm', 'BGM の段', { kind: 'audio', followMode: 'fixed', name: 'BGM' }], ['overlay', '重ねる物の段', { kind: 'video', name: '重ねる物' }]]);
for (const [key, label, input] of ADD) {
  const b = button('btn', label + 'を足す', label);
  b.dataset.add = key;
  b.addEventListener('click', () => { menu.hidden = true; void v5().apply('addTrack', { ...input }); });
  menu.append(b);
}
addRow.append(addBtn, snapBtn, menu);
const mainRow = make('div', 'tl-row tl-row-main');
mainRow.dataset.kind = 'main';
const mainHead = make('div', 'tl-head'), joins = make('div', 'tl-joins');
body.insertBefore(rowsBox, stripRow);
rowsBox.append(mainRow);
mainRow.append(stripRow, joins, mainHead);
body.insertBefore(addRow, body.firstChild); // 目盛りの左の角。縦に送っても残る

// 上の帯: マーカーと、段を移す
const top = /** @type {HTMLElement} */ (document.querySelector('.ui2-tl-top'));
const marks = make('span', 'tl-marks'), move = make('span', 'tl-move');
const markPrev = button('btn', '前のマーカーへ', '◀'), markToggle = button('btn', 'マーカーを追加・削除', 'マーカー'), markNext = button('btn', '次のマーカーへ', '▶');
markPrev.id = 'tlMarkPrev'; markToggle.id = 'tlMarkToggle'; markNext.id = 'tlMarkNext';
const upBtn = button('btn', '上の段へ移す', '↑ 上へ'), downBtn = button('btn', '下の段へ移す', '↓ 下へ');
upBtn.id = 'tlUp'; downBtn.id = 'tlDown';
marks.append(markPrev, markToggle, markNext);
move.append(upBtn, downBtn);
move.hidden = true;
top.prepend(marks, move);

// ---- 今の編集の読み出し ----
const seq = () => { const s = edit().session.project; return s.sequences.find((/** @type {any} */ q) => q.id === s.activeSequenceId); };
const markerList = () => (edit() ? seq().markers || [] : []);
const markerFrame = (/** @type {any} */ m) => Math.round(usToFramePos(m.timeUs, edit().session.frameRate));
const assetName = (/** @type {string} */ id) => edit()?.session.project.assets.find((/** @type {any} */ a) => a.id === id)?.displayName || '';

// ---- クリップの端への吸い付き ----
let snapOn = true;
function drawSnap() { snapBtn.setAttribute('aria-pressed', String(snapOn)); }
snapBtn.addEventListener('click', () => { snapOn = !snapOn; drawSnap(); hooks().say(snapOn ? '吸着をオンにしました。' : '吸着をオフにしました。'); });
drawSnap();
/**
 * 帯の部品（root.snapFrames）から呼ばれる。動かしている端が、0・再生位置・マーカー・ほかのクリップの端の 12px 以内なら、そこに合うコマ数を返す。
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
/** @type {Map<string, {key: string, kind: string, trackId: string, row: any, head: any, strip: any, root: HTMLElement, cache: any}>} */
const lanes = new Map();
const trackOf = (/** @type {string} */ id) => { const q = seq(); return [...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])].find((/** @type {any} */ t) => t.id === id); };
const lockedMessage = 'この段はロックされています。鍵のボタンで解除できます。';

/** その段に出すもの（帯の部品に渡す形）。 @param {any} lane */
function modelOf(lane) {
  const e = edit();
  if (!e) return null;
  const s = e.session, selected = { text: s.selectedTextId, voice: s.selectedVoiceId, bgm: s.selectedBgmId, overlay: s.selectedPhotoId || videoSel }[/** @type {'text'} */ (lane.kind)] || null;
  const c = lane.cache;
  if (c && c.project === s.project && c.selectedId === selected) return c;
  const track = trackOf(lane.trackId), ids = new Set(track ? track.clips.map((/** @type {any} */ x) => x.id) : []);
  const span = (/** @type {any} */ b, /** @type {number} */ zOrder, /** @type {number} */ endUs = b.timelineEndUs) => ({ id: b.id, trackId: lane.trackId, zOrder, timelineStartUs: b.timelineStartUs, timelineEndUs: endUs, clip: b.clip });
  /** @type {any[]} */
  let items = [];
  if (lane.kind === 'text') items = s.texts.filter((/** @type {any} */ t) => ids.has(t.id));
  else if (lane.kind === 'bgm') items = s.bgms.filter((/** @type {any} */ b) => ids.has(b.id) && b.silent !== 'all').map((/** @type {any} */ b) => span(b, 0, Math.min(b.timelineEndUs, s.durationUs)));
  else if (lane.kind === 'voice') {
    const shown = s.voices.filter((/** @type {any} */ b) => ids.has(b.id) && b.silent !== 'all'), steps = voiceLanes(shown);
    items = shown.map((/** @type {any} */ b, /** @type {number} */ i) => span(b, steps[i], Math.min(b.timelineEndUs, s.durationUs)));
  } else items = (track ? track.clips : []).map((/** @type {any} */ x) => ({ id: x.id, trackId: lane.trackId, zOrder: 0, timelineStartUs: x.timelineStartUs, timelineEndUs: x.timelineEndUs, clip: x }));
  lane.cache = { project: s.project, texts: items, frameRate: s.frameRate, selectedId: selected };
  return lane.cache;
}
/** 箱に出す文（クリップの名前）。 @param {string} kind @param {any} item */
function labelOf(kind, item) {
  const s = edit().session, c = item.clip;
  if (kind === 'text') return c.text.replace(/\n/g, ' ');
  if (kind === 'overlay') return (c.kind === 'video' ? '動画' : '写真 ' + (s.photos.findIndex((/** @type {any} */ b) => b.id === item.id) + 1)) + '・' + assetName(c.assetId);
  const list = kind === 'bgm' ? s.bgms : s.voices;
  return (kind === 'bgm' ? 'BGM ' : '声 ') + (list.findIndex((/** @type {any} */ b) => b.id === item.id) + 1) + '・' + Math.round(c.gain * 100) + ' %・' + assetName(c.assetId);
}
/** 重ねる段で使う「写真か動画か」。 @param {any} lane @param {string} id */
const isVideo = (lane, id) => trackOf(lane.trackId)?.clips.find((/** @type {any} */ c) => c.id === id)?.kind === 'video';
/** @param {any} lane @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t */
function planVideo(lane, t) {
  const s = edit().session, base = { texts: modelOf(lane).texts, clipId: t.clipId, frames: t.frames, rate: s.frameRate, durationUs: s.durationUs };
  return t.part === 'body' ? planTextMove(base) : planTextTrim({ ...base, edge: t.part });
}
/** 帯の部品に渡す 1 段。 @param {string} kind @param {string} trackId */
function createLane(kind, trackId) {
  const row = make('div', 'tl-row'), head = make('div', 'tl-head'), laneBox = make('div', 'tl-lane text-strip-row');
  const css = kind === 'overlay' ? 'photo' : kind;
  const root = make('div', 'strip text-strip' + (css === 'text' ? '' : ' ' + css + '-strip'));
  root.setAttribute('role', 'group');
  row.dataset.kind = kind; row.dataset.track = trackId;
  laneBox.append(root); row.append(laneBox, head);
  root.snapFrames = snapFrames;
  const lane = { key: kind + ':' + trackId, kind, trackId, row, head, root, strip: /** @type {any} */ (null), cache: /** @type {any} */ (null) };
  /** @param {string|null} id */
  const select = id => {
    if (kind !== 'overlay') { videoSel = null; hooks().select(/** @type {any} */ (kind), id); return; }
    if (id !== null && isVideo(lane, id)) { if (hooks().select('photo', null)) videoSel = id; } else { videoSel = null; hooks().select('photo', id); }
    hooks().redraw();
  };
  const previewKind = kind === 'overlay' ? 'photo' : kind;
  lane.strip = createTextStrip({
    root, send: (type, p) => edit()?.bridge.send(type, p), getView: () => edit().bridge.view(), getModel: () => modelOf(lane),
    words: { name: { text: '文字', voice: '声・効果音', bgm: 'BGM', overlay: '重ねる物' }[/** @type {'text'} */ (kind)], css, empty: '' },
    labelOf: item => labelOf(kind, item),
    plan: t => (videoSel === t.clipId ? planVideo(lane, t) : edit().session[{ text: 'planText', voice: 'planVoice', bgm: 'planBgm', overlay: 'planPhoto' }[/** @type {'text'} */ (kind)]](t)),
    onSelect: select,
    onDragStart: () => {
      if (trackOf(trackId)?.locked) { hooks().say(lockedMessage); return false; }
      return hooks().dragStart();
    },
    onPreview: p => { if (!(videoSel && lane.strip.isDragging())) hooks().preview(/** @type {any} */ (previewKind), p); },
    onDrag: t => {
      if (videoSel !== t.clipId) { hooks().drag(/** @type {any} */ (previewKind), t); return; }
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
/** その段で押せる切り替え。 @param {string} kind @param {any} track */
function headButtons(kind, track) {
  const set = (/** @type {any} */ patch) => { void v5().apply('setTrack', { trackId: track.id, ...patch }); };
  const mutedNow = () => {
    if (kind !== 'main') return !!track.muted;
    const own = seq().audioTracks.filter((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined));
    return own.length > 0 && own.every((/** @type {any} */ t) => t.muted);
  };
  const muted = mutedNow(), hidden = track.enabled === false, locked = !!track.locked;
  /** @type {any[]} */
  const list = [];
  // 再生と書き出し（playback/from-project.js）が扱えないのは、メインの段の非表示だけ（VS-76 で、ほかの段の消音・非表示は扱える）
  if (kind !== 'text' && !(kind === 'overlay' && track.clips.every((/** @type {any} */ c) => c.kind === 'image'))) list.push({ key: 'mute', label: 'ミュート', d: muted ? ICONS.muted : ICONS.sound, on: muted, act: () => set({ muted: !muted }) });
  if (kind !== 'voice' && kind !== 'bgm') list.push({ key: 'view', label: '表示', d: hidden ? ICONS.hidden : ICONS.eye, on: hidden, off: hidden || kind !== 'main' ? undefined : NOT_PLAYABLE, act: () => set({ visible: hidden }) });
  list.push({ key: 'lock', label: 'ロック', d: locked ? ICONS.locked : ICONS.unlocked, on: locked, act: () => set({ locked: !locked }) });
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
  const row = /** @type {HTMLElement} */ (el.closest('.tl-row')).getBoundingClientRect(), box = body.getBoundingClientRect(), over = row.bottom - box.bottom, under = box.top + 84 - row.top;
  if (under > 0) body.scrollTop -= under; else if (over > 0) body.scrollTop += over;
}
function sync() {
  const e = edit();
  if (owner !== e) {
    disposeLanes(); owner = e; built = null; videoSel = null; shown = '';
    // 開いたときは、メインの段（いちばん下）を見せる
    requestAnimationFrame(() => requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; }));
  }
  if (!e) return;
  const project = e.session.project;
  if (built === project) return;
  built = project;
  const rows = rowsOf(seq()), keep = new Set(rows.map(r => r.kind + ':' + r.track.id));
  for (const [key, l] of lanes) if (!keep.has(key)) { l.strip.dispose(); l.row.remove(); lanes.delete(key); }
  let before = /** @type {any} */ (rowsBox.firstChild);
  for (const r of rows) {
    let row, head;
    if (r.kind === 'main') { row = mainRow; head = mainHead; row.dataset.track = r.track.id; } else {
      const key = r.kind + ':' + r.track.id;
      let lane = lanes.get(key);
      if (!lane) { lane = createLane(r.kind, r.track.id); lanes.set(key, lane); }
      lane.cache = null; row = lane.row; head = lane.head;
    }
    row.classList.toggle('tl-off', r.track.enabled === false);
    row.classList.toggle('tl-locked', !!r.track.locked);
    if (row !== before) rowsBox.insertBefore(row, before); else before = before.nextSibling;
    drawHead(head, r.name, headButtons(r.kind, r.track));
  }
  // 重ねた動画の選びは、消えていれば外す
  if (videoSel && ![...seq().videoTracks].some((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === videoSel))) videoSel = null;
}

// ---- マーカー ----
const here = () => edit().session.clampFrame(edit().bridge.getFrame());
markToggle.addEventListener('click', () => {
  const e = edit();
  if (!e) return;
  e.bridge.halt();
  const frame = here(), found = markerList().find((/** @type {any} */ m) => markerFrame(m) === frame);
  if (found) void v5().apply('deleteMarker', { markerId: found.id });
  else void v5().apply('addMarker', { markerId: 'marker-' + crypto.randomUUID(), timeUs: frameToUs(frame, e.session.frameRate) });
});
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

// ---- 上へ・下へ ----
const movable = () => { const s = edit()?.session; return s ? s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || s.selectedPhotoId || videoSel : null; };
/** @param {'up'|'down'} direction */
async function moveTrack(direction) {
  const id = movable();
  if (!id) return;
  const r = await v5().apply('moveToAdjacentTrack', { clipId: id, direction });
  if (!r.ok && r.code === 'NO_CHANGE' && direction === 'down') hooks().say('これより下には移動できません。');
}
upBtn.addEventListener('click', () => { void moveTrack('up'); });
downBtn.addEventListener('click', () => { void moveTrack('down'); });
addBtn.addEventListener('click', () => { menu.hidden = !menu.hidden; });
document.addEventListener('pointerdown', ev => { if (!menu.hidden && !addRow.contains(/** @type {Node} */ (ev.target))) menu.hidden = true; }, true);

// ---- 切り替えの印（メインの場面の境目） ----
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
      if (b.timelineStartUs > a.timelineEndUs || at < 22 || at > width - 22) continue;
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

// ---- 毎フレーム ----
function draw() {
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
  if (kf && kf.style.marginLeft !== left + 'px') { kf.style.marginLeft = left + 'px'; kf.style.width = width + 'px'; }
  drawJoins(width, left);
  drawMarks(width, left);
  reveal();
  const none = !e || !e.session.clips.length;
  for (const b of [markPrev, markToggle, markNext, addBtn]) if (b.disabled !== none) b.disabled = none;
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
