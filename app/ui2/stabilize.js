// 「手ぶれ補正」のボタン（効果の欄の「よく使う」の下）。選んでいる場面の動画を読んで、ゆれを打ち消す「位置」と「拡大」の点を置く。
// 置くのは今までの動きの点なので、再生・書き出し・保存はそのまま使える。1 回で元に戻せる。AI は使わず、端末の中だけで計算する。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { messageFor } from '../editor/messages.js';
import { SEEK_INSET_US, shownSourceUsAt } from '../playback/shown-source.js';
import { corrections, estimateShift } from '../stabilize/motion.js';
import { LIMIT, SMOOTH_SEC, stabilizeKeyframes } from '../stabilize/keyframes.js';
import { mapper, pictureSize } from './mask-math.js';
import { openFrames } from './track-run.js';

/** 測る絵の長い辺と、置く点の上限（1,000 まで書ける）。 */
const SIDE = 160, MAX_POINTS = 900;
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get();
const box = /** @type {HTMLElement} */ (document.getElementById('mfxEffect'));
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs, text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const runBtn = make('button', { type: 'button', class: 'btn', id: 'stabRun' }, '手ぶれを補正する');
const offBtn = make('button', { type: 'button', class: 'btn', id: 'stabOff' }, '手ぶれ補正を外す');
const status = make('p', { class: 'mfx-note', id: 'stabStatus', 'aria-live': 'polite' });
const panel = make('div', { id: 'stabPanel' });
const row = make('div', { class: 'row' });
row.append(runBtn, offBtn);
panel.append(row, status);
box?.querySelector('h3 ~ h3')?.before(panel);

let running = false;
const say = (/** @type {string} */ t) => { status.textContent = t; };
const scene = () => edit()?.session.selected() || null;

async function run() {
  const e = edit(), clip = scene();
  if (running || !e || !clip) return;
  const s = e.session, rate = s.frameRate;
  const asset = s.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
  if (asset?.kind !== 'video') { say('手ぶれ補正は、動画の場面で使えます。'); return; }
  if (clip.keyframes?.position || clip.keyframes?.scale) { say('この場面には、もう「位置」か「拡大」の動きの点があります。外してから補正してください。'); return; }
  const first = frameAtOrAfter(clip.timelineStartUs, rate), count = frameAtOrAfter(clip.timelineEndUs, rate) - first;
  if (count < 3) { say('場面が短すぎます。'); return; }
  const step = Math.ceil(count / MAX_POINTS);
  const timesUs = Array.from({ length: Math.ceil(count / step) }, (_, i) => frameToUs(first + i * step, rate));
  const sourceUs = timesUs.map(us => Math.min(clip.sourceOutUs - 1, shownSourceUsAt(clip, us, rate) + SEEK_INSET_US));
  const picture = pictureSize(asset), k = SIDE / Math.max(picture.width, picture.height), key = JSON.stringify(clip);
  e.bridge.halt();
  running = true; runBtn.disabled = true; say('ゆれを調べています…');
  /** @type {any} */ let frames = null;
  try {
    frames = await openFrames(e.materials.fileOfAsset(clip.assetId), sourceUs, { width: picture.width * k, height: picture.height * k });
    const shifts = [{ dx: 0, dy: 0 }];
    let prev = await frames.get(0);
    for (let i = 1; i < timesUs.length; i++) {
      const next = await frames.get(i);
      shifts.push(estimateShift(prev, next));
      prev = next;
      if (i % 8 === 0) { say('ゆれを調べています… ' + Math.round(100 * i / timesUs.length) + '%'); await new Promise(r => setTimeout(r)); }
    }
    const now = scene();
    if (!now || JSON.stringify(now) !== key) { say('場面が変わったので、もう一度押してください。'); return; }
    const sigma = SMOOTH_SEC * rate.num / rate.den / step;
    const list = corrections(shifts, { width: frames.width, height: frames.height, sigma, limit: LIMIT });
    const seq = s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.rootSequenceId) || s.project.sequences[0];
    const size = mapper({ ...clip, keyframes: undefined, animation: undefined }, picture, seq, seq.fit === 'cover' ? 'cover' : 'contain', clip.timelineStartUs);
    const keyframes = stabilizeKeyframes(list, { timesUs: timesUs.map(us => Math.max(0, us - clip.timelineStartUs)), base: clip.transform || {}, size, flipX: !!clip.look?.flipHorizontal, flipY: !!clip.look?.flipVertical });
    const r = await w.__editorV5.apply('setKeyframes', { clipId: clip.id, keyframes });
    say(r.ok ? '補正しました。絵を少し広げて、ゆれを打ち消しています。' : messageFor(r.code));
  } catch (_) {
    say('この動画は、ゆれを調べられませんでした。');
  } finally {
    frames?.dispose();
    running = false; runBtn.disabled = false;
  }
}
runBtn.addEventListener('click', () => { void run(); });
offBtn.addEventListener('click', () => {
  const c = scene();
  if (c) void w.__editorV5.apply('setKeyframes', { clipId: c.id, keyframes: { position: null, scale: null } }).then((/** @type {any} */ r) => { say(r.ok ? '「位置」と「拡大」の点を消しました。' : messageFor(r.code)); });
});

let shownFor = '';
function draw() {
  requestAnimationFrame(draw);
  if (!box || box.hidden || box.offsetParent === null) return;
  const c = scene();
  panel.hidden = !c;
  if (!c) return;
  if (c.id !== shownFor && !running) { shownFor = c.id; say(''); }
  offBtn.disabled = running || !(c.keyframes?.position && c.keyframes?.scale);
  runBtn.disabled = running;
}
draw();
