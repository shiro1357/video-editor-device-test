// 右の欄の「速度」に、自由な速さ（10 %〜10000 %）と長さ（秒）のスライダーと数字の入力を足す（VS-82）。
// 指を離した（数字は入れ終えた）ときに setClipSpeed を 1 回呼ぶ（「元に戻す」1 回）。表示は textContent と value だけ。つまみは ui2/slider.js（VS-97）。
// 目盛りは、小さい速さも合わせやすいように対数にする。数値は「実験的な初期値」。
import { speedValue } from '../project/speed.js';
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
const MIN_PERCENT = 10, MAX_PERCENT = 10000;

/** 対数の目盛り。 @param {string} id @param {string} label @param {number} step @param {number|undefined} def @param {(v: number) => void} onCommit */
function control(id, label, step, def, onCommit) {
  const s = createSlider(document, { id, label, min: MIN_PERCENT, max: MAX_PERCENT, step, def, log: true, onCommit });
  return {
    el: s.el, commit: s.commit, drop: s.drop,
    /** @param {number} v @param {number} lo @param {number} hi @param {boolean} off @param {number} [start] 元に戻すボタンの行き先 */
    set(v, lo, hi, off, start) { s.set(Math.round(v * 100) / 100, { min: lo, max: hi, disabled: off, def: start }); }
  };
}

/** 選んでいる動画の場面。 */
const selected = () => { const c = edit()?.session.selected(); return c && c.kind === 'video' ? c : null; };
/** @param {{num: number, den: number}} rate */
function send(rate) {
  const c = selected();
  if (!c) return;
  void /** @type {any} */ (window).__editorV5.apply('setClipSpeed', { clipId: c.id, rate, gapPolicy: $('rippleBox').checked ? 'ripple' : 'keep' }).then(() => { drawn = ''; });
}
const percent = control('speedPercent', '速さ（%）', 1, 100, v => send({ num: Math.round(v * 100), den: 10000 }));
const length = control('speedLength', '長さ（秒）', 0.1, undefined, v => {
  const c = selected();
  if (!c) return;
  const source = c.sourceOutUs - c.sourceInUs;
  // 10 %〜10000 % の範囲に収める
  const us = Math.max(Math.ceil(source / 100), Math.min(source * 10, Math.round(v * 1e6)));
  send({ num: source, den: us });
});
const box = make('div', { id: 'speedRate' });
box.append(percent.el, length.el);
$('speedPanel').querySelector('.speed-buttons').after(box);
// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) { percent.commit(); length.commit(); } }, true);

let drawn = '';
function draw() {
  requestAnimationFrame(draw);
  if ($('speedPanel').hidden) { drawn = ''; return; }
  const c = selected(), off = !page().idle();
  if (!c) return;
  const key = [c.id, c.sourceInUs, c.sourceOutUs, c.timelineStartUs, c.timelineEndUs, off, !!c.speedCurve].join('|');
  if (key === drawn) return;
  if (!drawn.startsWith(c.id + '|')) { percent.drop(); length.drop(); }
  drawn = key;
  const source = c.sourceOutUs - c.sourceInUs;
  percent.set(speedValue(c) * 100, MIN_PERCENT, MAX_PERCENT, off);
  length.set((c.timelineEndUs - c.timelineStartUs) / 1e6, Math.ceil(source / 100) / 1e6, source * 10 / 1e6, off, Math.round(source / 1e4) / 100);
}
draw();
