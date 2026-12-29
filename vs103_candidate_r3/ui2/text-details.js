// 選んでいる文字の細かい調整（VS-93）: 「フォント」（サイズ・字間・行間）と「ストローク・シャドウ」（太さ・色・影）。
// 値は数字でも入れられる。指を離した（数字は入れ終えた）ときに setTextClip を 1 回呼ぶ（「元に戻す」1 回）。表示は textContent と value だけ。
// つまみの範囲はモックと同じ。画素の値は、短い辺が 1080 の画面のときの数で、大きい画面では範囲も同じ割合で広げる。どれも実験的な初期値。
import { colorStyle, newTextStyle, sizeStyle, strokeWidthOf } from '../editor/text-plan.js';
import { DEFAULT_TEXT_STYLE } from '../project/text-rules.js';
import { createSlider } from './slider.js';
import { dress } from './cards.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const COLORS = [['#ffffff', '白'], ['#000000', '黒'], ['#ffd60a', '黄'], ['#ff3b30', '赤']];

const session = () => /** @type {any} */ (window).__editorPage.get()?.session;
const selected = () => session()?.selectedText()?.clip || null;
/** 短い辺が 1080 の画面を 1 とした大きさ（小さい画面でも 1 より小さくしない）。 */
const scale = () => { const s = session().size; return Math.max(1, Math.min(s.width, s.height) / 1080); };
/** @param {(style: any) => any} change 今の見た目 → 変える項目 */
function send(change) {
  const c = selected();
  if (c) void /** @type {any} */ (window).__editorV5.apply('setTextClip', { clipId: c.id, style: change(c.style) }).then(() => { drawn = null; });
}
/** 初めて影を付けたときの位置とぼかし（モックと同じ: 少し下に、ふわっと）。 */
const firstShadow = () => ({ color: '#001428', opacity: 0, offsetX: 0, offsetY: Math.round(6 * scale()), blurPx: Math.round(20 * scale()) });
const shadowPatch = (/** @type {any} */ values) => (/** @type {any} */ s) => ({ shadow: { ...(s.shadow || firstShadow()), ...values } });

/** [id, 名前, 下限, 上限, 単位, 画面の大きさで範囲を広げるか, 見た目 → 数, 数 → 変える項目] @type {[string, string, number, number, string, boolean, (s: any) => number, (v: number) => (s: any) => any][]} */
const FONT = [
  ['tdSize', 'サイズ', 10, 300, '', true, s => s.fontSizePx, v => s => sizeStyle(s, v)],
  ['tdSpacing', '字間', -10, 50, '%', false, s => Math.round((s.charSpacing || 0) * 100), v => () => ({ charSpacing: v / 100 })],
  ['tdLine', '行間', 80, 250, '%', false, s => Math.round(s.lineHeight * 100), v => () => ({ lineHeight: v / 100 })]
];
/** @type {typeof FONT} */
const STROKE = [['tdStroke', 'ストローク幅', 0, 20, '', true, s => s.strokeWidthPx, v => () => ({ strokeWidthPx: v })]];
/** @type {typeof FONT} */
const SHADOW = [
  ['tdShadow', 'シャドウ濃度', 0, 100, '%', false, s => Math.round((s.shadow?.opacity || 0) * 100), v => shadowPatch({ opacity: v / 100 })],
  ['tdShadowX', 'シャドウの位置（横）', -50, 50, '', true, s => s.shadow?.offsetX || 0, v => shadowPatch({ offsetX: v })],
  ['tdShadowY', 'シャドウの位置（縦）', -50, 50, '', true, s => s.shadow?.offsetY || 0, v => shadowPatch({ offsetY: v })],
  ['tdShadowBlur', 'シャドウのぼかし', 0, 50, '', true, s => s.shadow?.blurPx || 0, v => shadowPatch({ blurPx: v })]
];
const rows = [...FONT, ...STROKE, ...SHADOW].map(([id, label, min, max, unit, wide, read, patch]) => ({
  id, min, max, wide, read, slider: createSlider(document, { id, label, min, max, unit, onCommit: v => send(patch(v)) })
}));
const el = (/** @type {readonly any[][]} */ list) => list.map(x => /** @type {any} */ (rows.find(r => r.id === x[0])).slider.el);

const box = make('div', { id: 'textDetails', role: 'group', 'aria-label': '文字の細かい調整' });
box.hidden = true;
/** 色の列: 決まった色のボタンと、自由な色。
 * @param {string} name ストローク・シャドウ @param {string} id 自由な色の id @param {string} key ボタンの目印（data-…） @param {string[][]} list @param {(color: string) => void} send */
