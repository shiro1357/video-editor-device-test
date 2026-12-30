// 右の欄の「まとめた全体」（コンパウンド 1 つをまるごと選んでいるとき）。全体の大きさ・位置・色・効果と、速さを変える。
// 編集は COMMANDS_V5 の setCompound / setCompoundSpeed を 1 回呼ぶだけ（「元に戻す」1 回）。つまみの範囲は「実験的な初期値」。表示は textContent だけ。
import { compoundsOf, COMPOUND_TRANSFORM } from '../project/compound.js';
import { speedValue } from '../project/speed.js';
import { createSlider } from './slider.js';
import { blockedReason } from './dry-run.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};

/** まるごと選んでいるコンパウンドと、その中身。違えば null。 */
function chosen() {
  const e = edit(), ids = w.__multi?.ids() || [];
  if (!e || ids.length < 2) return null;
  const q = e.session.project.sequences.find((/** @type {any} */ x) => x.id === e.session.project.activeSequenceId);
  const group = compoundsOf(q).find(g => g.clipIds.length === ids.length && g.clipIds.every(id => ids.includes(id)));
  if (!group) return null;
  const clips = [...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])].flatMap((/** @type {any} */ t) => t.clips).filter((/** @type {any} */ c) => ids.includes(c.id));
  return { group: /** @type {any} */ (group), ids, videos: clips.filter((/** @type {any} */ c) => c.kind === 'video') };
}

let working = false;
/** 命令を 1 つ当てる。まとめての選びは残す。 @param {'setCompound'|'setCompoundSpeed'} name @param {(now: NonNullable<ReturnType<typeof chosen>>) => any} input */
async function send(name, input) {
  const now = chosen();
  if (!now || working) { drawn = ''; return; }
  working = true;
  try {
    const value = { clipId: now.ids[0], ...input(now) };
    const why = await blockedReason(name, value);
    if (why) { w.__editorTracks.say(why); return; }
    const r = await w.__editorV5.apply(name, value);
    if (r.ok) w.__multi.set(r.result.clipIds);
  } finally { working = false; drawn = ''; }
}
const transform = (/** @type {Record<string, number>} */ t) => void send('setCompound', () => ({ transform: t }));
const look = (/** @type {Record<string, any>} */ l) => void send('setCompound', () => ({ look: l }));

const panel = make('div', { class: 'text-panel cp-panel', id: 'compoundPanel', role: 'group', 'aria-label': 'まとめた全体' });
panel.hidden = true;
panel.append(make('strong', {}, 'まとめた全体'), make('p', { class: 'text-help' }, 'まとめた物を 1 枚の絵にしてから効果を付けます。'));
/** @type {{s: ReturnType<typeof createSlider>, read: (g: any) => number}[]} */
const sliders = [];
/** @param {Omit<Parameters<typeof createSlider>[1], 'onCommit'>} o @param {(g: any) => number} read @param {(v: number) => void} onCommit */
function slider(o, read, onCommit) {
  const s = createSlider(document, { ...o, onCommit });
  panel.append(s.el);
  sliders.push({ s, read });
}
const at = (/** @type {any} */ g, /** @type {keyof typeof COMPOUND_TRANSFORM} */ k) => g.transform?.[k] ?? COMPOUND_TRANSFORM[k];
slider({ id: 'cpScale', label: '大きさ', min: 10, max: 400, unit: '%', def: 100 }, g => Math.round(at(g, 'scaleX') * 100), v => transform({ scaleX: v / 100, scaleY: v / 100 }));
slider({ id: 'cpX', label: '左右', min: -1920, max: 1920, unit: 'px', def: 0 }, g => at(g, 'positionX'), v => transform({ positionX: v }));
slider({ id: 'cpY', label: '上下', min: -1080, max: 1080, unit: 'px', def: 0 }, g => at(g, 'positionY'), v => transform({ positionY: v }));
slider({ id: 'cpRot', label: '回転', min: -180, max: 180, unit: '度', def: 0 }, g => at(g, 'rotationDeg'), v => transform({ rotationDeg: v }));
slider({ id: 'cpOpacity', label: '不透明度', min: 0, max: 100, unit: '%', def: 100 }, g => Math.round(at(g, 'opacity') * 100), v => transform({ opacity: v / 100 }));
for (const [key, label] of [['brightness', '明るさ'], ['contrast', 'コントラスト'], ['saturation', '彩度'], ['temperature', '色温度']]) {
  slider({ id: 'cpColor-' + key, label, min: -100, max: 100, def: 0 }, g => g.look?.color?.[key] ?? 0, v => look({ color: { [key]: v } }));
}
slider({ id: 'cpBlur', label: 'ぼかし', min: 0, max: 100, unit: 'px', def: 0 }, g => g.look?.blur?.radiusPx ?? 0, v => look({ blur: v ? { radiusPx: v } : null }));
slider({ id: 'cpVignette', label: '周辺を暗く', min: 0, max: 100, def: 0 }, g => g.look?.effects?.vignette?.strength ?? 0, v => look({ effects: { vignette: { strength: v } } }));

const flips = make('div', { class: 'bx-buttons' });
const flip = /** @type {const} */ ([['flipHorizontal', 'cpFlipH', '左右反転'], ['flipVertical', 'cpFlipV', '上下反転']]).map(([key, id, label]) => {
  const b = make('button', { type: 'button', class: 'btn', id, 'aria-pressed': 'false' }, label);
  b.addEventListener('click', () => look({ [key]: !chosen()?.group.look?.[key] }));
  flips.append(b);
  return { b, key };
});
const speeds = make('div', { class: 'speed-buttons', role: 'group', 'aria-label': 'まとめた全体の速さ' });
const speedButtons = [0.5, 1, 2, 4].map(v => {
  const b = make('button', { type: 'button', class: 'btn', id: 'cpSpeed' + String(v).replace('.', ''), 'aria-pressed': 'false' }, v + ' 倍');
  b.addEventListener('click', () => void send('setCompoundSpeed', () => ({ speed: v })));
  speeds.append(b);
  return { b, v };
});
const reset = make('button', { type: 'button', class: 'btn', id: 'cpReset' }, '大きさと効果を元に戻す');
reset.addEventListener('click', () => void send('setCompound', () => ({ transform: null, look: null })));
panel.append(flips, reset, make('strong', {}, '速さ'), speeds, make('p', { class: 'text-help' }, '速さは中の動画と、その上の文字や写真に効きます。BGM・声・効果音の速さは変わりません。'));
// 右の欄の一覧の、いちばん上に置く
/** @type {HTMLElement} */ ($('ui2Props').querySelector('.ui2-props-in')).prepend(panel);
document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) for (const { s } of sliders) s.commit(); }, true);

let drawn = '';
function draw() {
  const now = chosen();
  if (panel.hidden !== !now) panel.hidden = !now;
  if (!now) { if (drawn) for (const { s } of sliders) s.drop(); drawn = ''; return; }
  const key = JSON.stringify([now.group, now.videos.map((/** @type {any} */ c) => speedValue(c))]);
  if (key === drawn) return;
  drawn = key;
  for (const { s, read } of sliders) s.set(read(now.group));
  for (const { b, key: k } of flip) b.setAttribute('aria-pressed', String(!!now.group.look?.[k]));
  for (const { b, v } of speedButtons) {
    b.disabled = !now.videos.length;
    b.setAttribute('aria-pressed', String(!!now.videos.length && now.videos.every((/** @type {any} */ c) => Math.abs(speedValue(c) - v) < 1e-6)));
  }
}
function tick() { requestAnimationFrame(tick); draw(); }
tick();
