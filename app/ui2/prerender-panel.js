// 区間のレンダリング（VS-100）の画面: 右の列の下のボタン・区間を指定する全画面（プレビュー・区間のタイムライン・時間の入力）・目盛りの下の緑の線。
// 重い所だけ、先に映像を作っておき、再生のときだけ使う。書き出しには使わない。編集データには入れない。表示は textContent だけ。
// 作る間は、書き出しと同じ口（window.__editorExport.run）で、編集と再生を止める。
import { buildPrerenderJob } from '../prerender/job.js';
import { clampRange, layersAt, moveEdge, signatureOf, stateOf } from '../prerender/signature.js';
import { createPrerenderStore } from '../prerender/store.js';
import { openPart, startPrerender } from '../prerender/host.js';
import { validatePlaylist } from '../playback/playlist.js';
import { estimateBytes } from '../export/job.js';
import { createIdbBackend } from '../edit-store/index.js';
import { CURRENT, EDIT_PREFIX, PREVIOUS } from '../edit-store/constants.js';
import { frameToX } from '../editor/strip-math.js';
import { seekUsForFrame } from '../editor/frames.js';
import { usToFrame } from '../edit-core/frame-grid.js';

const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get() || null;
const host = () => w.__editorExport;
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
/** @param {string} tag @param {Record<string, string>} [attrs] @param {...any} nodes */
function el(tag, attrs = {}, ...nodes) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...nodes);
  return e;
}
const text = (/** @type {any} */ e, /** @type {string} */ t) => { if (e.textContent !== t) e.textContent = t; };
const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden === on) e.hidden = !on; };

const store = createPrerenderStore({ navigator, newId: () => crypto.randomUUID() });
const slots = createIdbBackend();

// ---- ボタン ----
const NS = 'http://www.w3.org/2000/svg';
function icon() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const path = (/** @type {Record<string, string>} */ attrs) => { const p = document.createElementNS(NS, 'path'); for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v); svg.append(p); };
  [0.93, 1, 0.25, 0.32, 0.39, 0.45, 0.52, 0.59, 0.66, 0.73, 0.8, 0.86].forEach((o, i) => path({ d: 'M12 1.6v3.2', transform: 'rotate(' + i * 30 + ' 12 12)', 'stroke-opacity': String(o), stroke: 'currentColor', 'stroke-width': '2.6' }));
  path({ d: 'M9.5 7.8l7 4.2-7 4.2z' });
  /** @type {any} */ (svg.lastChild).classList.add('rn-tri');
  return svg;
}
const word = el('span', {}, 'レンダリング');
const openBtn = el('button', { type: 'button', class: 'ui2-rail-btn', id: 'rnBtn', 'data-state': 'none', 'aria-pressed': 'false' }, icon(), word);
document.querySelector('.ui2-side')?.append(openBtn);
const WORDS = { none: 'レンダリング', rec: '推奨', need: '必要', done: '完了' };

