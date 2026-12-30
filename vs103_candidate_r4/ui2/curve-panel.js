// 右の「カーブ」の欄（VS-98）: 点と点の間の進み方を、図のつまみか、名前の付いたカードで決める。承認した見本と同じ並び。
// 上から: どの間か / 名前と保存 / 図 / 反転・リセット・すべてに適用 / カード（見本の 7 つと、自分のカーブ）/ 数字 / 終了後の動き。
// 編集は COMMANDS_V5 の命令を 1 つ呼ぶだけ（「元に戻す」1 回）。自分のカーブは、編集データではなくこの端末に残す（curve-store.js）。表示は textContent と SVG の要素だけ。
import { canLoop, sampleKeyframes } from '../project/index.js';
import { loopedTime } from '../project/keyframe-loop.js';
import { EASES, PROPS, STATIC_EASE, headOf, keyPoints, knob, place, segmentOf, setUi, svg, targetOf, ui } from './keyframes.js';
import { applyToAll, curvePath, flipEase, nameOf } from './curve-math.js';
import { CURVE_LIMIT, CURVE_NAME_LIMIT, readCurves, writeCurves } from './curve-store.js';
import { showSide } from './shell.js';
import { createSlider } from './slider.js';

const w = /** @type {any} */ (window), $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
/** @param {string} tag @param {Record<string, string>} [attrs] @param {(Node|string)[]} children */
function el(tag, attrs = {}, ...children) {
  const e = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}
const btn = (/** @type {string} */ id, /** @type {string} */ text, /** @type {() => void} */ fn, cls = 'btn cp-chip') => { const b = el('button', { type: 'button', class: cls, id }, text); b.addEventListener('click', fn); return b; };
const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden === on) e.hidden = !on; };
const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
/** まっすぐは ease 無しで書く（「動かさない固定の値」の目印も、まっすぐ）。 */
const plain = (/** @type {any} */ ease) => (same(ease, STATIC_EASE) ? undefined : ease);

/** 今の間。 */
const segment = () => { const t = targetOf(), seg = t && segmentOf(t.clip, ui.property); return t && seg ? { clip: t.clip, seg, ease: plain(seg.a.ease), key: t.clip.id + '|' + ui.property + '|' + seg.a.timeUs } : null; };
/** @param {string} name @param {any} input */
const apply = (name, input) => w.__editorV5.apply(name, input);
/** @param {any} ease undefined はまっすぐ */
function setEase(ease) {
  const now = segment();
  if (now && !same(now.ease, ease)) void apply('setKeyframeCurve', { clipId: now.clip.id, property: ui.property, timeUs: now.seg.a.timeUs, ease: ease ?? null });
}

// ---- 自分のカーブの置き場 ----
/** 使えない設定のブラウザーでは、触るだけで例外になる。 @returns {any} */
const storage = () => { try { return window.localStorage; } catch (_) { return { getItem: () => null, setItem() { throw new Error('使えない'); } }; } };
const FAILED = 'この端末に保存できませんでした（空きが足りないか、保存が止められています）。';
let saved = readCurves(storage()), erasing = false, drawn = '', drawnFor = '';
window.addEventListener('library-synced', () => { saved = readCurves(storage()); drawn = ''; });
/** ほかのタブで足したものを消さないように、書く前に読み直す。 @param {(now: import('./curve-store.js').SavedCurve[]) => import('./curve-store.js').SavedCurve[]} change */
function update(change) {
  const next = change(readCurves(storage())), ok = writeCurves(storage(), next);
  if (ok) saved = next;
  drawn = '';
  return ok;
}
const cardsNow = () => [...EASES.map(([id, name, ease]) => ({ id, name, ease: /** @type {any} */ (ease), own: false })), ...saved.map(x => ({ ...x, own: true }))];
/** 直す前に使っていたカード（「リセット」の戻り先と、「…（変更あり）」の名前）。この画面を開いている間だけ覚える。 @type {Map<string, {name: string, ease: any}>} */
const from = new Map();
/** 手で直す直前に呼ぶ。 */
function remember() {
  const now = segment(), card = now && cardsNow().find(c => same(c.ease, now.ease));
  if (!now || !card) return;
  if (from.size > 200) from.clear();
  from.set(now.key, { name: card.name, ease: card.ease });
}

