// 右の欄の「ペンツール」と「トラッカー」（VS-83）。
// 編集は window.__editorV5.apply の命令を 1 つ呼ぶだけ（1 回の操作が「元に戻す」1 回）。表示は textContent だけ。
// プレビューの上に canvas を 1 枚重ねて、点を打つ・四角を指定する・追いかけた所を示す。数値は実験的な初期値。
import { frameToUs } from '../edit-core/index.js';
import { shownSourceUsAt } from '../playback/shown-source.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { messageFor } from '../editor/messages.js';
import { maskCenter } from '../gpu/animation.js';
import { createState, deletePoint, dragTo, endGesture, startGesture, toShape, toScreen, segmentControls, segmentCount } from '../pen-mask/index.js';
import { followKeyframes, mapper, maskKeyframes, moveAt, moved, pictureSize } from './mask-math.js';
import { openFrames, runTracker } from './track-run.js';
import { blockedReason } from './dry-run.js';
import { createSlider } from './slider.js';
import { toKeyframes } from '../tracker/keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const page = () => /** @type {any} */ (window).__editorPage;
const edit = () => page() && page().get();
/** 追いかける場面の長さの上限（コマ）。 */
const MAX_FRAMES = 3600;
/** 追いかけた所に重ねるマスクの大きさ（指定した四角に対して）と、効果の強さ。 */
const COVER_GROW = 1.2, COVER_FEATHER = 0.05, MOSAIC_PX = 40, BLUR_PX = 30, PEN_FEATHER = 0.02;

/** @param {string} tag @param {Record<string, any>} [attrs] @param {(Node|string)[]} children */
function el(tag, attrs = {}, ...children) {
  const e = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}
/** @param {string} id @param {string} text @param {() => void} onClick */
function button(id, text, onClick) {
  const b = el('button', { type: 'button', class: 'btn', id }, text);
  b.addEventListener('click', onClick);
  return b;
}
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden === on) e.hidden = !on; };
const off = (/** @type {any} */ e, /** @type {boolean} */ v) => { if (e.disabled !== v) e.disabled = v; };

// ---- 対象 ----
const sequence = (/** @type {any} */ project) => project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
/** 選んでいる場面・重ねた写真・重ねた動画。 @returns {{kind: 'scene'|'photo'|'video', clip: any}|null} */
function target() {
  const e = edit();
  if (!e) return null;
  const s = e.session, scene = s.selected(), photo = s.selectedPhoto();
  if (scene) return { kind: 'scene', clip: scene };
  if (photo) return { kind: 'photo', clip: photo.clip };
  const id = /** @type {any} */ (window).__ui2Tracks?.videoSel();
  const clip = id && sequence(s.project).videoTracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id);
  return clip ? { kind: 'video', clip } : null;
}
/** クリップの素材の大きさと、画面への置き方。 */
function geometry(/** @type {{kind: string, clip: any}} */ t) {
  const s = edit().session, seq = sequence(s.project), asset = s.project.assets.find((/** @type {any} */ a) => a.id === t.clip.assetId);
  return { asset, picture: pictureSize(asset), seq: { width: seq.width, height: seq.height }, fit: /** @type {'contain'|'cover'} */ (t.kind === 'scene' && seq.fit === 'cover' ? 'cover' : 'contain') };
}
const headUs = () => { const e = edit(), s = e.session; return frameToUs(s.clampFrame(e.bridge.getFrame()), s.frameRate); };
const inside = (/** @type {any} */ clip, /** @type {number} */ us) => us >= clip.timelineStartUs && us < clip.timelineEndUs;

/** 命令を 1 つ呼ぶ。断られたら理由を出す。 @param {string} name @param {any} input */
async function apply(name, input) {
  const why = await blockedReason(name, input);
  if (why) { say(why); return false; }
  const r = await v5().apply(name, input);
  if (!r.ok && r.code !== 'NO_CHANGE') say(messageFor(r.code));
  return r.ok;
}

