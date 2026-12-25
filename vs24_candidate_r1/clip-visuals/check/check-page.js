// クリップの絵と音の波形を測るページ（VS-12）の画面。編集画面を通さずに、部品だけを試す。合否は出さない。
// 表示は textContent だけ。外部へ接続しない。動画と編集データは読むだけで、書くのは部品の覚えておく所（clip-visuals-v1）だけ。
import { createMediaStore, createOpfsBackend, opfsSupport } from '../../media-store/index.js';
import { startJsonDownload } from '../../preview/save-json.js';
import { CLIP_VISUALS_VERSION, createBrowserClipVisuals, forgetVisuals } from '../index.js';
import { buildCheckReport } from './report.js';
import { CLIP_VISUALS_CHECK_VERSION } from './version.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const text = (/** @type {string} */ id, /** @type {string} */ v) => { if ($(id).textContent !== v) $(id).textContent = v; };
/** 帯の中の置き場所（CSS px）。実験的な初期値。 */
const THUMB = { top: 0, height: 56 }, WAVE = { top: 60, height: 44, color: '#7fd1ff' };
/** 拡大の上限（1 秒あたりの px）。編集画面の上限（30 コマ/秒で 1 コマ 80 px）と同じ。 */
const MAX_PX_PER_SEC = 2400;
const KEY = 'media';

const store = createMediaStore({ backend: createOpfsBackend(), storage: navigator.storage });
const canvas = /** @type {HTMLCanvasElement} */ ($('strip')), g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
/** @type {any[]} */ const runs = [];
/** 今の帯 @type {{visuals: any, run: any, t0: number, durationUs: number, left: number, pxPerSec: number, paused: boolean, touched: boolean, stoppedOnce: boolean}|null} */ let now = null;
/** @type {any[]} */ let entries = [];
let busy = false, dirty = true, shownKey = '';

const seconds = (/** @type {number|null} */ ms) => (typeof ms === 'number' ? (ms / 1000).toFixed(2) + ' 秒' : '—');
const width = () => canvas.clientWidth;
const fitScale = () => (now && now.durationUs ? width() / (now.durationUs / 1e6) : 1);

function buttons() {
  for (const id of ['zoomOutBtn', 'zoomInBtn', 'fitBtn', 'pauseBtn', 'closeBtn']) $(id).disabled = busy || !now || !now.durationUs;
  $('closeBtn').disabled = busy || !now;
  $('saveBtn').disabled = busy || runs.length === 0;
  for (const b of document.querySelectorAll('.measure')) /** @type {any} */ (b).disabled = busy;
  text('pauseBtn', now && now.paused ? '続ける' : '止める');
}
function table() {
  const line = (/** @type {string} */ tag, /** @type {any[]} */ cells) => { const tr = document.createElement('tr'); for (const c of cells) { const e = document.createElement(tag); e.textContent = String(c); tr.append(e); } return tr; };
  const wave = (/** @type {any} */ r) => (r.waveState === 'no-audio' ? '音なし' : r.waveState === 'failed' ? '失敗' : r.waveState && r.waveMs === null ? '途中で止めたので測れません' : seconds(r.waveMs));
  $('table').replaceChildren(line('th', ['', '動画の長さ', '最初の 1 枚まで', '画面 1 枚分', '波形の全部']),
    ...runs.map((r, i) => line('td', [(i + 1) + (r.emptyCache ? '（初めから）' : '（覚えた分を使う）'), seconds(r.durationUs === null ? null : r.durationUs / 1000), seconds(r.firstThumbMs), seconds(r.screenMs), wave(r)])));
}