// ---- 区間を指定する全画面 ----
const closeBtn = el('button', { type: 'button', class: 'rn-close', id: 'rnBack' }, '← 編集に戻る');
const preview = /** @type {HTMLCanvasElement} */ (el('canvas', { class: 'rn-preview', id: 'rnPreview', 'aria-hidden': 'true' }));
const headTime = el('span', { class: 'rn-now', id: 'rnNow' });
const stepBack = el('button', { type: 'button', class: 'rn-btn', id: 'rnPrev' }, '◀ 1コマ'), stepNext = el('button', { type: 'button', class: 'rn-btn', id: 'rnNext' }, '1コマ ▶');
const zoomOut = el('button', { type: 'button', class: 'rn-btn', id: 'rnZoomOut', 'aria-label': 'タイムラインを縮める' }, '−'), zoomIn = el('button', { type: 'button', class: 'rn-btn', id: 'rnZoomIn', 'aria-label': 'タイムラインを広げる' }, '＋');
const ruler = el('div', { class: 'rn-ruler', id: 'rnRuler' }), scenes = el('div', { class: 'rn-lane' }), layers = el('div', { class: 'rn-lane rn-layers' });
const selected = el('i', { class: 'rn-selected' }), madeBar = el('i', { class: 'rn-made' }), playhead = el('i', { class: 'rn-head-line' });
const handles = [el('button', { type: 'button', class: 'rn-handle', id: 'rnHandleIn', 'aria-label': 'イン点をドラッグ' }, el('b', {}, 'イン')), el('button', { type: 'button', class: 'rn-handle', id: 'rnHandleOut', 'aria-label': 'アウト点をドラッグ' }, el('b', {}, 'アウト'))];
const track = el('div', { class: 'rn-track' }, selected, ruler, scenes, layers, madeBar, playhead, ...handles);
const scroll = el('div', { class: 'rn-scroll', id: 'rnScroll' }, track);
const input = (/** @type {string} */ id, /** @type {string} */ label) => /** @type {HTMLInputElement} */ (el('input', { type: 'text', class: 'rn-val', id, 'aria-label': label + '（分:秒:コマ か 秒）', autocomplete: 'off' }));
const vals = [input('rnIn', 'イン点'), input('rnOut', 'アウト点')];
const sets = [el('button', { type: 'button', class: 'rn-btn', id: 'rnSetIn' }, '現在位置'), el('button', { type: 'button', class: 'rn-btn', id: 'rnSetOut' }, '現在位置')];
const runBtn = /** @type {any} */ (el('button', { type: 'button', class: 'rn-run', id: 'rnRun' }));
const clearBtn = el('button', { type: 'button', class: 'rn-btn', id: 'rnClear', hidden: '' }, 'レンダリングを削除');
const progress = /** @type {HTMLProgressElement} */ (el('progress', { class: 'rn-progress', max: '100', hidden: '' }));
const status = el('p', { class: 'rn-status', id: 'rnStatus', role: 'status', 'aria-live': 'polite' });
const panel = el('div', { class: 'rn-screen', id: 'rnPanel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'レンダリング', hidden: '' },
  el('div', { class: 'rn-top' }, closeBtn, el('strong', {}, 'レンダリング'), el('p', {}, 'プレビューがカクつく区間だけ、先に映像を作っておきます。通常は使いません。')),
  el('div', { class: 'rn-view' }, preview),
  el('div', { class: 'rn-bar' }, stepBack, headTime, stepNext, el('span', { class: 'rn-space' }), el('span', {}, '拡大率'), zoomOut, zoomIn),
  scroll,
  el('div', { class: 'rn-bar' }, el('label', { class: 'rn-row' }, 'イン点', vals[0]), sets[0], el('label', { class: 'rn-row' }, 'アウト点', vals[1]), sets[1], el('span', { class: 'rn-space' }), clearBtn, runBtn),
  progress, status);
document.body.append(panel);
const say = (/** @type {string} */ t) => text(status, t);

/**
 * 今開いている編集の分。閉じた編集は持ち続けない。
 * @typedef {{e: any, id: string, range: {startFrame: number, endFrame: number}|null, made: {range: {startFrame: number, endFrame: number}, signature: string}|null,
 *   memo: {project: any, playlist: any, made: any, valid: boolean}, drawn?: any}} Current
 * @type {Current|null}
 */
let cur = null;
/** 作っている途中 @type {{cancelled: boolean, handle: {cancel: () => void}|null, percent: number}|null} */
let job = null;

/** 今の編集の再生リスト（編集が変わるまで覚えておく）。クリップが無ければ null。 @param {Current} c */
function playlistOf(c) {
  const project = c.e.session.project;
  if (c.memo.project !== project) {
    let playlist = null;
    try { const plan = host().getPlan(); if (plan && plan.project === project) playlist = validatePlaylist(plan.playlist); } catch (_) { /* 読めなければ、使わない */ }
    c.memo = { project, playlist, made: null, valid: false };
  }
  return c.memo.playlist;
}
/** 作った映像が、今の編集の絵と同じか。 @param {Current} c */
function valid(c) {
  const playlist = playlistOf(c), made = c.made;
  if (!playlist || !made) return false;
  if (c.memo.made !== made) { c.memo.made = made; c.memo.valid = signatureOf(playlist, made.range) === made.signature; }
  return c.memo.valid;
}
/** @param {Current} c */
const rangeOf = c => clampRange(c.range || (c.made ? c.made.range : { startFrame: 0, endFrame: c.e.session.frameCount }), c.e.session.frameCount);
/** m:ss:コマ @param {number} frame @param {{num: number, den: number}} rate */
function timecode(frame, rate) {
  const sec = Math.floor(frame * rate.den / rate.num), ff = Math.max(0, frame - Math.round(sec * rate.num / rate.den)), two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return Math.floor(sec / 60) + ':' + two(sec % 60) + ':' + two(ff);
}

// ---- 緑の線（タイムライン本体は変えず、目盛りの上に重ねて描く） ----
const lineLayer = el('div', { class: 'tl-flags rn-lines', 'aria-hidden': 'true' });
const line = el('i', { class: 'rn-line', id: 'rnLine', hidden: '' });
lineLayer.append(line);
const flags = document.querySelector('.tl-flags');
flags?.parentNode?.insertBefore(lineLayer, flags);
/** @param {{startFrame: number, endFrame: number}|null} range @param {number} part 作り終わった割合 */
function drawLine(range, part) {
  const strip = $('strip'), width = parseFloat(strip?.style.width) || strip?.clientWidth || 0, left = parseFloat(strip?.style.marginLeft) || 0;
  if (!range || !(part > 0) || !cur || !(width > 0)) { show(line, false); return; }
  const view = { ...cur.e.bridge.view(), width };
  const a = Math.max(0, frameToX(range.startFrame, view)), b = Math.min(width, frameToX(range.startFrame + (range.endFrame - range.startFrame) * part, view));
  show(line, b > a);
  if (b > a) { line.style.transform = 'translateX(' + (left + a) + 'px)'; line.style.width = (b - a) + 'px'; }
}

// ---- 区間のタイムライン ----
/** 両端のつまみが押せるように、左右にあける幅 */
const EDGE = 30;
let zoom = 1, built = '';
const frames = () => /** @type {Current} */ (cur).e.session.frameCount;
const width = () => Math.max(200, (/** @type {any} */ (scroll).clientWidth - EDGE * 2)) * zoom;
const xOf = (/** @type {number} */ frame) => EDGE + frame / frames() * width();
const put = (/** @type {any} */ e, /** @type {number} */ a, /** @type {number} */ b) => { e.style.left = a + 'px'; e.style.width = Math.max(0, b - a) + 'px'; };
/** 場面・重ねた物・重い所を並べ直す（編集か幅が変わったときだけ）。 @param {Current} c @param {any} playlist */
function build(c, playlist) {
  const w = width(), key = w + ':' + c.e.session.frameCount;
  if (built === key && track.dataset.project === '1' && c.drawn === playlist) return;
  built = key; track.dataset.project = '1'; c.drawn = playlist;
  track.style.width = (w + EDGE * 2) + 'px';
  const rate = c.e.session.frameRate, fx = (/** @type {number} */ us) => xOf(Math.min(frames(), usToFrame(us, rate)));
  const block = (/** @type {string} */ cls, /** @type {number} */ a, /** @type {number} */ b, label = '') => { const i = el('i', { class: cls }, label); put(i, fx(a), fx(b)); return i; };
  const items = [...(playlist.overlays || []), ...(playlist.textTracks || []).flatMap((/** @type {any} */ t) => t.clips), ...(playlist.belowTextTracks || []).flatMap((/** @type {any} */ t) => t.clips)];
  scenes.replaceChildren(...playlist.clips.map((/** @type {any} */ x, /** @type {number} */ i) => block('rn-scene', x.timelineStartUs, x.timelineEndUs, String(i + 1))));
  // 重なりの多い所（3 つ以上はオレンジ、4 つ以上は赤。ボタンの色と同じ決まり）
  const edges = [...new Set([...playlist.clips, ...(playlist.overlays || [])].flatMap((/** @type {any} */ x) => [x.timelineStartUs, x.timelineEndUs]))].sort((a, b) => a - b);
  const heavy = edges.slice(1).map((b, i) => { const n = layersAt(playlist, usToFrame(edges[i], rate) + 1); return n >= 3 ? block('rn-heavy' + (n >= 4 ? ' need' : ''), edges[i], b) : null; }).filter(Boolean);
  layers.replaceChildren(...items.map((/** @type {any} */ x) => block('rn-item', x.timelineStartUs, x.timelineEndUs)), ...heavy);
  // 目盛り: 文字が重ならない間隔
  const seconds = frames() * rate.den / rate.num, step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find(n => n / seconds * w >= 60) || 3600;
  ruler.replaceChildren(...Array.from({ length: Math.floor(seconds / step) + 1 }, (_, i) => { const t = el('span', {}, Math.floor(i * step / 60) + ':' + String(i * step % 60).padStart(2, '0')); t.style.left = xOf(i * step * rate.num / rate.den) + 'px'; return t; }));
}
/** 再生位置を動かして、その絵を出す。 @param {number} frame */
function seek(frame) {
  const c = cur;
  if (!c || job) return;
  const s = c.e.session, f = Math.max(0, Math.min(s.frameCount - 1, Math.round(frame)));
  c.e.bridge.follow(f);
  c.e.queue.seek(seekUsForFrame(s.clips, f, s.frameRate, s.durationUs));
  draw();
}
/** @param {'start'|'end'} edge @param {number} frame */
function setEdge(edge, frame) {
  const c = cur;
  if (!c || job) return;
  c.range = moveEdge(rangeOf(c), edge, Math.max(0, Math.round(frame)), c.e.session.frameCount, c.e.session.frameRate);
  say('');
  draw();
}
/** 指の位置のコマ。 @param {PointerEvent} ev */
const frameAt = ev => (ev.clientX - track.getBoundingClientRect().left - EDGE) / width() * frames();
/** 押してから離すまで、指の動きを追う。 @param {any} target @param {(ev: PointerEvent) => void} move */
function drag(target, move) {
  target.addEventListener('pointerdown', (/** @type {PointerEvent} */ ev) => {
    if (!cur || job) return;
    ev.preventDefault();
    try { target.setPointerCapture(ev.pointerId); } catch (_) { /* なくても動く */ }
    move(ev);
    const end = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', end); target.removeEventListener('pointercancel', end); };
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', end); target.addEventListener('pointercancel', end);
  });
}
drag(ruler, ev => seek(frameAt(ev)));
for (const lane of [scenes, layers]) lane.addEventListener('click', ev => seek(frameAt(/** @type {any} */ (ev))));
/** @type {const} */ (['start', 'end']).forEach((edge, i) => drag(handles[i], ev => {
  if (!cur) return;
  setEdge(edge, frameAt(ev));
  const r = rangeOf(cur);
  seek(edge === 'start' ? r.startFrame : r.endFrame - 1);
}));
/** 「分:秒:コマ」「分:秒」「秒」をコマの番号に。読めなければ null。 @param {string} v @param {{num: number, den: number}} rate */
function parseTime(v, rate) {
  const s = v.trim().replace(/[：]/g, ':');
  if (!/^\d+(\.\d+)?$|^\d+:\d+(\.\d+)?$|^\d+:\d+:\d+$/.test(s)) return null;
  const p = s.split(':').map(Number), sec = p.length === 1 ? p[0] : p[0] * 60 + p[1];
  return Math.round(sec * rate.num / rate.den) + (p.length === 3 ? p[2] : 0);
}
/** @type {const} */ (['start', 'end']).forEach((edge, i) => {
  vals[i].addEventListener('change', () => {
    const c = cur;
    if (!c || job) return;
    const f = parseTime(vals[i].value, c.e.session.frameRate);
    vals[i].dataset.shown = '';
    if (f === null) { say('時間は「分:秒:コマ」か秒の数で入れてください（例 0:05:00 や 5.5）。'); draw(); return; }
    setEdge(edge, f);
    const r = rangeOf(c);
    seek(edge === 'start' ? r.startFrame : r.endFrame - 1);
  });
  vals[i].addEventListener('keydown', ev => { if (ev.key === 'Enter') vals[i].blur(); });
});

// ---- 描き直し ----
/** プレビューは、編集画面の絵を写す（作っている間は、最後の絵のまま）。 */
function mirror() {
  if (panel.hidden) return;
  const screen = $('screen');
  if (!job && screen?.width) {
    if (preview.width !== screen.width || preview.height !== screen.height) { preview.width = screen.width; preview.height = screen.height; }
    try { preview.getContext('2d')?.drawImage(screen, 0, 0); } catch (_) { /* 次の回に写す */ }
  }
  requestAnimationFrame(mirror);
}
function draw() {
  const c = cur, e = c && c.e;
  if (!c || !e) { openBtn.disabled = true; if (!panel.hidden) open(false); drawLine(null, 0); return; }
  const playlist = job ? c.memo.playlist : playlistOf(c), done = !job && valid(c);
  openBtn.disabled = !playlist;
  const frame = e.bridge.getFrame(), state = playlist ? stateOf(layersAt(playlist, frame), done) : 'none';
  if (openBtn.dataset.state !== state) openBtn.dataset.state = state;
  text(word, WORDS[state]);
  drawLine(job ? rangeOf(c) : done ? c.made.range : null, job ? job.percent / 100 : 1);
  if (panel.hidden) return;
  if (!playlist) { open(false); return; }
  build(c, playlist);
  const range = rangeOf(c), rate = e.session.frameRate, idle = !!w.__editorPage.idle();
  text(headTime, timecode(frame, rate));
  [range.startFrame, range.endFrame].forEach((f, i) => {
    const t = timecode(f, rate), v = vals[i];
    // 打っている途中の字は、書き換えない
    if (v.dataset.shown !== t || document.activeElement !== v) { if (v.value !== t && document.activeElement !== v) { v.value = t; v.dataset.shown = t; } }
    v.disabled = !!job;
    handles[i].style.left = xOf(f) + 'px';
  });
  put(selected, xOf(range.startFrame), xOf(range.endFrame));
  playhead.style.left = xOf(frame) + 'px';
  const made = job ? rangeOf(c) : done ? c.made.range : null;
  show(madeBar, !!made);
  if (made) put(madeBar, xOf(made.startFrame), xOf(made.startFrame + (made.endFrame - made.startFrame) * (job ? job.percent / 100 : 1)));
  for (const b of [...sets, stepBack, stepNext, ...handles]) /** @type {any} */ (b).disabled = !!job || !idle;
  const same = done && range.startFrame === c.made.range.startFrame && range.endFrame === c.made.range.endFrame;
  text(runBtn, job ? 'レンダリング中… ' + job.percent + '%（中止）' : same ? 'レンダリング済み' : 'この区間をレンダリング');
  runBtn.disabled = job ? job.cancelled : same || !idle;
  show(progress, !!job);
  if (job) progress.value = job.percent;
  show(clearBtn, done);
}
/** 開く前の再生位置（閉じるときに戻す） */
let back = 0;
/** @param {boolean} on */
function open(on) {
  if (on === !panel.hidden) return;
  const c = cur;
  if (on && (!c || w.__editorPage.isPlaying() || !w.__editorPage.idle())) return;
  openBtn.setAttribute('aria-pressed', String(on));
  if (on) {
    back = c.e.bridge.getFrame();
    show(panel, true); built = ''; say(''); draw(); requestAnimationFrame(mirror);
    /** @type {any} */ (closeBtn).focus();
    return;
  }
  // 閉じたら、作るのもやめる（編集を止めたままにしない）
  cancel(); say(''); show(panel, false);
  if (c && edit() === c.e && w.__editorPage.idle()) { c.e.bridge.follow(back); c.e.queue.seek(seekUsForFrame(c.e.session.clips, back, c.e.session.frameRate, c.e.session.durationUs)); }
}
// この画面を開いている間は、下の編集画面のキー操作（削除・再生など）を働かせない
addEventListener('keydown', ev => {
  if (panel.hidden) return;
  if (ev.key === 'Escape') { ev.stopPropagation(); open(false); return; }
  const t = /** @type {any} */ (ev.target);
  if (t?.tagName === 'INPUT' || ev.key === 'Tab' || ((ev.key === 'Enter' || ev.key === ' ') && t?.tagName === 'BUTTON')) return;
  ev.stopPropagation(); ev.preventDefault();
}, true);

// ---- 作る・やめる・消す ----
function cancel() {
  if (!job || job.cancelled) return;
  job.cancelled = true;
  job.handle?.cancel();
  draw();
}
const FAILED = 'レンダリングできませんでした。編集はそのまま使えます。';
async function start() {
  const c = cur;
  if (!c || job || !w.__editorPage.idle()) return;
  const range = rangeOf(c), mine = job = { cancelled: false, handle: /** @type {any} */ (null), percent: 0 };
  c.range = range;
  say('準備しています…');
  let ran = false;
  try {
    await host().run(async (/** @type {any} */ ctx) => {
      ran = true;
      if (mine.cancelled || cur !== c) return;
      // ここで起きた例外は、呼び出し側（編集画面）が素材の欄の文にしてしまうので、この欄の文にする
      try {
      const plan = host().getPlan(), e = c.e;
      if (!plan) return;
      const request = buildPrerenderJob(plan.playlist, range);
      if (!request) { say('このフレームレートの編集では、レンダリングを使えません。'); return; }
      const bytes = estimateBytes(request);
      if (!await store.room(bytes, c.id)) { say('区間が長すぎます。短くしてからもう一度押してください。'); return; }
      const signature = signatureOf(request.playlist, range);
      if (signature === null || mine.cancelled) return;
      say('作っている間は、編集と再生が止まります。');
      mine.handle = startPrerender({ job: request, createOpener: mb => host().createOpener(mb, ctx.fileOf), store, texts: host().getTexts(), onUpdate: s => {
        if (s.phase === 'encode' && s.frameCount) { mine.percent = Math.min(99, Math.floor(s.frames / s.frameCount * 100)); draw(); }
      } });
      if (mine.cancelled) mine.handle.cancel();
      const r = await mine.handle.promise;
      if (!r.ok) console.log('prerender failed', r.code, r.cause, JSON.stringify(r.stats), String(r.error && r.error.stack || r.message || ''), JSON.stringify(r.check || r.problems || null));
      if (!r.ok) { say(r.code === 'CANCELLED' ? '中止しました。' : r.code === 'NO_SPACE' ? '端末の空きが足りないので、レンダリングできません。' : FAILED); return; }
      const blob = r.output.blob, part = await openPart(blob, range, signature);
      if (mine.cancelled || cur !== c || edit() !== e) { part.close(); await r.output.remove(); say('中止しました。'); return; }
      const kept = await store.keep({ projectId: c.id, range, signature, bytes: blob.size });
      c.made = { range, signature };
      e.engine.setPrerender(part);
      say(kept ? 'できました。再生すると、この区間は作った映像を使います。' : 'できました。ただし保存できなかったので、開き直すと消えます。');
      } catch (x) { console.log('prerender failed', String(/** @type {any} */ (x)?.stack || x)); say(FAILED); }
    });
    if (!ran) say('今はレンダリングを始められません。編集画面に戻って確かめてください。');
    else if (mine.cancelled) say('中止しました。');
  } catch (_) { say(FAILED); } finally {
    if (job === mine) job = null;
    draw();
  }
}
async function clear() {
  const c = cur;
  if (!c || job) return;
  c.made = null; c.e.engine.setPrerender(null);
  say('削除しました。');
  draw();
  await store.remove(c.id);
}

// ---- 開いた編集の分を読む・片付ける ----
/** 前に作った映像が、今も同じ絵なら使う。違えば消す。 @param {Current} c */
async function load(c) {
  const found = await store.find(c.id);
  if (!found || cur !== c) return;
  const { range, signature } = found.entry, playlist = playlistOf(c);
  if (!playlist) return;
  if (signatureOf(playlist, range) !== signature) { await store.remove(c.id); return; }
  let part;
  try { part = await openPart(found.blob, range, signature); } catch (_) { await store.remove(c.id); return; }
  if (cur !== c || edit() !== c.e || c.made) { part.close(); return; }
  c.made = { range, signature };
  c.e.engine.setPrerender(part);
  draw();
}
/** もう無い編集の映像と、途中で終わったものを消す。編集の一覧を読めなければ、何もしない。 */
async function sweep() {
  if (job) return;
  let ids;
  try {
    const r = await slots.scan({ keys: [CURRENT, PREVIOUS], names: [EDIT_PREFIX] });
    ids = new Set([...r.names.map(k => k.slice(EDIT_PREFIX.length)), ...[CURRENT, PREVIOUS].map(k => r.get[k]?.doc?.project?.projectId).filter(Boolean)]);
  } catch (_) { return; }
  if (cur) ids.add(cur.id);
  if (await store.tidy(id => ids.has(id)) && cur) { cur.made = null; cur.e.engine.setPrerender(null); draw(); }
}
let sweepTimer = 0;
const sweepSoon = () => { clearTimeout(sweepTimer); sweepTimer = window.setTimeout(() => { void sweep(); }, 1500); };

/** 編集が替わったか、作った映像が壊れたかを見て、描き直す。 */
function watch() {
  const e = edit();
  if ((cur && cur.e) !== e) {
    cancel();
    cur = e ? { e, id: e.session.project.projectId, range: null, made: null, memo: { project: null, playlist: null, made: null, valid: false } } : null;
    say(''); built = ''; zoom = 1;
    if (cur) void load(cur);
    sweepSoon();
  }
  if (cur && !job && cur.made && cur.e.engine.prerenderBroken()) { say('作った映像を読めなかったので、削除しました。'); const c = cur; c.made = null; c.e.engine.setPrerender(null); void store.remove(c.id); }
  draw();
}

openBtn.addEventListener('click', () => open(true));
closeBtn.addEventListener('click', () => open(false));
runBtn.addEventListener('click', () => { if (job) cancel(); else void start(); });
clearBtn.addEventListener('click', () => { void clear(); });
sets.forEach((b, i) => b.addEventListener('click', () => { if (cur) setEdge(i ? 'end' : 'start', cur.e.bridge.getFrame()); }));
stepBack.addEventListener('click', () => { if (cur) seek(cur.e.bridge.getFrame() - 1); });
stepNext.addEventListener('click', () => { if (cur) seek(cur.e.bridge.getFrame() + 1); });
[zoomOut, zoomIn].forEach((b, i) => b.addEventListener('click', () => {
  zoom = i ? Math.min(32, zoom * 2) : Math.max(1, zoom / 2);
  draw();
  if (cur) /** @type {any} */ (scroll).scrollLeft = xOf(cur.e.bridge.getFrame()) - /** @type {any} */ (scroll).clientWidth / 2;
}));
addEventListener('resize', draw);
addEventListener('pagehide', cancel);
const list = $('libraryList');
if (list) new MutationObserver(sweepSoon).observe(list, { childList: true });
setInterval(watch, 200);
watch();
sweepSoon();