// ---- 欄 ----
const status = el('p', { class: 'muted', id: 'mkStatus', role: 'status', 'aria-live': 'polite' });
const say = (/** @type {string} */ text) => setText(status, text);
const penBtn = button('mkPen', 'ペンツール', () => setMode(mode === 'pen' ? '' : 'pen'));
const penDelete = button('mkPenDelete', '点を消す', () => { if (state && state.selected !== null) { state = deletePoint(state, state.selected); commitPen(); } });
const penClear = button('mkPenClear', 'マスクを消す', () => { const t = target(); state = createState(); synced = 'null'; if (t?.clip.look?.mask) void apply('setLook', { clipId: t.clip.id, look: { mask: null } }); });
const penInvert = button('mkPenInvert', '反転', () => { const t = target(), m = t?.clip.look?.mask; if (m) void apply('setLook', { clipId: t.clip.id, look: { mask: { invert: !m.invert } } }); });
const feather = createSlider(document, { id: 'mkFeather', label: 'ふちのぼかし', min: 0, max: 100, unit: '%', def: PEN_FEATHER * 100, onCommit: v => { const t = target(); if (t?.clip.look?.mask) void apply('setLook', { clipId: t.clip.id, look: { mask: { feather: v / 100 } } }); } });
const penMosaic = button('mkPenMosaic', 'この形だけモザイク', () => void cover({ mosaic: { blockPx: MOSAIC_PX } }));
const penBlur = button('mkPenBlur', 'この形だけぼかす', () => void cover({ blur: { radiusPx: BLUR_PX } }));
const penHint = el('p', { class: 'muted' }, 'プレビューをタップして点を打ち、始めの点をもう一度タップして閉じます。引くと曲線になります。');
const penTools = el('div', { class: 'row' }, penDelete, penClear, penInvert);
const penCover = el('div', { class: 'row' }, penMosaic, penBlur);
const coverOff = button('mkCoverOff', '一部のモザイク・ぼかしを外す', () => { const t = target(); if (t) void apply('removeRegionCover', { clipId: t.clip.id }); });
const penBox = el('div', { class: 'mk', id: 'mkPenBox' }, el('h3', {}, 'ペンツール（マスク）'), el('div', { class: 'row' }, penBtn), penHint, penTools, feather.el, penCover, el('div', { class: 'row' }, coverOff));

const boxBtn = button('mkBox', '追いかける物を囲む', () => setMode(mode === 'box' ? '' : 'box'));
const runBtn = button('mkRun', '追いかける', () => void run());
const stopBtn = button('mkStop', '中止', () => abort?.abort());
const resetBtn = button('mkReset', '囲みをやり直す', () => { job = null; say(''); });
const bar = el('progress', { id: 'mkBar', max: '1', value: '0' });
const lostList = el('div', { class: 'row', id: 'mkLost' });
const useMosaic = button('mkUseMosaic', '追いかけた所にモザイク', () => void useCover({ mosaic: { blockPx: MOSAIC_PX } }));
const useBlur = button('mkUseBlur', '追いかけた所をぼかす', () => void useCover({ blur: { radiusPx: BLUR_PX } }));
const useMask = button('mkUseMask', '今のマスクを動かす', () => void moveMask());
const followPick = el('select', { id: 'mkFollowPick', 'aria-label': '動かす写真・文字' });
const followBtn = button('mkFollow', '選んだ写真・文字をついていかせる', () => void follow());
const uses = el('div', { class: 'mk', id: 'mkUses' }, el('h3', {}, '結果の使い道'), el('div', { class: 'row' }, useMosaic, useBlur, useMask), followPick, el('div', { class: 'row' }, followBtn));
const trackBox = el('div', { class: 'mk', id: 'mkTrackBox' }, el('h3', {}, 'トラッカー（追いかける）'), el('div', { class: 'row' }, boxBtn, runBtn, stopBtn, resetBtn), bar, lostList, uses);
const panel = el('div', { id: 'maskPanel' }, penBox, trackBox, status);
document.querySelector('.ui2-props-in')?.append(panel);

