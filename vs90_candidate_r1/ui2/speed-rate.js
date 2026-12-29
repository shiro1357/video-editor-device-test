// 右の欄の「速度」に、自由な速さ（10 %〜10000 %）と長さ（秒）のスライダーと数字の入力を足す（VS-82）。
// 指を離した（数字は入れ終えた）ときに setClipSpeed を 1 回呼ぶ（「元に戻す」1 回）。表示は textContent と value だけ。
// 目盛りは、小さい速さも合わせやすいように対数にする。数値は「実験的な初期値」。
import { speedValue } from '../project/speed.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage.get();
const page = () => /** @type {any} */ (window).__editorPage;
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const STEPS = 1000, MIN_PERCENT = 10, MAX_PERCENT = 10000;

/** 対数の目盛り（0〜1000）と値の行き来。 @param {string} id @param {string} label @param {string} step */
function control(id, label, step, /** @type {(v: number) => void} */ onCommit) {
  const el = make('div', { class: 'bx-row' }), range = make('input', { type: 'range', id, min: '0', max: String(STEPS), 'aria-label': label });
  const num = make('input', { type: 'number', id: id + 'Num', step, inputmode: 'decimal', 'aria-label': label });
  el.append(make('span', { class: 'bx-name' }, label), range, num);
  let min = 1, max = 2, shown = 0, dirty = false;
  const at = (/** @type {number} */ x) => min * Math.pow(max / min, x / STEPS);
  const pos = (/** @type {number} */ v) => Math.round(Math.log(Math.max(min, Math.min(max, v)) / min) / Math.log(max / min) * STEPS);
  const round = (/** @type {number} */ v) => Math.round(v * 100) / 100;
  function commit() {
    if (!dirty) return;
    dirty = false;
    const v = Number(num.value);
    if (num.value.trim() === '' || !Number.isFinite(v)) { num.value = String(shown); return; }
    const next = round(Math.max(min, Math.min(max, v)));
    num.value = String(next);
    if (next !== shown) onCommit(next);
  }
  range.addEventListener('input', () => { dirty = true; num.value = String(round(at(Number(range.value)))); });
  num.addEventListener('input', () => { dirty = true; });
  for (const i of [range, num]) i.addEventListener('change', () => { dirty = true; commit(); });
  return {
    el, commit, drop() { dirty = false; },
    /** @param {number} v @param {number} lo @param {number} hi @param {boolean} off */
    set(v, lo, hi, off) {
      min = lo; max = hi;
      range.disabled = num.disabled = off;
      if (dirty) return;
      shown = round(v);
      num.min = String(round(lo)); num.max = String(round(hi));
      range.value = String(pos(v));
      if (document.activeElement !== num) num.value = String(shown);
    }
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
const percent = control('speedPercent', '速さ（%）', '1', v => send({ num: Math.round(v * 100), den: 10000 }));
const length = control('speedLength', '長さ（秒）', '0.1', v => {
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
  const key = [c.id, c.sourceInUs, c.sourceOutUs, c.timelineStartUs, c.timelineEndUs, off].join('|');
  if (key === drawn) return;
  if (!drawn.startsWith(c.id + '|')) { percent.drop(); length.drop(); }
  drawn = key;
  const source = c.sourceOutUs - c.sourceInUs;
  percent.set(speedValue(c) * 100, MIN_PERCENT, MAX_PERCENT, off);
  length.set((c.timelineEndUs - c.timelineStartUs) / 1e6, Math.ceil(source / 100) / 1e6, source * 10 / 1e6, off);
}
draw();
