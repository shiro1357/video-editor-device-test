// 「人の背景を消す」（効果の欄）。選んでいる場面・重ねた写真や動画の素材を、背景を消した新しい素材に作り直して、入れ替える（「元に戻す」1 回）。
// 端末の中だけで作る。元の素材は残る。
import { messageFor } from '../editor/messages.js';
import { blockedReason } from './dry-run.js';
import { cutPhoto, cutVideo } from '../video/cutout.js';
import { coverAtRisk } from '../project/index.js';

const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get();
const box = /** @type {HTMLElement} */ (document.getElementById('mfxEffect'));
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs, text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const runBtn = make('button', { type: 'button', class: 'btn', id: 'cutRun' }, '人の背景を消す');
const stopBtn = make('button', { type: 'button', class: 'btn', id: 'cutStop' }, '中止');
const color = make('select', { id: 'cutColor', 'aria-label': '消したあとの背景の色' });
for (const [value, text] of [['green', '緑（クロマキーで抜ける）'], ['black', '黒'], ['white', '白']]) color.append(make('option', { value }, text));
const colorRow = make('label', { class: 'row' }, '背景の色 ');
colorRow.append(color);
const status = make('p', { class: 'mfx-note', id: 'cutStatus', role: 'status', 'aria-live': 'polite' });
const panel = make('div', { id: 'cutPanel' });
const row = make('div', { class: 'row' });
row.append(runBtn); // 「中止」は、作っている間だけ出す
panel.append(row, colorRow, status);
box?.querySelector('h3 ~ h3')?.before(panel);

/** @type {AbortController|null} */ let running = null;
const say = (/** @type {string} */ t) => { status.textContent = t; };
function target() {
  const s = edit()?.session;
  if (!s) return null;
  const id = s.selectedId || s.selectedPhotoId || w.__ui2Tracks?.videoSel();
  const seq = s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.activeSequenceId);
  const clip = id && seq.videoTracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id);
  if (!clip) return null;
  const asset = s.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
  return asset && (asset.kind === 'video' || asset.kind === 'image') ? { clip, asset } : null;
}

async function run() {
  const e = edit(), t = target();
  if (running || !e || !t) return;
  const { clip, asset } = t;
  if (coverAtRisk(clip)) { say('モザイクやマスクの動きが付いている物には使えません。先に外してください。'); return; }
  if (clip.speedCurve || clip.reversed || (clip.speed && clip.speed !== 1)) { say('速さや逆再生を変えた場面には使えません。先に戻してください。'); return; }
  e.bridge.halt();
  const controller = running = new AbortController();
  const photo = asset.kind === 'image';
  say(photo ? '背景を消しています…' : '背景を消しています… 0%');
  try {
    const source = await e.materials.fileOfAsset(clip.assetId);
    const file = new File([source], 'media' + (photo ? '.png' : '.mp4'), { type: source.type });
    const made = photo ? await cutPhoto(file) : await cutVideo(file, { color: color.value, signal: controller.signal, onProgress: r => say('背景を消しています… ' + Math.round(r * 100) + '%') });
    if (controller.signal.aborted || edit() !== e) throw Object.assign(new Error(), { code: 'ABORTED' });
    let input;
    if (photo) { const image = await w.__editorV5.addStill(made); input = image && { image }; }
    else { const got = await w.__editorV5.addOverlaySource(made); input = got && { video: got.input, sourceInUs: clip.sourceInUs }; }
    if (!input) { say(document.getElementById('importText')?.textContent || '作った素材を取り込めませんでした。'); return; }
    if (JSON.stringify(target()?.clip) !== JSON.stringify(clip)) { say('選んでいる物が変わったので、入れ替えていません。'); return; }
    const command = { clipId: clip.id, ...input }, why = await blockedReason('replaceMedia', command);
    if (why) { say(why); return; }
    const r = await w.__editorV5.apply('replaceMedia', command);
    if (!r.ok) { say(messageFor(r.code)); return; }
    w.__ui2Tracks?.select(clip.id);
    say(photo ? '背景を消しました。' : '背景を消しました。緑にした所は、「クロマキー」で透かせます。');
  } catch (err) {
    const code = /** @type {any} */ (err).code;
    say(code === 'ABORTED' ? '中止しました。' : messageFor(code || 'CUTOUT_FAILED'));
  } finally { running = null; }
}
runBtn.addEventListener('click', () => { void run(); });
stopBtn.addEventListener('click', () => running?.abort());

let shownFor = '';
function draw() {
  requestAnimationFrame(draw);
  if (!box || box.hidden || box.offsetParent === null) return;
  const t = target();
  panel.hidden = !t && !running;
  if (t && t.clip.id !== shownFor && !running) { shownFor = t.clip.id; say(''); }
  runBtn.disabled = !!running || !t;
  const stoppable = !!running && t?.asset.kind !== 'image';
  if (stoppable !== stopBtn.isConnected) { if (stoppable) row.append(stopBtn); else stopBtn.remove(); }
  colorRow.hidden = t?.asset.kind === 'image';
}
draw();