// ---- 図 ----
const W = 276, H = 214, X = (/** @type {number} */ u) => 14 + u * 248, Y = (/** @type {number} */ v) => (1.45 - v) / 1.9 * H;
const line = svg('path', { class: 'cp-line' }), arms = svg('path', { class: 'cp-arms' }), dot = svg('circle', { class: 'cp-now', r: 4.5 }), knobs = [knob('c1'), knob('c2')];
const graph = /** @type {SVGSVGElement} */ (svg('svg', { class: 'cp-graph', id: 'kfGraph', viewBox: '0 0 ' + W + ' ' + H, role: 'group', 'aria-label': '動き方のカーブ' },
  svg('path', { class: 'cp-grid', d: 'M' + X(0) + ' 0V' + H + 'M' + X(1) + ' 0V' + H + 'M0 ' + Y(0) + 'H' + W + 'M0 ' + Y(1) + 'H' + W }),
  svg('path', { class: 'cp-grid half', d: 'M' + X(0.5) + ' 0V' + H + 'M0 ' + Y(0.5) + 'H' + W }), arms, line, dot, ...knobs));
/** 図に出している曲線（配列か 'hold'）と、指で動かしている間の値 @type {any} */
let shown = [0, 0, 1, 1], held = /** @type {number[]|null} */ (null), finger = /** @type {{id: number, which: number}|null} */ (null);
const shape = (/** @type {any} */ ease) => (ease === 'hold' ? 'hold' : Array.isArray(ease) ? ease : [0, 0, 1, 1]);
const round = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100;
/** 図からはみ出す高さ（数字で入れた物）は、端に置く */
const inY = (/** @type {number} */ v) => Math.max(8, Math.min(H - 8, Y(v)));
function paint() {
  const c = held || shown, bend = c !== 'hold';
  line.setAttribute('d', curvePath(c, X, Y));
  arms.setAttribute('d', bend ? 'M' + X(0) + ' ' + Y(0) + 'L' + X(c[0]) + ' ' + inY(c[1]) + 'M' + X(1) + ' ' + Y(1) + 'L' + X(c[2]) + ' ' + inY(c[3]) : '');
  knobs.forEach((k, i) => { k.style.display = bend ? '' : 'none'; if (bend) place(k, X(c[i * 2]), inY(c[i * 2 + 1])); });
}
/** 図のどこを触っても、近い方のつまみが指に付いてくる（見本と同じ）。 @param {PointerEvent} e */
function at(e) {
  const m = graph.getScreenCTM();
  if (!m) return null;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  return { x: p.x, y: p.y };
}
graph.addEventListener('pointerdown', e => {
  const p = at(e);
  if (finger || !p || shown === 'hold' || !segment()) return;
  e.preventDefault();
  const far = (/** @type {number} */ i) => Math.hypot(p.x - X(shown[i * 2]), p.y - inY(shown[i * 2 + 1]));
  finger = { id: e.pointerId, which: far(0) <= far(1) ? 0 : 1 };
  graph.setPointerCapture(e.pointerId);
});
graph.addEventListener('pointermove', e => {
  const p = finger && e.pointerId === finger.id ? at(e) : null;
  if (!p || !finger) return;
  held = [...(held || shown)];
  held[finger.which * 2] = round((p.x - 14) / 248, 0, 1);
  held[finger.which * 2 + 1] = round(1.45 - p.y / H * 1.9, -0.4, 1.4);
  paint();
});
graph.addEventListener('pointerup', e => {
  if (!finger || e.pointerId !== finger.id) return;
  const next = held;
  finger = held = null;
  if (next) { remember(); shown = next; setEase(next); }
});
graph.addEventListener('pointercancel', e => { if (finger && e.pointerId === finger.id) { finger = held = null; paint(); } });

