// 数値の欄（VS-65 のつまみを、VS-97 で承認した見本の形にした）。上の段に 名前・元に戻すボタン・（呼ぶ側が足す）◇、下の段に 目盛りダイヤルと「◀ 数字 ▶」。
// 動かしている間は数字をそろえるだけで、指を離して止まったときに 1 回だけ知らせる。呼ぶ側はそこで命令を 1 つ出すので、「元に戻す」1 回になる。
// 見えない横棒（id は o.id）を 1 本残してある。値の範囲を持ち、これに input・change を送っても同じように動く（自動の試験が使う）。表示は textContent と value だけ。
import { createDialMotion, pxPerUnit, TICK_PX } from './dial.js';
import { svgIcon } from './cards.js';

const RESET_ICON = 'M8 5L4 9l4 4M4 9h10a5 5 0 010 10M4 20h16';
const KEYS = /** @type {Record<string, number>} */ ({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 });
/** 対数の目盛り（速さ・長さ）の、端から端までの数 */
const LOG_STEPS = 1000;

/** 小数の桁。 @param {number} n */
const digits = n => (String(n).split('.')[1] || '').length;
/** 今選んでいる物。動き始めてから替わっていたら、値を入れない（ほかの物に入れてしまうため）。 @param {any} win */
function subjectOf(win) {
  const s = win?.__editorPage?.get?.()?.session;
  return s ? [s, s.selectedId, s.selectedPhotoId, s.selectedTextId, s.selectedBgmId, s.selectedVoiceId, win.__ui2Tracks?.videoSel?.()] : [];
}

/**
 * @param {Document} doc
 * @param {{id: string, label: string, min: number, max: number, step?: number, unit?: string, def?: number, log?: boolean, onCommit: (value: number) => void}} o
 *   def: 初めの値（元に戻すボタンの行き先。省くとボタンを出さない）。log: 目盛りを対数にする（見えない横棒は 0〜1000。値は小数 2 桁まで）
 */
