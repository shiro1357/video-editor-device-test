// 「無音カット」（VS-82）: 右の欄の「オーディオ」で、基準の大きさ・最小の長さ・前後の余白を入れて探し、
// 見つけた区間を帯に赤く示してから「削る」で removeSilence を 1 回呼ぶ（「元に戻す」1 回）。表示は textContent だけ。
// 数値の初めの値と範囲は「実験的な初期値」で、ユーザーの承認済みの値ではない。
import { frameToX, usToFramePos } from '../editor/strip-math.js';
import { mediaSourceOpener } from '../export/output.js';
import { scanSilence } from '../export/silence-scan.js';
import { anyProjectToPlaylist, loadMediabunny, sourceKeysOf } from '../playback/index.js';
import { SILENCE_RANGE_LIMIT } from '../project/edit-v5.js';
import { createSlider } from './slider.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage.get();
const page = () => /** @type {any} */ (window).__editorPage;
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};

const settings = { thresholdDb: -40, minSec: 0.5, padSec: 0.1 };
const box = make('div', { class: 'text-panel', id: 'silenceBox', role: 'group', 'aria-label': '無音カット' });
box.append(make('strong', {}, '無音カット（全部の場面）'));
box.append(make('p', { class: 'text-help' }, '動画の音と声・効果音が、基準より小さい所を探します。BGM と音量の設定は見ません。写真など音の無い場面は削りません。'));
/** @param {'thresholdDb'|'minSec'|'padSec'} key @param {string} id @param {string} label @param {number} min @param {number} max @param {number} step @param {string} unit */
function slider(key, id, label, min, max, step, unit) {
  const s = createSlider(document, { id, label, min, max, step, unit, def: settings[key], onCommit: v => { settings[key] = v; clear(); } });
  s.set(settings[key]);
  box.append(s.el);
}
slider('thresholdDb', 'scThreshold', '基準の大きさ', -70, -10, 1, 'dB');
slider('minSec', 'scMin', '最小の長さ', 0.2, 5, 0.1, '秒');
slider('padSec', 'scPad', '前後の余白', 0, 1, 0.05, '秒');
const findBtn = make('button', { type: 'button', class: 'btn', id: 'scFind' }, '無音を探す');
const cutBtn = make('button', { type: 'button', class: 'btn main', id: 'scCut' }, '削る');
const stopBtn = make('button', { type: 'button', class: 'btn', id: 'scStop' }, 'やめる');
const row = make('div', { class: 'bx-buttons' });
row.append(findBtn, cutBtn, stopBtn);
const status = make('p', { class: 'text-help', id: 'scStatus', role: 'status' });
box.append(row, status);
document.querySelector('.ui2-props-in')?.append(box);

/** 見つけた区間（編集が変わったら捨てる） @type {{project: any, ranges: {startUs: number, endUs: number}[]}|null} */
let found = null;
/** @type {AbortController|null} */ let running = null;
const say = (/** @type {string} */ text) => { if (status.textContent !== text) status.textContent = text; };
function clear() { found = null; if (running) running.abort(); say(''); }

/** 調べる編集データ（BGM の段を空にした写し）。 @param {any} project */
function withoutBgm(project) {
  const copy = structuredClone(project);
  for (const q of copy.sequences) for (const t of q.audioTracks) if (t.followMode === 'fixed') t.clips = [];
  return copy;
}

async function find() {
  const e = edit();
  if (!e || running || !e.session.clips.length) return;
  clear();
  const ctl = running = new AbortController(), project = e.session.project;
  /** @type {{close: () => void}[]} */ const opened = [];
  try {
    say('音を調べています…');
    const playlist = anyProjectToPlaylist(withoutBgm(project), { sourceKeyOf: a => a.id });
    const open = mediaSourceOpener(await loadMediabunny(), e.materials.fileOfAsset);
    const sources = new Map();
    for (const { key, audio, image } of sourceKeysOf(playlist)) {
      if (image || ctl.signal.aborted) continue;
      const s = await open(key, audio ? 'audio' : 'video');
      opened.push(s);
      sources.set(key, s);
    }
    const ranges = await scanSilence({ playlist, sources, thresholdDb: settings.thresholdDb, minSilenceMs: settings.minSec * 1000, padMs: settings.padSec * 1000,
      signal: ctl.signal, onProgress: r => say('音を調べています… ' + Math.floor(r * 100) + ' %'), pause: () => new Promise(r => setTimeout(r, 0)) });
    if (ctl !== running) return;
    if (!ranges || edit() !== e || e.session.project !== project) { say(ctl.signal.aborted ? '' : '調べる間に編集が変わったので、もう一度押してください。'); return; }
    if (!ranges.length) { say('無音の所は見つかりませんでした。'); return; }
    const used = ranges.slice(0, SILENCE_RANGE_LIMIT), total = used.reduce((n, r) => n + r.endUs - r.startUs, 0);
    found = { project, ranges: used };
    say(used.length + ' か所・合計 約 ' + (total / 1e6).toFixed(1) + ' 秒を、帯に赤く示しました。「削る」で削ります。' + (ranges.length > used.length ? '多いので、前の ' + used.length + ' か所だけです。' : ''));
  } catch (err) {
    say('音を調べられませんでした。');
    console.warn(err);
  } finally {
    for (const s of opened) try { s.close(); } catch (_) { /* 片付け */ }
    if (running === ctl) running = null;
  }
}

async function cut() {
  const e = edit();
  if (!e || !found || found.project !== e.session.project) return;
  const ranges = found.ranges;
  found = null;
  const r = await /** @type {any} */ (window).__editorV5.apply('removeSilence', { ranges });
  say(r.ok ? '削りました。戻すときは「元に戻す」を押します。' : '削れませんでした。');
}
findBtn.addEventListener('click', () => { void find(); });
cutBtn.addEventListener('click', () => { void cut(); });
stopBtn.addEventListener('click', clear);

// ---- 帯に示す ----
const layer = make('div', { class: 'sc-layer', 'aria-hidden': 'true' });
function draw() {
  requestAnimationFrame(draw);
  const e = edit(), main = document.querySelector('.tl-row-main'), strip = $('strip');
  if (main && layer.parentElement !== main) main.append(layer);
  if (found && (!e || found.project !== e.session.project)) { found = null; say(''); }
  const ranges = found && e ? found.ranges : [];
  const left = parseFloat(strip.style.marginLeft) || 0, width = parseFloat(strip.style.width) || 0;
  while (layer.children.length > ranges.length) layer.lastChild.remove();
  while (layer.children.length < ranges.length) layer.append(make('i', { class: 'sc-range' }));
  if (e && width > 0) {
    const s = e.session, view = { ...e.bridge.view(), width };
    ranges.forEach((r, i) => {
      const el = /** @type {HTMLElement} */ (layer.children[i]);
      const a = Math.max(0, frameToX(usToFramePos(r.startUs, s.frameRate), view)), b = Math.min(width, frameToX(usToFramePos(r.endUs, s.frameRate), view));
      el.hidden = !(b > a);
      el.style.transform = 'translateX(' + (left + a) + 'px)';
      el.style.width = Math.max(0, b - a) + 'px';
    });
  }
  const off = !e || !e.session.clips.length || !page().idle();
  findBtn.disabled = off || !!running;
  cutBtn.disabled = off || !found;
  stopBtn.disabled = !found && !running;
}
draw();