// ---- 部品 ----
const title = el('div', { class: 'cp-small', id: 'kfSegment' }), none = el('p', { class: 'cp-none', id: 'kfNone' }, 'キーフレームを 2 つ以上打つと、カーブを設定できます（タイムラインの ◇）。');
const nameNow = el('strong', { id: 'curveNameNow' }), status = el('p', { class: 'cp-small', id: 'curveStatus', role: 'status' });
const openForm = (/** @type {boolean} */ on) => { show(form, on); show(body, !on); if (on) { name.value = '自分のカーブ ' + (saved.length + 1); status.textContent = ''; } };
const saveBtn = btn('curveSave', '保存', () => openForm(true));
const flip = btn('kfFlip', '反転', () => { const now = segment(); if (now) { remember(); setEase(flipEase(now.ease)); } });
const reset = btn('kfReset', 'リセット', () => { const now = segment(); if (now) setEase(from.get(now.key)?.ease); });
const all = btn('kfAll', 'すべてに適用', () => {
  const now = segment(), points = now && applyToAll(now.clip.keyframes[ui.property], now.ease);
  if (now && points) void apply('setKeyframes', { clipId: now.clip.id, keyframes: { [ui.property]: points } });
});
const cards = el('div', { class: 'cp-cards', id: 'kfCards', role: 'group', 'aria-label': 'カーブの一覧' });
const erase = btn('curveErase', '自分のカーブを消す', () => { erasing = !erasing; drawn = ''; });
// 数字で決める: 図のつまみと同じ値。指で細かく合わせにくいときと、キーボードだけで使うとき
const CURVE = [['x1', 'つまみ 1 横', 0, 100], ['y1', 'つまみ 1 縦', -40, 140], ['x2', 'つまみ 2 横', 0, 100], ['y2', 'つまみ 2 縦', -40, 140]];
const sliders = CURVE.map(([key, label, min, max], i) => createSlider(document, { id: 'kfCurve-' + key, label: /** @type {string} */ (label), min: /** @type {number} */ (min), max: /** @type {number} */ (max), unit: '%', onCommit: v => {
  const now = segment();
  if (!now) return;
  const next = [...(Array.isArray(now.ease) ? now.ease : [0, 0, 1, 1])];
  next[i] = v / 100;
  remember();
  setEase(next);
} }));
const numbers = el('div', { class: 'cp-numbers' }, ...sliders.map(s => s.el)), numbersBtn = btn('kfNumbers', '数字で決める', () => { numbers.hidden = !numbers.hidden; numbersBtn.setAttribute('aria-expanded', String(!numbers.hidden)); });
numbers.hidden = true; numbersBtn.setAttribute('aria-expanded', 'false');
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const s of sliders) s.commit(); }, true); // 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
const LOOPS = /** @type {const} */ ([['stop', '停止', null], ['repeat', 'ループ', 'repeat'], ['pingpong', 'ピンポン', 'pingpong']]);
const loops = LOOPS.map(([id, label, value]) => btn('kfLoop-' + id, label, () => { const t = targetOf(); if (t && (t.clip.keyframeLoop || null) !== value) void apply('setKeyframeLoop', { clipId: t.clip.id, loop: value }); }));
const curve = el('div', { class: 'cp-in' }, el('div', { class: 'cp-row' }, nameNow, saveBtn), graph, el('div', { class: 'cp-row three' }, flip, reset, all), cards, erase, numbersBtn, numbers);
const body = el('div', { class: 'cp-in' }, title, none, curve, el('div', { class: 'cp-small' }, '終了後の動き'), el('div', { class: 'cp-row loops', role: 'group', 'aria-label': '終了後の動き' }, ...loops));
// 名前を付けて保存
const name = el('input', { type: 'text', id: 'curveName', maxlength: String(CURVE_NAME_LIMIT), autocomplete: 'off', 'aria-label': '名前' });
const keep = btn('curveKeep', '保存', () => {
  const now = segment();
  if (!now || !Array.isArray(now.ease)) { openForm(false); return; }
  if (saved.length >= CURVE_LIMIT) { status.textContent = '残せるのは ' + CURVE_LIMIT + ' 個までです。使わないものを消してください。'; return; }
  const label = [...name.value.trim()].slice(0, CURVE_NAME_LIMIT).join('') || '自分のカーブ ' + (saved.length + 1), ease = /** @type {any} */ ([...now.ease]);
  const ok = update(l => [...l, { id: 'curve-' + crypto.randomUUID(), name: label, ease }]);
  if (ok) openForm(false);
  status.textContent = ok ? '保存しました: ' + label : FAILED;
});
name.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) keep.click(); });
const form = el('div', { class: 'cp-in', id: 'curveForm' }, el('h2', {}, 'カーブを保存'), el('label', { class: 'cp-label' }, '名前', name), el('div', { class: 'cp-row half' }, btn('curveCancel', 'キャンセル', () => { openForm(false); status.textContent = ''; }), keep));
form.hidden = true;
const panel = el('div', { class: 'cp', id: 'curvePanel', role: 'group', 'aria-label': 'カーブ' }, form, body, status);
panel.hidden = true;
$('ui2Props').append(panel);
const rail = btn('ui2CurveBtn', 'カーブ', () => showSide('curve'), 'btn ui2-rail-btn');
rail.dataset.icon = 'curve'; rail.hidden = true; rail.setAttribute('aria-pressed', 'false');
$('ui2EditBtn').after(rail);