/** 描いて、測る。 */
function draw() {
  requestAnimationFrame(draw);
  const w = width(), scale = window.devicePixelRatio || 1, h = canvas.clientHeight, key = w + '/' + scale;
  if (key !== shownKey) { shownKey = key; canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); dirty = true; }
  if (!dirty) return;
  dirty = false;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, w, h);
  if (!now) return;
  const n = now, state = n.visuals.mediaState(KEY), r = n.run;
  if (state.error && r.error === null) { r.error = state.error; table(); }
  if (n.durationUs) {
    const total = n.durationUs / 1e6 * n.pxPerSec;
    n.left = Math.max(0, Math.min(n.left, Math.max(0, total - w)));
    const clip = { mediaKey: KEY, sourceInUs: 0, sourceOutUs: n.durationUs, x: -n.left, width: total };
    n.visuals.setView({ clips: [clip], viewWidth: w, tileHeight: THUMB.height });
    const d = n.visuals.drawClip(g, clip, { viewWidth: w, thumbs: THUMB, wave: WAVE, scale }), spent = performance.now() - n.t0;
    if (!n.stoppedOnce && r.firstThumbMs === null && d.tiles > d.missing) { r.firstThumbMs = spent; table(); }
    if (!n.stoppedOnce && !n.touched && r.screenMs === null && d.tiles > 0 && d.missing === 0) { r.screenMs = spent; r.screenTiles = d.tiles; table(); }
    if (r.waveState === null && ['done', 'no-audio', 'failed'].includes(state.wave.state)) { r.waveState = state.wave.state; if (state.wave.state === 'done' && !n.stoppedOnce) r.waveMs = spent; table(); }
    text('stateText', (state.error ? '絵を作れませんでした（' + state.error + '）。' : n.paused ? '止めています。' : '画面の絵 ' + (d.tiles - d.missing) + ' / ' + d.tiles + ' 枚。')
      + '波形: ' + (state.wave.state === 'no-audio' ? '音の無い動画です。' : state.wave.state === 'failed' ? '作れませんでした。' : Math.floor(state.wave.ratio * 100) + ' %'));
  } else if (state.error) text('stateText', 'この動画は使えません（' + state.error + '）。');
}

async function close() {
  const n = now;
  if (!n) return;
  n.run.stats = n.visuals.stats();
  now = null; dirty = true;
  await n.visuals.dispose();
  n.run.after = n.visuals.stats();
}
/** @param {() => Promise<void>} fn */
async function only(fn) {
  if (busy) return;
  busy = true; buttons();
  try { await fn(); } catch (e) { text('stateText', 'できませんでした（' + (/** @type {any} */ (e).code || 'ERROR') + '）。'); } finally { busy = false; buttons(); }
}
/** @param {any} entry @param {boolean} emptyCache */
const start = (entry, emptyCache) => only(async () => {
  await close();
  text('stateText', '動画を開いています…');
  const fingerprint = { sha256: entry.sha256, size: entry.size };
  if (emptyCache && !(await forgetVisuals(fingerprint))) throw Object.assign(new Error('forget'), { code: 'FORGET_FAILED' }); // 消せないまま「初めから」と記録しない
  const { file } = await store.open(entry.id), scale = window.devicePixelRatio || 1;
  const run = { emptyCache, sizeBytes: entry.size, durationUs: null, width: null, height: null, firstThumbMs: null, screenMs: null, screenTiles: null, waveMs: null, waveState: null, error: null, scrolls: 0, zooms: 0, pauses: [], stats: null, after: null };
  const visuals = createBrowserClipVisuals({ createCanvas: () => document.createElement('canvas'), thumbHeight: Math.round(THUMB.height * scale), onChange: () => { dirty = true; follow(); } });
  runs.push(run);
  now = { visuals, run, t0: performance.now(), durationUs: 0, left: 0, pxPerSec: 1, paused: false, touched: false, stoppedOnce: false };
  visuals.addMedia({ key: KEY, file, fingerprint });
  // 長さは、部品が動画を開いたあとに分かる。幅の無い仮のクリップで、開いてもらう
  visuals.setView({ clips: [{ mediaKey: KEY, sourceInUs: 0, sourceOutUs: 1, x: 0, width: 0 }], viewWidth: width(), tileHeight: THUMB.height });
  table();
});
/** 動画の長さが分かったら、全体が入る拡大率にする。 */
function follow() {
  const state = now && now.visuals.mediaState(KEY);
  if (!now || now.durationUs || !state || !state.size) return;
  now.durationUs = state.durationUs; now.run.durationUs = state.durationUs; now.run.width = state.size.width; now.run.height = state.size.height;
  now.pxPerSec = fitScale();
  buttons();
}

