// 録音（左の欄の「オーディオ」）: 今の位置から声を録って、声・効果音の段に置く。
// 録音中は、画面の下に「止めて足す」「やめる」の帯を出す（左の欄を閉じても止められる）。
// 編集の処理は持たない: 再生は今の再生ボタンを押し、足すのは window.__editorV5.addRecording（声・効果音を足すのと同じ道）。表示は textContent だけ。
import { openMicrophone, RECORD_MAX_MS } from '../editor/recorder.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const page = () => /** @type {any} */ (window).__editorPage;
const v5 = () => /** @type {any} */ (window).__editorV5;
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs, /** @type {string} */ text = '') => {
  const e = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.textContent = text;
  return e;
};
/** 再生が始まるのを待つ長さ・これより短い録音は足さない（実験的な初期値） */
const PLAY_WAIT_MS = 10000, MIN_MS = 300;

// ---- 左の欄 ----
const startBtn = make('button', { type: 'button', class: 'btn', id: 'recordBtn' }, '声を録音する');
const playBox = make('input', { type: 'checkbox', id: 'recordPlayBox' });
playBox.checked = true;
const playLabel = make('label', { class: 'toggle' });
playLabel.append(playBox, ' 映像を流しながら録る');
const note = make('p', { class: 'muted', id: 'recordNote', role: 'status', 'aria-live': 'polite' });
const row = make('div', { class: 'row' });
row.append(startBtn);
document.querySelector('#below section[data-view="audio"]')?.append(
  make('h3', {}, '録音'), make('p', { class: 'muted' }, '今の位置から録ります。映像の音が混ざらないように、イヤホンがおすすめです。'), row, playLabel, note);

// ---- 録音中の帯 ----
const bar = make('div', { class: 'record-bar', id: 'recordBar' });
const barText = make('strong', {});
const stopBtn = make('button', { type: 'button', class: 'btn main', id: 'recordStopBtn' }, '止めて足す');
const cancelBtn = make('button', { type: 'button', class: 'btn', id: 'recordCancelBtn' }, 'やめる');
bar.append(barText, stopBtn, cancelBtn);
bar.hidden = true;
document.body.append(bar);

/** 録音中の 1 回分 @type {{edit: any, mic: any, startFrame: number, startedAt: number, play: boolean, timer: any}|null} */
let take = null;
/** 録れたが、まだ足せていないもの @type {{edit: any, file: File, startFrame: number}|null} */
let kept = null;
/** マイクの準備中・足している間。「やめる」で番号を進めて、準備を捨てる */
let busy = false, turn = 0;

const clock = (/** @type {number} */ ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
function showBar(/** @type {string} */ text, /** @type {string|null} */ stopLabel, cancel = true) {
  bar.hidden = false;
  barText.textContent = text;
  stopBtn.hidden = !stopLabel;
  if (stopLabel) stopBtn.textContent = stopLabel;
  cancelBtn.hidden = !cancel;
  cancelBtn.textContent = 'やめる';
}
function done(/** @type {string} */ text) {
  busy = false; take = null; kept = null; bar.hidden = true; startBtn.disabled = false; playBox.disabled = false;
  note.textContent = text;
}
const stopPlaying = () => { if (page().isPlaying()) $('playBtn').click(); };

async function start() {
  if (busy || take) return;
  const e = page()?.get();
  if (!e || !e.session.clips.length) { note.textContent = '先に、動画を置いてください。'; return; }
  if (!page().idle()) { note.textContent = 'ほかの処理が終わってから、もう一度押してください。'; return; }
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { note.textContent = 'このブラウザーでは録音できません。'; return; }
  stopPlaying();
  busy = true; kept = null; startBtn.disabled = true; playBox.disabled = true; note.textContent = '';
  const mine = ++turn, play = playBox.checked;
  showBar('マイクを準備しています…', null);
  /** @type {any} */ let mic;
  try { mic = await openMicrophone(); }
  catch (err) {
    if (mine !== turn) return;
    done(/** @type {any} */ (err)?.name === 'NotAllowedError' ? 'マイクが許可されていません。ブラウザーの設定で、このサイトのマイクを許可してください。' : 'マイクを使えませんでした。');
    return;
  }
  const gone = () => mine !== turn || page().get() !== e;
  if (gone()) { mic.cancel(); if (mine === turn) done(''); return; }
  if (play) $('playBtn').click();
  const startFrame = page().headFrame(); // 最後のコマから再生すると頭に戻るので、押したあとに読む
  if (play) {
    const until = performance.now() + PLAY_WAIT_MS;
    while (!gone() && !page().isPlaying() && performance.now() < until) await new Promise(r => setTimeout(r, 30));
    if (gone() || !page().isPlaying()) { mic.cancel(); if (mine === turn) { stopPlaying(); done('映像を流せなかったので、録音していません。'); } return; }
  }
  try { mic.start(); } catch (_) { mic.cancel(); stopPlaying(); done('録音を始められませんでした。'); return; }
  busy = false;
  take = { edit: e, mic, startFrame, startedAt: performance.now(), play, timer: setInterval(tick, 100) };
  showBar('● 録音中 0:00', '止めて足す');
}

function tick() {
  if (!take) return;
  const ms = performance.now() - take.startedAt;
  if (page().get() !== take.edit) { cancel('編集が替わったので、録音をやめました。'); return; }
  if (ms >= RECORD_MAX_MS || (take.play && !page().isPlaying())) { void finish(); return; } // 映像が止まったら、録音も終わり
  barText.textContent = '● 録音中 ' + clock(ms);
}

async function finish() {
  const t = take;
  if (!t) return;
  take = null; busy = true; clearInterval(t.timer);
  const ms = performance.now() - t.startedAt;
  stopPlaying();
  showBar('録音をまとめています…', null, false);
  /** @type {ArrayBuffer} */ let wav;
  try { if (ms < MIN_MS) { t.mic.cancel(); done('短すぎるので、足していません。'); return; } wav = await t.mic.stop(); }
  catch (_) { done('録音を読めませんでした。もう一度録ってください。'); return; }
  kept = { edit: t.edit, file: new File([wav], 'recording.wav', { type: 'audio/wav' }), startFrame: t.startFrame };
  await add();
}

/** 録れたものを置く。置けなければ、捨てずに残して、もう一度押せるようにする。 */
async function add() {
  const k = kept;
  if (!k) return;
  if (page().get() !== k.edit) { done('編集が替わったので、録音は足していません。'); return; }
  busy = true;
  showBar('録音を足しています…', null, false);
  let ok = false;
  try { ok = await v5().addRecording(k.file, k.startFrame); } catch (_) { /* 下で知らせる */ }
  if (ok) { done('録音を足しました。'); return; }
  busy = false;
  showBar('録音を足せませんでした。', 'もう一度足す');
  cancelBtn.textContent = '捨てる';
}

function cancel(/** @type {string} */ why) {
  turn++;
  if (take) { clearInterval(take.timer); take.mic.cancel(); stopPlaying(); }
  else if (busy) stopPlaying();
  done(why);
}

startBtn.addEventListener('click', () => void start());
stopBtn.addEventListener('click', () => void (take ? finish() : add()));
cancelBtn.addEventListener('click', () => cancel('録音をやめました。何も足していません。'));
// 画面を離れると iPad はマイクを止めるので、そこまでを足す
document.addEventListener('visibilitychange', () => { if (document.hidden && take) void finish(); });