/** カードを作り直す（名前・使っている印が変わったときだけ）。 @param {any} ease */
function drawCards(ease) {
  cards.replaceChildren(...cardsNow().map(c => {
    const picture = svg('svg', { viewBox: '-2 -6 64 46', class: 'cp-mini', 'aria-hidden': 'true' }, svg('path', { d: curvePath(shape(c.ease), u => u * 60, v => 34 - v * 34) }));
    const out = erasing && c.own, b = btn(c.own ? '' : 'kfEase-' + c.id, '', () => {
      if (out) {
        const ok = update(l => l.filter(x => x.id !== c.id));
        if (!saved.length) erasing = false;
        status.textContent = ok ? '消しました: ' + c.name : FAILED;
      } else { status.textContent = ''; setEase(c.ease && Array.isArray(c.ease) ? [...c.ease] : c.ease); }
    }, 'btn cp-card');
    if (c.own) { b.removeAttribute('id'); b.dataset.own = c.id; }
    b.classList.toggle('out', out);
    b.disabled = erasing && !c.own;
    b.setAttribute('aria-label', c.name + (out ? ' を消す' : ''));
    b.setAttribute('aria-pressed', String(!erasing && same(c.ease, ease)));
    b.append(picture, el('span', {}, (out ? '× ' : '') + c.name));
    return b;
  }));
  show(erase, saved.length > 0);
  erase.textContent = erasing ? '消すのをやめる' : '自分のカーブを消す';
  erase.setAttribute('aria-pressed', String(erasing));
}
const seconds = (/** @type {number} */ us) => (us / 1e6).toFixed(1) + '秒';
/** 図の小さな丸: 今の時刻が、この間のどこか。 @param {NonNullable<ReturnType<typeof segment>>} now */
function drawDot(now) {
  const { a, b } = now.seg, t = loopedTime(keyPoints(now.clip, ui.property), headOf(now.clip).localUs, now.clip.keyframeLoop);
  const u = Math.max(0, Math.min(1, (t - a.timeUs) / (b.timeUs - a.timeUs))), ease = held || now.ease;
  const v = sampleKeyframes([{ timeUs: 0, value: 0, ...(ease ? { ease } : {}) }, { timeUs: 1e6, value: 1 }], Math.round(u * 1e6)).value;
  place(dot, X(u), inY(v));
}
function draw() {
  requestAnimationFrame(draw);
  const t = w.__editorPage.get() ? targetOf() : null, props = $('ui2Props'), open = $('work').classList.contains('props-open');
  // 動いている項目のうちの 1 つを見る（点を消して動かなくなった項目に、止まったままにしない）
  const moving = t ? PROPS.map(p => /** @type {string} */ (p[0])).filter(p => keyPoints(t.clip, p).length > 1) : [];
  // 下の行で点を 1 つだけの項目の点を選んでいる間は、その項目のまま（打ち方の案内を出す）
  const picked = !!t && ui.clipId === t.clip.id && keyPoints(t.clip, ui.property).some((/** @type {any} */ p) => p.timeUs === ui.timeUs);
  if (moving.length && !moving.includes(ui.property) && !picked) setUi({ property: moving[0], clipId: null, timeUs: null });
  show(rail, ui.tools);
  if (props.dataset.side === 'curve' && !ui.tools && open) showSide('edit', true); // キーフレームの道具をやめたら、いつもの欄へ
  const on = open && props.dataset.side === 'curve' && !!t;
  show(panel, on);
  if (!on || !t) { if (!form.hidden) openForm(false); erasing = false; drawn = drawnFor = ''; return; }
  const now = segment(), key = JSON.stringify([t.clip.id, ui.property, now?.key, now?.seg.b.timeUs, now?.ease, t.clip.keyframes?.[ui.property], t.clip.keyframeLoop, erasing, saved.map(x => x.id)]);
  if (now) drawDot(now);
  if (key === drawn) return;
  drawn = key;
  // 別のクリップ・項目に移ったら、前の知らせと、入れかけの数字を消す
  const where = t.clip.id + '|' + ui.property;
  if (where !== drawnFor) {
    drawnFor = where; status.textContent = ''; for (const s of sliders) s.drop(); }
  const label = PROPS.find(([p]) => p === ui.property)?.[1] || '';
  title.textContent = now ? label + '　' + seconds(now.seg.a.timeUs) + ' → ' + seconds(now.seg.b.timeUs) : label;
  show(none, !now); show(curve, !!now);
  if (!now && !form.hidden) openForm(false);
  loops.forEach((b, i) => { b.setAttribute('aria-pressed', String((t.clip.keyframeLoop || null) === LOOPS[i][2])); b.disabled = !canLoop(t.clip); });
  if (!now) return;
  if (!finger) { shown = shape(now.ease); paint(); }
  nameNow.textContent = nameOf(now.ease, cardsNow(), from.get(now.key)?.name);
  sliders.forEach((s, i) => s.set(Math.round((shown === 'hold' ? [0, 0, 1, 1] : shown)[i] * 100), { disabled: shown === 'hold' }));
  saveBtn.disabled = !Array.isArray(now.ease);
  flip.disabled = !Array.isArray(now.ease);
  reset.disabled = same(now.ease, from.get(now.key)?.ease);
  all.disabled = !applyToAll(t.clip.keyframes[ui.property], now.ease);
  drawCards(now.ease);
}
draw();

/** 「キーフレーム」を押したとき: 動きがもうあれば、カーブの欄を開く。無ければ false（点を打つ項目を開くのは props-panel.js）。 */
export function openCurve() {
  const t = targetOf();
  if (!t || !PROPS.some(([p]) => keyPoints(t.clip, p).length > 1)) return false;
  showSide('curve', true);
  return true;
}