function colorRow(name, id, key, list, send) {
  const el = make('div', { class: 'td-colors cd-row', role: 'group', 'aria-label': name + 'の色' });
  const buttons = list.map(([color, label]) => {
    const b = make('button', { type: 'button', class: 'btn', [key]: color, 'aria-label': name + ' ' + label, 'aria-pressed': 'false' });
    // ストロークは縁の付いた字、シャドウは色そのものの絵（VS-97 のカード）
    dress(b, label, name === 'ストローク' ? { text: 'A', stroke: color } : { color });
    b.addEventListener('click', () => send(color));
    return b;
  });
  const free = make('input', { type: 'color', class: 'tp-color', id, 'aria-label': name + 'の自由な色' });
  free.addEventListener('change', () => send(free.value));
  el.append(...buttons, free);
  return { el, /** @param {string} color @param {boolean} on その色が今見えているか @param {boolean} disabled */ set(color, on, disabled) {
    const now = color.toLowerCase();
    for (const b of buttons) { b.disabled = disabled; b.setAttribute('aria-pressed', String(on && now === b.getAttribute(key))); }
    free.disabled = disabled;
    free.value = now;
  } };
}
// 字の自由な色（決まった 6 色の右に足す）。縁の色の付き方は、決まった色を押したときと同じ
const textColor = make('input', { type: 'color', class: 'tp-color', id: 'tdTextColor', 'aria-label': '文字の自由な色' });
textColor.addEventListener('change', () => send(s => colorStyle(textColor.value, s)));
$('textColors').append(textColor);
// 縁の色。縁が無いときは、見えるように細い縁も付ける
const strokeColors = colorRow('ストローク', 'tdStrokeColor', 'data-color', COLORS, color => send(s => ({ strokeColor: color, ...(s.strokeWidthPx > 0 ? {} : { strokeWidthPx: strokeWidthOf('thin', s.fontSizePx) }) })));
// 影の色。影があるときだけ出す（右の欄の 1 段に収まる数にする）
const shadowColors = colorRow('シャドウ', 'tdShadowColor', 'data-shadow-color', [['#001428', '濃い紺'], ...COLORS.filter(([, name]) => name !== '黄')], color => send(shadowPatch({ color })));
const [shadowOpacity, ...shadowRest] = el(SHADOW);
box.append(make('h3', {}, 'フォント'), ...el(FONT), make('h3', {}, 'ストローク・シャドウ'), ...el(STROKE), strokeColors.el, shadowOpacity, shadowColors.el, ...shadowRest);
document.querySelector('.ui2-props-in')?.append(box);

// 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
document.addEventListener('click', e => { if (!box.hidden && e.target instanceof Element && e.target.closest('button, a')) for (const r of rows) r.slider.commit(); }, true);

/** 元に戻すボタンの行き先: 新しく文字を足したときの値。 @param {string} id @param {any} style */
function startOf(id, style) {
  const size = session().size, start = newTextStyle({ width: size.width, height: size.height });
  if (id === 'tdSize') return start.fontSizePx;
  if (id === 'tdStroke') return strokeWidthOf('thin', style.fontSizePx);
  if (id === 'tdLine') return Math.round(DEFAULT_TEXT_STYLE.lineHeight * 100);
  const shadow = /** @type {any} */ (firstShadow());
  return /** @type {any} */ ({ tdShadowX: shadow.offsetX, tdShadowY: shadow.offsetY, tdShadowBlur: shadow.blurPx })[id] ?? 0;
}
/** 描いたときの文字のクリップ（編集データは書き換えないので、同じ入れ物なら中身も同じ） @type {any} */
let drawn = null, shownId = '';
function draw() {
  requestAnimationFrame(draw);
  const clip = $('textPanel').hidden ? null : selected();
  if (box.hidden !== !clip) box.hidden = !clip;
  if (!clip) { drawn = null; shownId = ''; for (const r of rows) r.slider.drop(); return; }
  const p = session().project, track = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId).textTracks.find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === clip.id));
  const disabled = !!track?.locked, key = clip.id + disabled;
  if (clip === drawn && key === shownId) return;
  if (key !== shownId) for (const r of rows) r.slider.drop();
  drawn = clip; shownId = key;
  const k = scale(), s = clip.style;
  for (const r of rows) {
    const v = r.read(s), m = r.wide ? k : 1;
    r.slider.set(v, { def: startOf(r.id, s), disabled, min: Math.min(Math.round(r.min * (r.min < 0 ? m : 1)), Math.floor(v)), max: Math.max(Math.round(r.max * m), Math.ceil(v)) });
    if (r.id.startsWith('tdShadow') && r.id !== 'tdShadow') r.slider.el.hidden = !s.shadow;
  }
  textColor.disabled = disabled;
  textColor.value = s.color.toLowerCase();
  strokeColors.set(s.strokeColor, s.strokeWidthPx > 0, disabled);
  shadowColors.el.hidden = !s.shadow;
  shadowColors.set((s.shadow || firstShadow()).color, !!s.shadow, disabled);
}
draw();