// ---- プレビューの上の canvas ----
const stage = el('canvas', { class: 'mk-stage', id: 'mkStage' });
stage.hidden = true;
$('screenBox').append(stage);
/** @type {''|'pen'|'box'} */ let mode = '';
/** @type {ReturnType<typeof createState>|null} */ let state = null;
/** state の元にした、編集データの点 */ let synced = '';
/** @type {any} */ let gesture = null;
/** @type {{x0: number, y0: number, x1: number, y1: number, id: number}|null} */ let dragBox = null;
/**
 * 追いかけの指定と結果。
 * @type {{clipId: string, key: string, anchors: {frame: number, box: {u: number, v: number, w: number, h: number}}[], out: null|{results: any[], frame: {width: number, height: number}, timesUs: number[], lost: {startUs: number, endUs: number|null}[], ref: number}}|null}
 */
let job = null;
/** @type {AbortController|null} */ let abort = null;
/** 場面の中身が変わったかを見る文字列。 @param {any} c */
const keyOf = c => JSON.stringify([c.assetId, c.sourceInUs, c.sourceOutUs, c.timelineStartUs, c.timelineEndUs, c.reversed, c.speedCurve]);
let clipId = '';

/** @param {''|'pen'|'box'} next */
function setMode(next) {
  gesture = null; dragBox = null; state = null; synced = '';
  mode = next;
  if (mode) { const e = edit(); e?.bridge.halt(); say(mode === 'box' ? '追いかける物を、指で斜めになぞって囲みます。' : ''); } else say('');
}

/** CSS の画素での、編集の画面の位置。 */
function view(/** @type {{width: number, height: number}} */ seq) {
  const r = { width: stage.clientWidth, height: stage.clientHeight }, k = Math.min(r.width / seq.width, r.height / seq.height);
  return { k, x: (r.width - seq.width * k) / 2, y: (r.height - seq.height * k) / 2 };
}
/** 指の位置 → canvas の CSS の画素（プレビューの拡大の分を戻す）。 */
function localPoint(/** @type {PointerEvent} */ e) {
  const r = stage.getBoundingClientRect(), z = r.width / stage.clientWidth || 1;
  return /** @type {[number, number]} */ ([(e.clientX - r.left) / z, (e.clientY - r.top) / z]);
}
/** 今の時刻の、素材の uv ⇔ canvas の CSS の画素。 */
function frameMap(/** @type {{kind: string, clip: any}} */ t) {
  const g = geometry(t), us = headUs(), v = view(g.seq), map = mapper(t.clip, g.picture, g.seq, g.fit, us);
  return {
    ...g, us, map, v,
    toCss: (/** @type {number} */ u, /** @type {number} */ w) => { const p = map.toSeq(u, w); return [v.x + p.x * v.k, v.y + p.y * v.k]; },
    toUv: (/** @type {number} */ x, /** @type {number} */ y) => map.toSource((x - v.x) / v.k, (y - v.y) / v.k)
  };
}
/** ペンの形の操作に渡す座標（動きを当てる前の形の上の、画面と同じ大きさの画素）。 */
function penSpace(/** @type {ReturnType<typeof frameMap>} */ f, /** @type {any} */ clip) {
  const width = f.map.width * f.v.k, height = f.map.height * f.v.k;
  const move = moveAt(clip, f.us), m = clip.look?.mask, center = m?.shape === 'pen' ? maskCenter(m) : null;
  return {
    view: { x: 0, y: 0, width, height },
    from(/** @type {PointerEvent} */ e) {
      const p = f.toUv(...localPoint(e)), q = center ? moved(p, center, move, f.picture, true) : p;
      return /** @type {[number, number]} */ ([q.u * width, q.v * height]);
    },
    css(/** @type {number} */ x, /** @type {number} */ y) {
      const p = center ? moved({ u: x, v: y }, center, move, f.picture) : { u: x, v: y };
      return f.toCss(p.u, p.v);
    }
  };
}

/** 閉じた形を編集データに入れる（変わったときだけ）。 */
function commitPen() {
  const t = target();
  if (!t || !state || !state.closed) return;
  const shape = toShape(state), points = JSON.stringify(shape.points), old = t.clip.look?.mask;
  if (points === synced) return;
  synced = points;
  void apply('setLook', { clipId: t.clip.id, look: { mask: { shape: 'pen', points: shape.points, ...(old?.shape === 'pen' ? {} : { feather: PEN_FEATHER }) } } })
    .then(ok => { if (!ok) synced = ''; });
}