// ---- 動かす・拡大する ----
/** @param {number} px @param {number} at 動かさない所（画面の x） */
function zoomTo(px, at) {
  if (!now || !now.durationUs) return;
  const t = (now.left + at) / now.pxPerSec;
  now.pxPerSec = Math.max(Math.min(fitScale(), MAX_PX_PER_SEC), Math.min(MAX_PX_PER_SEC, px));
  now.left = t * now.pxPerSec - at;
  now.touched = dirty = true;
}
/** 触っている指 @type {Map<number, number>} */ const fingers = new Map();
let zoomed = false;
canvas.addEventListener('pointerdown', e => { if (!now) return; e.preventDefault(); try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* 取れなくても動く */ } fingers.set(e.pointerId, e.clientX); if (fingers.size === 1) { now.run.scrolls++; zoomed = false; } });
canvas.addEventListener('pointermove', e => {
  const old = fingers.get(e.pointerId);
  if (old === undefined || !now) return;
  const other = [...fingers].find(([id]) => id !== e.pointerId);
  fingers.set(e.pointerId, e.clientX);
  if (other && fingers.size === 2) {
    const before = Math.abs(old - other[1]), after = Math.abs(e.clientX - other[1]);
    if (!zoomed) { zoomed = true; now.run.zooms++; }
    if (before > 10 && after > 10) zoomTo(now.pxPerSec * after / before, (e.clientX + other[1]) / 2 - canvas.getBoundingClientRect().left);
  } else if (!other) { now.left -= e.clientX - old; now.touched = dirty = true; }
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, e => { fingers.delete(/** @type {PointerEvent} */ (e).pointerId); });
const zoomBy = (/** @type {number} */ k) => { if (now) { now.run.zooms++; zoomTo(now.pxPerSec * k, width() / 2); } };
$('zoomInBtn').addEventListener('click', () => zoomBy(2));
$('zoomOutBtn').addEventListener('click', () => zoomBy(0.5));
$('fitBtn').addEventListener('click', () => { if (now) zoomBy(fitScale() / now.pxPerSec); });
$('pauseBtn').addEventListener('click', () => { void only(async () => {
  const n = now;
  if (!n) return;
  n.paused = !n.paused;
  if (n.paused) { n.stoppedOnce = true; const t = performance.now(); await n.visuals.pause('check'); n.run.pauses.push(performance.now() - t); } else n.visuals.resume('check');
  dirty = true;
}); });
$('closeBtn').addEventListener('click', () => { void only(async () => { await close(); text('stateText', '片付けました。'); }); });

const report = () => {
  if (now) now.run.stats = now.visuals.stats();
  return buildCheckReport({ pageVersion: CLIP_VISUALS_CHECK_VERSION, partsVersion: CLIP_VISUALS_VERSION, userAgent: navigator.userAgent, createdAt: new Date().toISOString(), screen: { width: width(), height: canvas.clientHeight, scale: window.devicePixelRatio || 1 }, runs });
};
$('saveBtn').addEventListener('click', () => {
  startJsonDownload({
    text: JSON.stringify(report(), null, 2), filename: 'vs12-clip-visuals.json',
    resources: /** @type {any} */ ({ createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) }),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
});
window.addEventListener('pagehide', e => { if (!e.persisted) void close(); });

async function list() {
  entries = await store.list();
  $('storeList').replaceChildren(...entries.map((e, i) => {
    const li = document.createElement('li'), name = document.createElement('span');
    li.className = 'store-item'; name.className = 'name';
    name.textContent = '動画 ' + (i + 1) + '（' + (e.size / 1048576).toFixed(1) + ' MB・取り込み ' + new Date(e.importedAt).toLocaleString('ja-JP') + '）';
    li.append(name, ...[[true, '初めから測る'], [false, '覚えた分を使う']].map(([empty, label]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn measure'; b.textContent = String(label);
      b.addEventListener('click', () => { void start(e, empty === true); });
      return b;
    }));
    return li;
  }));
  text('moduleStatus', '準備ができました（' + CLIP_VISUALS_CHECK_VERSION + '・' + CLIP_VISUALS_VERSION + '）。' + (entries.length ? '' : '保存庫に動画がありません。編集画面の「動画を取り込む」で入れてください。'));
}
table(); buttons(); draw();
if (!opfsSupport().getDirectory) text('moduleStatus', 'このブラウザーでは、動画の保存庫が使えません。');
else list().catch(() => text('moduleStatus', '保存庫の一覧を読めませんでした。'));
// 試験（headless Chromium）用の窓口
/** @type {any} */ (window).__clipVisualsCheck = { report, current: () => now, visuals: () => now && now.visuals };