export function createSlider(doc, o) {
  const win = /** @type {any} */ (doc.defaultView), step = o.step ?? 1;
  const make = (/** @type {string} */ tag, /** @type {string} */ className, /** @type {string} */ text = '') => { const e = doc.createElement(tag); e.className = className; if (text) e.textContent = text; return e; };
  const press = (/** @type {string} */ className, /** @type {string} */ aria, /** @type {string} */ text, /** @type {() => void} */ fn) => {
    const b = /** @type {HTMLButtonElement} */ (make('button', className, text));
    b.type = 'button'; b.setAttribute('aria-label', aria);
    b.addEventListener('click', fn);
    return b;
  };
  const el = make('div', 'bx-row'), head = make('div', 'bx-head'), name = make('span', 'bx-name', o.label), tools = make('span', 'bx-tools');
  const body = make('div', 'bx-body'), dial = make('div', 'bx-dial'), ticks = make('span', 'bx-ticks'), box = make('div', 'bx-num');
  const range = doc.createElement('input'), num = doc.createElement('input');
  const reset = press('bx-reset', o.label + 'を元に戻す', '', () => { if (def !== undefined) put(def); });
  reset.append(svgIcon(doc, RESET_ICON));
  const minus = press('bx-step bx-minus', o.label + 'を 1 つ減らす', '◀', () => put(near(-1))), plus = press('bx-step bx-plus', o.label + 'を 1 つ増やす', '▶', () => put(near(1)));
  if (o.unit) name.append(make('span', 'bx-unit', o.unit));
  head.append(name, reset, tools);
  dial.id = o.id + 'Dial'; dial.tabIndex = 0;
  dial.setAttribute('role', 'slider'); dial.setAttribute('aria-label', o.label);
  dial.append(ticks, make('span', 'bx-line'));
  range.type = 'range'; range.id = o.id; range.className = 'bx-ghost'; range.tabIndex = -1; range.setAttribute('aria-hidden', 'true');
  num.type = 'number'; num.id = o.id + 'Num'; num.inputMode = 'decimal'; num.setAttribute('aria-label', o.label + 'の数字');
  range.step = o.log ? '1' : String(step); num.step = String(step);
  box.append(minus, num, plus);
  body.append(range, dial, box);
  el.append(head, body);

  let min = o.min, max = o.max, def = o.def, disabled = false;
  /** 入れていない値がある（この間は、set で上書きしない） */
  let dirty = false, shown = 0;
  /** 動かし始めたときに選んでいた物 @type {any[]|null} */
  let subject = null;

  // ---- 値と目盛りの行き来 ----
  const clamp = (/** @type {number} */ v) => Math.max(min, Math.min(max, v));
  const tidy = (/** @type {number} */ v) => Number(v.toFixed(o.log ? 2 : Math.max(digits(step), digits(min))));
  /** 刻みに合わせる（端の値は、刻みに合わなくても使える）。 @param {number} v */
  const snap = v => (o.log ? tidy(clamp(v)) : clamp(tidy(min + Math.round((v - min) / step) * step)));
  const wide = () => o.log === true && max > min && min > 0;
  const toUnit = (/** @type {number} */ v) => (wide() ? Math.log(clamp(v) / min) / Math.log(max / min) * LOG_STEPS : o.log ? 0 : v / step);
  const fromUnit = (/** @type {number} */ u) => (wide() ? tidy(min * Math.pow(max / min, u / LOG_STEPS)) : o.log ? min : snap(u * step));
  /** 今出ている値（範囲の中に収めたもの）。 */
  const current = () => { const v = Number(num.value); return clamp(dirty && num.value.trim() !== '' && Number.isFinite(v) ? v : shown); };
  const near = (/** @type {number} */ d) => snap(current() + d * step);

  // ---- 表示 ----
  const paint = (/** @type {number} */ px) => { ticks.style.backgroundPosition = 'calc(50% + ' + (-px % TICK_PX).toFixed(2) + 'px) 0'; };
  /** 目盛りと読み上げを、値にそろえる。 @param {number} v */
  function follow(v) {
    const at = clamp(v);
    range.value = String(o.log ? Math.round(toUnit(at)) : at);
    dial.setAttribute('aria-valuenow', String(v));
    dial.setAttribute('aria-valuetext', v + (o.unit || ''));
    if (!motion.active()) paint(toUnit(at) * pxPerUnit(toUnit(max) - toUnit(min)));
  }
  /** @param {number} v */
  function display(v) { num.value = String(v); follow(v); }
  function limits() {
    if (!o.log) { range.min = String(min); range.max = String(max); } else { range.min = '0'; range.max = String(LOG_STEPS); }
    num.min = String(min); num.max = String(max);
    dial.setAttribute('aria-valuemin', String(min)); dial.setAttribute('aria-valuemax', String(max));
    reset.hidden = def === undefined;
  }

  // ---- 値を入れる ----
  const same = () => { const now = subjectOf(win); return !subject || (subject.length === now.length && subject.every((x, i) => x === now[i])); };
  function send() {
    if (!dirty) return;
    const ok = same();
    dirty = false; subject = null;
    const text = num.value.trim(), v = Number(text);
    if (!ok || text === '' || !Number.isFinite(v)) { display(shown); return; }
    const next = o.log ? tidy(clamp(v)) : clamp(v);
    display(next);
    if (next !== shown) { shown = next; o.onCommit(next); }
  }
  /** 途中の値。 @param {number} v */
  function draft(v) { if (!dirty) { dirty = true; subject = subjectOf(win); } display(v); }
  /** ボタンで 1 回変える。 @param {number} v */
  function put(v) { if (!disabled) { draft(v); send(); } }
  const motion = createDialMotion(dial, {
    scale: () => (disabled || !(max > min) ? null : { lo: toUnit(min), hi: toUnit(max), at: toUnit(current()), snap: u => toUnit(fromUnit(u)) }),
    paint, slide: u => { const v = fromUnit(u); if (dirty || v !== shown) draft(v); }, end: send, cancel: () => { dirty = false; subject = null; display(shown); }
  });
  /** 流れていればそこで止めて入れる。打ちかけの数字も入れる。 */
  function commit() { if (motion.active()) motion.finish(); send(); }

  // キーの矢印: 押すたびに 1 つ動き、キーを離したら入れる
  dial.addEventListener('keydown', e => {
    const d = KEYS[e.key];
    if (!d || disabled || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); // 画面のキー（1 コマ送り）には渡さない
    if (motion.active()) motion.finish();
    draft(near(d));
  });
  dial.addEventListener('keyup', e => { if (KEYS[e.key] && !motion.active()) send(); });
  dial.addEventListener('blur', () => { if (!motion.active()) send(); });

  range.addEventListener('input', () => { const v = Number(range.value); motion.abort(); draft(o.log ? fromUnit(v) : v); });
  num.addEventListener('input', () => {
    const typed = num.value;
    if (motion.active()) { motion.abort(); num.value = typed; }
    if (!dirty) { dirty = true; subject = subjectOf(win); }
    if (typed.trim() !== '' && Number.isFinite(Number(typed))) follow(clamp(Number(typed)));
  });
  for (const i of [range, num]) i.addEventListener('change', () => { dirty = true; send(); });
  limits();
  display(shown);
  return {
    el, commit,
    /** 名前の段の右端（◇ を置く所） */
    tools,
    /** 入れていない値を捨てる（選んでいるものが替わったとき）。 */
    drop() { if (motion.active()) motion.abort(); if (dirty) { dirty = false; subject = null; display(shown); } },
    /** @param {number} v 編集データの値 @param {{disabled?: boolean, min?: number, max?: number, def?: number}} [p] */
    set(v, p = {}) {
      if (p.min !== undefined) min = p.min;
      if (p.max !== undefined) max = p.max;
      if (p.def !== undefined) def = p.def;
      disabled = !!p.disabled;
      if (disabled && motion.active()) motion.abort();
      limits();
      range.disabled = num.disabled = minus.disabled = plus.disabled = reset.disabled = disabled;
      dial.setAttribute('aria-disabled', String(disabled)); dial.tabIndex = disabled ? -1 : 0;
      if (dirty) return;
      shown = v;
      display(v); // 数字の欄には、範囲の外の値（ほかの画面で入れたもの）もそのまま出す
    }
  };
}