stage.addEventListener('pointerdown', (/** @type {PointerEvent} */ e) => {
  const t = target();
  if (!t || !e.isPrimary || !inside(t.clip, headUs())) return;
  e.preventDefault(); e.stopPropagation();
  stage.setPointerCapture(e.pointerId);
  const f = frameMap(t);
  if (mode === 'pen' && state) {
    const s = penSpace(f, t.clip), [x, y] = s.from(e);
    gesture = { g: startGesture(state, s.view, x, y), space: s, id: e.pointerId };
  } else if (mode === 'box') {
    const [x, y] = localPoint(e);
    dragBox = { x0: x, y0: y, x1: x, y1: y, id: e.pointerId };
  }
});
stage.addEventListener('pointermove', (/** @type {PointerEvent} */ e) => {
  if (gesture && e.pointerId === gesture.id) { const [x, y] = gesture.space.from(e); gesture.g = dragTo(gesture.g, x, y); }
  if (dragBox && e.pointerId === dragBox.id) [dragBox.x1, dragBox.y1] = localPoint(e);
});
stage.addEventListener('pointerup', (/** @type {PointerEvent} */ e) => {
  if (gesture && e.pointerId === gesture.id) { state = endGesture(gesture.g); gesture = null; commitPen(); }
  if (dragBox && e.pointerId === dragBox.id) { const b = dragBox; dragBox = null; addAnchor(b); }
});
stage.addEventListener('pointercancel', () => { gesture = null; dragBox = null; });

