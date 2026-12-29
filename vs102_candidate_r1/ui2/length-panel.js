// 右の欄の「速度・デュレーション」（VS-95）: 選んだ物（場面・重ねた物・文字・音）の長さを、秒で入れる。終わりの端が動く（速さは変えない）。
// 動画は「速さを変えて長さを合わせる」も選べる（速度カーブがある物では出さない）。計算は length-math.js。
// 編集は window.__editorV5.apply の命令を 1 つ呼ぶだけ（「元に戻す」1 回）。表示は textContent と value だけ。
import { messageFor } from '../editor/messages.js';
import { blockedReason } from './dry-run.js';
import { planLength, planSpeed, seconds, secondsFloor } from './length-math.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
/** @param {string} tag @param {Record<string, string>} [attrs] @param {(Node|string)[]} children */
function el(tag, attrs = {}, ...children) {
  const e = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

const input = el('input', { type: 'number', id: 'lenSec', step: '0.01', min: '0.01', inputmode: 'decimal', 'aria-label': '長さ（秒）' });
const bySpeed = el('input', { type: 'checkbox', id: 'lenBySpeed' });
const speedRow = el('label', { class: 'toggle len-speed' }, bySpeed, ' 速さを変えて長さを合わせる');
const status = el('p', { class: 'text-help', id: 'lenStatus', role: 'status' });
const box = el('div', { class: 'vs95', id: 'lengthPanel' }, el('h3', {}, '速度・デュレーション'), el('label', { class: 'len-row' }, el('span', {}, '長さ（秒）'), input), speedRow, status);
box.hidden = true;
/** 置き場所: 速さのある物は「速度」の節の先頭（見本の「速度・デュレーション」）。速度の節が出ない文字・写真・音は、一覧の最後。 @param {boolean} speed */
function place(speed) {
  const section = document.querySelector('.ui2-sec[data-sec="speed"]'), end = document.querySelector('.ui2-props-in > .ui2-list-end');
  if (speed && section) { if (box.parentElement !== section) section.querySelector('.ui2-sec-name')?.after(box); } else if (end && box.nextElementSibling !== end) end.before(box);
}

const sequence = (/** @type {any} */ p) => p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
/** 選んでいる 1 つ。まとめて選んでいるときは無し。 @returns {{clip: any, main: boolean}|null} */
function target() {
  const s = edit()?.session;
  if (!s || (w.__multi?.ids() || []).length > 1) return null;
  const id = s.selectedId || s.selectedPhotoId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || w.__ui2Tracks?.videoSel();
  if (!id) return null;
  const main = s.clips.find((/** @type {any} */ c) => c.id === id);
  if (main) return { clip: main, main: true };
  const seq = sequence(s.project);
  for (const t of [...seq.videoTracks, ...seq.audioTracks, ...(seq.textTracks || [])]) for (const c of t.clips) if (c.id === id) return { clip: c, main: false };
  return null;
}
/** 素材の使える終わり。 @param {any} clip */
function sourceEndOf(clip) {
  if (clip.sourceInUs === undefined) return Infinity;
  const e = edit(), asset = e.session.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
  const total = (clip.kind === 'video' ? asset.videoStreams : asset.audioStreams).find((/** @type {any} */ s) => s.streamId === clip.streamId).durationUs;
  return clip.kind === 'video' ? Math.min(total, e.materials.sourceEndUsOf(clip.assetId) ?? total) : total;
}
const canSpeed = (/** @type {any} */ c) => c.kind === 'video' && !c.speedCurve;

let dirty = false, busy = false, note = '', noteFor = '', drawn = '';
const say = (/** @type {string} */ text) => { note = text; drawn = ''; };
/** 入れた値を、編集に入れる。 */
async function commit() {
  if (!dirty) return;
  dirty = false; drawn = '';
  const t = target(), text = input.value.trim(), sec = Number(text);
  if (!t || busy || !w.__editorPage.idle() || noteFor !== t.clip.id) return;
  if (text === '' || !Number.isFinite(sec) || sec <= 0) { say('0.01 秒より長い数字を入れてください。'); return; }
  const { clip, main } = t, rate = edit().session.frameRate, gapPolicy = $('rippleBox').checked ? 'ripple' : 'keep';
  /** @type {[string, any]} */ let call;
  if (bySpeed.checked && canSpeed(clip)) {
    const r = planSpeed(clip, sec, rate);
    if (!r.ok) { say('速さで合わせられるのは ' + seconds(r.shortestUs) + '〜' + secondsFloor(r.longestUs) + ' 秒です（10 %〜10000 %）。変えませんでした。'); return; }
    if (!r.rate) { say(''); return; }
    call = main ? ['setClipSpeed', { clipId: clip.id, rate: r.rate, gapPolicy }] : ['setItemSpeed', { clipId: clip.id, rate: r.rate }];
  } else {
    const r = planLength(clip, sec, { rate, sourceEndUs: sourceEndOf(clip) });
    if (!r.ok) { say('素材が足りません。使えるいちばん長い値は ' + secondsFloor(r.longestUs) + ' 秒です。変えませんでした。'); return; }
    if (!r.deltaUs) { say(''); return; }
    const move = { clipId: clip.id, edge: 'end', deltaUs: r.deltaUs };
    call = main ? ['trimClipEdge', { ...move, gapPolicy }] : ['trimItemEdge', move];
  }
  busy = true;
  try {
    const why = await blockedReason(...call);
    if (why) { say(why); return; }
    const r = await w.__editorV5.apply(...call);
    say(r.ok || r.code === 'NO_CHANGE' ? '' : messageFor(r.code));
  } finally { busy = false; drawn = ''; }
}
input.addEventListener('input', () => { dirty = true; });
input.addEventListener('change', () => { dirty = true; void commit(); });
input.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { e.stopPropagation(); if (e.key === 'Enter') { void commit(); } });
// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (dirty && e.target instanceof Element && e.target.closest('button, a')) void commit(); }, true);

function draw() {
  requestAnimationFrame(draw);
  const t = target();
  if (box.hidden !== !t) box.hidden = !t;
  if (!t) { drawn = ''; dirty = false; return; }
  place(t.clip.kind === 'video');
  const c = t.clip, off = busy || !w.__editorPage.idle();
  if (noteFor !== c.id) { noteFor = c.id; note = ''; dirty = false; bySpeed.checked = false; drawn = ''; }
  const key = [c.id, c.timelineStartUs, c.timelineEndUs, !!c.speedCurve, off, note].join('|');
  if (key === drawn) return;
  drawn = key;

  input.disabled = bySpeed.disabled = off;
  if (!dirty) input.value = seconds(c.timelineEndUs - c.timelineStartUs);
  speedRow.hidden = !canSpeed(c);
  status.textContent = note || (c.kind === 'video' || c.kind === 'audio' ? '終わりの端が、いちばん近いコマに動きます。' : '');
}
draw();
