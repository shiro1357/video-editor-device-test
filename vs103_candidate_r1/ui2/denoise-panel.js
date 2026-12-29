// 右の欄の「ノイズリダクション」（VS-99）: 選んでいる場面・BGM・声の、ずっと鳴っている雑音（エアコンや「サー」）を減らす強度。
// 編集は window.__editorV5 の setNoiseReduction を 1 回呼ぶだけ（「元に戻す」1 回）。対象はオーディオの欄（audio-panel.js）と同じで、速さを変えた場面にも使える。表示は textContent だけ。
import { messageFor } from '../editor/messages.js';
import { isSpeedChanged } from '../project/speed.js';
import { noiseReductionOf } from '../project/noise-reduction.js';
import { target } from './audio-panel.js';
import { createSlider } from './slider.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
/** これより短い音は、雑音を見分けられないので変えない（audio/denoise.js の決まりの目安）。 */
const SHORT_US = 800000;

const box = document.createElement('div'), note = document.createElement('p');
box.id = 'denoiseBox'; note.id = 'denoiseNote'; note.className = 'text-help';
note.setAttribute('role', 'status');
const slider = createSlider(document, { id: 'auDenoise', label: '強度', min: 0, max: 100, step: 1, onCommit: v => void send(Math.round(v)) });
box.append(slider.el, note);
$('auBody').append(box); // props-panel.js が「チャンネル」の次に入れる

/** 対象のクリップ。速さを変えた場面は、オーディオの欄では扱えないが、ここでは扱える。 */
function current() {
  const t = target(), e = w.__editorPage.get();
  if (!t || !e) return null;
  const scene = e.session.clips.find((/** @type {any} */ c) => c.id === t.clipId), project = e.session.project;
  const speed = !!scene && isSpeedChanged(scene) && scene.linkedGroupId !== undefined && project.assets.find((/** @type {any} */ a) => a.id === scene.assetId).audioStreams.length > 0;
  if (t.note && !speed) return null;
  const nr = noiseReductionOf(project, t.clipId), clip = scene || t.clip;
  return { id: t.clipId, locked: t.locked, strength: nr ? nr.strength : 0, usedUs: nr ? nr.toUs - nr.fromUs : clip ? clip.sourceOutUs - clip.sourceInUs : t.lengthUs, speed };
}
let why = '', shownFor = '', drawn = '';
/** @param {number} strength */
async function send(strength) {
  const t = current();
  if (!t || t.locked) { drawn = ''; return; }
  const r = await w.__editorV5.apply('setNoiseReduction', { clipId: t.id, strength });
  why = !r || r.ok || r.code === 'NO_CHANGE' ? '' : messageFor(r.code);
  drawn = '';
}
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) slider.commit(); }, true);

function draw() {
  requestAnimationFrame(draw);
  const t = current();
  if (box.hidden !== !t) box.hidden = !t;
  if (!t) { drawn = ''; if (shownFor) slider.drop(); shownFor = ''; return; }
  // 速さを変えた場面では、オーディオの欄の中身（auBody）が隠れるので、そのすぐ下へ出す
  const fold = box.closest('.ui2-fold'), body = $('auBody'), channel = document.querySelector('[data-fold="channel"]');
  if (fold && channel) { if (t.speed ? fold.previousElementSibling !== body : fold.previousElementSibling !== channel) (t.speed ? body : channel).after(fold); }
  if (shownFor !== t.id) { slider.drop(); why = ''; shownFor = t.id; drawn = ''; }
  const key = [t.id, t.strength, t.locked, t.usedUs, why].join('|');
  if (key === drawn) return;
  drawn = key;
  slider.set(t.strength, { disabled: t.locked });
  note.textContent = why || (t.usedUs < SHORT_US ? '短すぎて雑音を見分けられないので、この音は変わりません。' : 'エアコンや「サー」という、ずっと鳴っている音を減らします。');
}
requestAnimationFrame(draw);