/** 囲んだ四角を、今のコマの指定にする。 @param {{x0: number, y0: number, x1: number, y1: number}} b */
function addAnchor(b) {
  const t = target();
  if (!t) return;
  const f = frameMap(t), c = f.toUv((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
  const w = Math.abs(b.x1 - b.x0) / (f.map.width * f.v.k), h = Math.abs(b.y1 - b.y0) / (f.map.height * f.v.k);
  if (!(w > 0.02 && h > 0.02 && c.u >= 0 && c.u <= 1 && c.v >= 0 && c.v <= 1)) { say('もう少し大きく、動画の中を囲んでください。'); return; }
  const s = edit().session, frame = s.clampFrame(edit().bridge.getFrame());
  if (!job || job.clipId !== t.clip.id || job.key !== keyOf(t.clip)) job = { clipId: t.clip.id, key: keyOf(t.clip), anchors: [], out: null };
  job.anchors = [...job.anchors.filter(a => a.frame !== frame), { frame, box: { u: c.u - w / 2, v: c.v - h / 2, w, h } }];
  job.out = null;
  setMode('');
  say(job.anchors.length > 1 ? '指定を足しました。「追いかける」を押してください。' : '「追いかける」を押してください。');
}

const TRACK_WORDS = { BOX_NOT_TRACKABLE: '囲んだ中に模様がほとんど無く、追いかけられません。模様のある所を囲んでください。', BOX_INVALID: '囲みが小さすぎます。大きく囲んでください。', FRAME_FAILED: '動画のコマを読めませんでした。', WORKER_FAILED: 'この端末では追いかけを始められませんでした。' };
async function run() {
  const t = target();
  if (abort || !job || !t || t.clip.id !== job.clipId) return;
  const e = edit(), s = e.session, clip = t.clip, rate = s.frameRate, g = geometry(t), mine = job;
  if (job.key !== keyOf(clip)) { job = null; say('場面が変わったので、囲み直してください。'); return; }
  const first = frameAtOrAfter(clip.timelineStartUs, rate), count = frameAtOrAfter(clip.timelineEndUs, rate) - first;
  if (count > MAX_FRAMES) { say('場面が長すぎます。分割して短くしてから追いかけてください。'); return; }
  e.bridge.halt();
  const timesUs = Array.from({ length: count }, (_, i) => frameToUs(first + i, rate));
  const sourceUs = timesUs.map(us => Math.min(clip.sourceOutUs - 1, shownSourceUsAt(clip, us, rate)));
  const controller = abort = new AbortController();
  /** @type {any} */ let frames = null;
  try {
    bar.value = 0; say('追いかけています…');
    frames = await openFrames(e.materials.fileOfAsset(clip.assetId), sourceUs, g.picture);
    const anchors = mine.anchors.map(a => ({ index: a.frame - first, box: { x: a.box.u * frames.width, y: a.box.v * frames.height, width: a.box.w * frames.width, height: a.box.h * frames.height } }))
      .filter(a => a.index >= 0 && a.index < count);
    if (!anchors.length) throw Object.assign(new Error(), { code: 'BOX_INVALID' });
    const results = await runTracker({ frames, frameCount: count, anchors, signal: controller.signal, onProgress: (done, total) => { bar.value = total ? done / total : 1; say('追いかけています… ' + Math.round(bar.value * 100) + '%'); } });
    const lost = toKeyframes(results, { timesUs }).lostRanges;
    mine.out = { results, frame: { width: frames.width, height: frames.height }, timesUs, lost, ref: anchors[0].index };
    say(lost.length ? '追いかけました。見失った区間が ' + lost.length + ' か所あります。下のボタンでそこへ移り、囲み直せます。' : '追いかけました。使い道を選んでください。');
  } catch (err) {
    const code = /** @type {any} */ (err).code;
    say(code === 'ABORTED' ? '中止しました。' : /** @type {any} */ (TRACK_WORDS)[code] || '追いかけられませんでした。');
  } finally {
    frames?.dispose();
    abort = null;
    lostKey = '';
  }
}

/** 追いかけた場面がまだ同じか。違えば理由を出す。 */
function result() {
  const t = target();
  if (!job?.out || !t || t.clip.id !== job.clipId) return null;
  if (job.key !== keyOf(t.clip)) { job = null; say('場面が変わったので、追いかけ直してください。'); return null; }
  if (t.clip.look?.crop?.tiltDeg) { say('傾きを直した場面では、追いかけの結果を使えません。'); return null; }
  return { t, out: job.out, anchor: job.anchors[0] };
}
/** クリップの始まりからの時刻。 */
const local = (/** @type {number[]} */ timesUs, /** @type {any} */ clip) => timesUs.map(us => Math.max(0, us - clip.timelineStartUs));

/** 場面の一部だけに効果をかける（手前に重ねる）。 */
async function addCover(/** @type {any} */ t, /** @type {any} */ look, /** @type {any} */ keyframes) {
  const ok = await apply('addRegionCover', { clipId: t.clip.id, look, ...(keyframes ? { keyframes } : {}) });
  if (ok) say('この場面の一部にかけました。分割や長さを変えても付いてきます。');
}
async function cover(/** @type {any} */ effect) {
  const t = target();
  if (t?.kind !== 'scene' || t.clip.look?.mask?.shape !== 'pen') return;
  setMode('');
  await addCover(t, { mask: t.clip.look.mask, ...effect }, null);
}
async function useCover(/** @type {any} */ effect) {
  const r = result();
  if (!r || r.t.kind !== 'scene') return;
  const { box } = r.anchor, mask = { shape: 'ellipse', centerX: box.u + box.w / 2 - 0.5, centerY: box.v + box.h / 2 - 0.5, width: box.w * COVER_GROW, height: box.h * COVER_GROW, feather: COVER_FEATHER };
  const keyframes = maskKeyframes(r.out.results, { timesUs: local(r.out.timesUs, r.t.clip), ref: r.out.ref, frame: r.out.frame, mask });
  await addCover(r.t, { mask, ...effect }, keyframes);
}
async function moveMask() {
  const r = result(), mask = r?.t.clip.look?.mask;
  if (!r || !mask) return;
  const keyframes = maskKeyframes(r.out.results, { timesUs: local(r.out.timesUs, r.t.clip), ref: r.out.ref, frame: r.out.frame, mask, move: moveAt(r.t.clip, r.out.timesUs[r.out.ref]) });
  if (await apply('setKeyframes', { clipId: r.t.clip.id, keyframes })) say('マスクが追いかけた物についていきます。');
}
/** ついていかせられるもの: 重ねた写真・動画と文字。 */
function followTargets(/** @type {any} */ clip) {
  const seq = sequence(edit().session.project), main = seq.primaryVideoTrackId;
  const overlaps = (/** @type {any} */ c) => c.id !== clip.id && c.timelineStartUs < clip.timelineEndUs && c.timelineEndUs > clip.timelineStartUs;
  let pictures = 0, texts = 0;
  return [
    ...seq.videoTracks.filter((/** @type {any} */ t) => t.id !== main).flatMap((/** @type {any} */ t) => t.clips).map((/** @type {any} */ c) => ({ clip: c, name: (c.kind === 'video' ? '重ねた動画 ' : '写真 ') + ++pictures })),
    ...seq.textTracks.flatMap((/** @type {any} */ t) => t.clips).map((/** @type {any} */ c) => ({ clip: c, name: '文字 ' + ++texts + '「' + [...c.text].slice(0, 10).join('') + '」' }))
  ].filter(x => overlaps(x.clip));
}
async function follow() {
  const r = result();
  if (!r) return;
  const found = followTargets(r.t.clip).find(x => x.clip.id === followPick.value);
  if (!found) return;
  const g = geometry(r.t);
  const keyframes = followKeyframes(r.out.results, { timesUs: r.out.timesUs, ref: r.out.ref, frame: r.out.frame, source: r.t.clip, picture: g.picture, seq: g.seq, fit: g.fit, target: found.clip });
  if (!keyframes) { say('追いかけた時間に、その写真・文字は出ていません。'); return; }
  if (await apply('setKeyframes', { clipId: found.clip.id, keyframes, loop: null })) say(found.name + ' が追いかけた物についていきます。');
}

// ---- 毎フレーム ----
let lostKey = '', pickKey = '';
function drawLost() {
  const lost = job?.out?.lost || [], key = JSON.stringify(lost);
  if (key === lostKey) return;
  lostKey = key;
  const s = edit().session, time = (/** @type {number} */ us) => (us / 1e6).toFixed(1) + '秒';
  lostList.replaceChildren(...lost.map((r, i) => button('mkLost-' + i, '見失い ' + time(r.startUs) + (r.endUs === null ? 'から最後まで' : '〜' + time(r.endUs)), () => {
    const e = edit();
    e.bridge.halt();
    e.bridge.follow(s.clampFrame(frameAtOrAfter(r.startUs, s.frameRate)));
    $('ui2Forward').click(); $('ui2Back').click(); // 絵を出し直す（指で押したときと同じ道）
    setMode('box');
  })));
}

const g2 = /** @type {CanvasRenderingContext2D} */ (stage.getContext('2d'));
function paint(/** @type {{kind: string, clip: any}} */ t) {
  const dpr = window.devicePixelRatio || 1, r = { width: stage.clientWidth, height: stage.clientHeight };
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (stage.width !== w || stage.height !== h) { stage.width = w; stage.height = h; }
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.clearRect(0, 0, r.width, r.height);
  if (!inside(t.clip, headUs())) return;
  const f = frameMap(t);
  const dot = (/** @type {number[]} */ p, /** @type {number} */ size, /** @type {string} */ color) => { g2.beginPath(); g2.arc(p[0], p[1], size, 0, Math.PI * 2); g2.fillStyle = color; g2.fill(); g2.lineWidth = 1; g2.strokeStyle = '#000'; g2.stroke(); };
  if (mode === 'pen' && state) {
    const shown = gesture ? gesture.g.state : state, space = penSpace(f, t.clip);
    g2.beginPath();
    for (let i = 0; i < segmentCount(shown); i++) {
      const c = segmentControls(shown, i).map(p => space.css(p[0], p[1]));
      if (i === 0) g2.moveTo(c[0][0], c[0][1]);
      g2.bezierCurveTo(c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1]);
    }
    g2.lineWidth = 2; g2.strokeStyle = '#4af'; g2.stroke();
    const sel = shown.selected === null ? null : shown.points[shown.selected];
    if (sel) for (const [hx, hy] of [[sel.inX, sel.inY], [sel.outX, sel.outY]]) {
      if (!hx && !hy) continue;
      const a = space.css(sel.x, sel.y), b = space.css(sel.x + hx, sel.y + hy);
      g2.beginPath(); g2.moveTo(a[0], a[1]); g2.lineTo(b[0], b[1]); g2.stroke();
      dot(b, 5, '#fc0');
    }
    shown.points.forEach((p, i) => dot(space.css(p.x, p.y), i === shown.selected ? 8 : 6, i === shown.selected ? '#fc0' : '#fff'));
    return;
  }
  const rect = (/** @type {{u: number, v: number, w: number, h: number}} */ b, /** @type {string} */ color) => {
    const c = [f.toCss(b.u, b.v), f.toCss(b.u + b.w, b.v), f.toCss(b.u + b.w, b.v + b.h), f.toCss(b.u, b.v + b.h)];
    g2.beginPath(); c.forEach((p, i) => (i ? g2.lineTo(p[0], p[1]) : g2.moveTo(p[0], p[1]))); g2.closePath();
    g2.lineWidth = 2; g2.strokeStyle = color; g2.stroke();
  };
  if (dragBox) { g2.lineWidth = 2; g2.strokeStyle = '#fc0'; g2.strokeRect(dragBox.x0, dragBox.y0, dragBox.x1 - dragBox.x0, dragBox.y1 - dragBox.y0); return; }
  if (!job || job.clipId !== t.clip.id) return;
  const s = edit().session, frame = s.clampFrame(edit().bridge.getFrame());
  const out = job.out;
  if (out) {
    const found = out.results[frame - frameAtOrAfter(t.clip.timelineStartUs, s.frameRate)];
    if (found?.found) rect({ u: found.box.x / out.frame.width, v: found.box.y / out.frame.height, w: found.box.width / out.frame.width, h: found.box.height / out.frame.height }, '#4f4');
  } else { const a = job.anchors.find(x => x.frame === frame); if (a) rect(a.box, '#fc0'); }
}

function tick() {
  requestAnimationFrame(tick);
  const e = edit(), t = target();
  const id = t ? t.clip.id : '';
  if (id !== clipId) { clipId = id; setMode(''); say(''); }
  show(panel, !!t);
  if (!t) { show(stage, false); return; }
  const m = t.clip.look?.mask, pen = m?.shape === 'pen', video = t.clip.kind === 'video', here = inside(t.clip, headUs());
  penBtn.setAttribute('aria-pressed', String(mode === 'pen'));
  setText(penBtn, mode === 'pen' ? 'ペンツールを終える' : 'ペンツール');
  boxBtn.setAttribute('aria-pressed', String(mode === 'box'));
  off(penBtn, !here); off(boxBtn, !here || !!abort);
  if (mode === 'pen') {
    const points = JSON.stringify(pen ? m.points : null);
    if (!state || points !== synced) { state = createState(pen ? { points: m.points, closed: true } : undefined); synced = points; gesture = null; }
  }
  show(penHint, mode === 'pen'); show(penTools, mode === 'pen' || !!m);
  show(penDelete, mode === 'pen'); off(penDelete, !state || state.selected === null || (state.closed && state.points.length <= 3));
  off(penClear, !m && !state?.points.length); off(penInvert, !m);
  show(feather.el, pen);
  if (pen) feather.set(Math.round((m.feather || 0) * 100));
  show(penCover, pen && t.kind === 'scene');
  show(trackBox, video);
  show(coverOff, t.kind === 'scene' && !!t.clip.cover);
  const mine = job && job.clipId === t.clip.id ? job : null;
  show(runBtn, !abort); off(runBtn, !mine); show(stopBtn, !!abort); show(resetBtn, !!mine && !abort); show(bar, !!abort);
  show(uses, !!mine?.out && !abort);
  show(useMosaic, t.kind === 'scene'); show(useBlur, t.kind === 'scene'); show(useMask, !!m);
  show(lostList, !!mine?.out?.lost.length && !abort);
  if (mine?.out) {
    const list = followTargets(t.clip), key = JSON.stringify(list.map(x => [x.clip.id, x.name]));
    if (key !== pickKey) { pickKey = key; followPick.replaceChildren(...list.map(x => el('option', { value: x.clip.id }, x.name))); }
    show(followPick, list.length > 0); off(followBtn, !list.length);
  }
  drawLost();
  const playing = page().isPlaying();
  show(stage, video || !!mode ? !playing && !!e && (!!mode || !!mine) : false);
  stage.classList.toggle('mk-look', !mode);
  if (!stage.hidden) paint(t);
}
tick();
