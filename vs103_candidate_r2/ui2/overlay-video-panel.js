// 重ねる動画を足す最小の入口（VS-76）。「メディア」の欄にボタンを 1 つ足すだけ。段の操作・移動・大きさの画面は作らない。
// 足すのは window.__editorV5.apply('addOverlayVideo') の 1 回だけなので、「元に戻す」1 回で戻る。表示は textContent だけ。
import { frameToUs } from '../edit-core/index.js';
import { OVERLAY_VIDEO_LIMIT } from '../playback/playlist.js';

/** 足すときの大きさと位置（画面の右下に小さく出す。実験的な初期値で、ユーザーの承認済みの値ではない）。 */
const START_SCALE = 0.4, START_OFFSET = 0.27;

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const page = () => /** @type {any} */ (window).__editorPage;

const box = document.createElement('div'), button = document.createElement('button'), input = document.createElement('input'), status = document.createElement('p');
button.type = 'button'; button.className = 'btn'; button.id = 'overlayVideoAddBtn'; button.textContent = '重ねる動画を足す'; button.disabled = true;
input.type = 'file'; input.id = 'overlayVideoInput'; input.accept = 'video/*'; input.hidden = true;
status.id = 'overlayVideoStatus'; status.className = 'muted'; status.setAttribute('role', 'status');
box.append(button, input, status);
/** @type {any} */ (document.querySelector('section[data-view="media"]')).append(box);

let working = false;
const say = (/** @type {string} */ text) => { status.textContent = text; };

/** [startUs, endUs) で、同じ時刻に重なる動画が上限に達しているか。 @param {any} project @param {number} startUs @param {number} endUs */
function full(project, startUs, endUs) {
  const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
  const main = seq.primaryVideoTrackId ?? seq.videoTracks[0].id;
  const videos = seq.videoTracks.filter((/** @type {any} */ t) => t.id !== main && t.enabled !== false).flatMap((/** @type {any} */ t) => t.clips.filter((/** @type {any} */ c) => c.kind === 'video'));
  const at = [startUs, ...videos.map((/** @type {any} */ c) => c.timelineStartUs).filter((/** @type {number} */ t) => t > startUs && t < endUs)];
  return at.some(t => videos.filter((/** @type {any} */ c) => c.timelineStartUs <= t && t < c.timelineEndUs).length >= OVERLAY_VIDEO_LIMIT);
}

/** @param {File} file */
async function add(file) {
  const e = page().get();
  if (!e || !e.session.clips.length) return say('先に、動画で編集を始めてください。');
  const startUs = frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate);
  say('動画を取り込んでいます…');
  const got = await v5().addOverlaySource(file);
  if (!got || page().get() !== e) return say('この動画は足せませんでした。');
  const project = e.session.project, endUs = Math.min(e.session.durationUs, startUs + got.durationUs);
  if (full(project, startUs, endUs)) return say('同じ時刻に重ねられる動画は ' + OVERLAY_VIDEO_LIMIT + ' 本までです。再生位置を変えてください。');
  const { width, height } = e.session.size;
  const r = await v5().apply('addOverlayVideo', { ...got.input, clipId: 'clip-' + crypto.randomUUID(), startUs,
    transform: { scaleX: START_SCALE, scaleY: START_SCALE, positionX: Math.round(width * START_OFFSET), positionY: Math.round(height * START_OFFSET) } });
  say(r.ok ? '再生位置に足しました。帯で選ぶと、右の「編集」で調整でき、「削除」で消せます。' : 'この位置には足せませんでした。');
}

button.addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  const file = input.files && input.files[0];
  input.value = ''; // 同じ動画を続けて選んでも、知らせが出るように
  if (!file || working) return;
  working = true;
  void add(file).catch(() => say('この動画は足せませんでした。')).finally(() => { working = false; });
});
const draw = () => { const e = page() && page().get(), off = working || !e || !e.session.clips.length; if (button.disabled !== off) button.disabled = off; requestAnimationFrame(draw); };
draw();
