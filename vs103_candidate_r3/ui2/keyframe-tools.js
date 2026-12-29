// キーフレームの道具（VS-95）: 「キーフレーム」を押すか、下の行（keyframe-lane.js）の点を押すと、いちばん下の道具の列が、選んだ点を直すボタンに入れ替わる（承認した見本と同じ）。
// 「キーフレーム」をもう一度押すか、場面・写真を選んでいない状態にすると、元の列に戻る。
// カット・コピー・ペースト・−1F・ヘッドへ移動・＋1F・等間隔・削除。編集は COMMANDS_V5 の命令を 1 つ呼ぶだけ（「元に戻す」1 回）。表示は textContent だけ。
// 選んでいる点: 下の行で最後に押した（動かした）点。無ければ、再生位置にある点。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter } from '../editor/frames.js';
import { PROPS, STATIC_EASE, frameOfPoint, headOf, jumpTo, keyPoints, pointNear, setUi, targetOf, ui } from './keyframes.js';
import { pasteInput, spreadPoints } from './keyframe-math.js';

const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();

/** 選んでいる点。 @param {any} clip @returns {{property: string, point: any}|null} */
function picked(clip) {
  if (ui.clipId === clip.id && ui.timeUs !== null) {
    const point = keyPoints(clip, ui.property).find((/** @type {any} */ p) => p.timeUs === ui.timeUs);
    if (point) return { property: ui.property, point };
  }
  const head = headOf(clip);
  for (const property of [ui.property, ...PROPS.map(p => p[0])]) {
    const point = head.inside && pointNear(keyPoints(clip, property), head);
    if (point) return { property, point };
  }
  return null;
}

/** 写した点。編集を閉じても、値だけなので、編集をつかまない。 @type {{property: string, point: any}|null} */
let copied = null;
const copyOf = (/** @type {{property: string, point: any}} */ x) => {
  const point = JSON.parse(JSON.stringify(x.point));
  if (JSON.stringify(point.ease) === JSON.stringify(STATIC_EASE)) delete point.ease; // 「動かさない固定の値」の目印は写さない
  return { property: x.property, point };
};
const say = (/** @type {string} */ text) => { const n = document.querySelector('.kf-note'); if (n) n.textContent = text; };

let busy = false;
/** @param {(t: NonNullable<ReturnType<typeof targetOf>>, p: ReturnType<typeof picked>) => Promise<void>|void} fn */
async function act(fn) {
  const t = targetOf();
  if (!t || busy || !edit().bridge.halt()) return;
  busy = true;
  say('');
  try { await fn(t, picked(t.clip)); } finally { busy = false; }
}
const apply = async (/** @type {string} */ name, /** @type {any} */ input) => /** @type {boolean} */ ((await w.__editorV5.apply(name, input)).ok);
/** 選んだ点を、コマ to へ動かす。 @param {any} clip @param {{property: string, point: any}} p @param {number} to @param {boolean} follow 再生位置も一緒に動かす */
async function moveTo(clip, p, to, follow) {
  const rate = edit().session.frameRate, first = frameAtOrAfter(clip.timelineStartUs, rate), last = frameAtOrAfter(clip.timelineEndUs, rate) - 1;
  if (to < first || to > last) { say('クリップの外へは動かせません。'); return; }
  const toTimeUs = frameToUs(to, rate) - clip.timelineStartUs, where = { property: p.property, clipId: clip.id, timeUs: toTimeUs };
  if (toTimeUs === p.point.timeUs) return;
  if ((clip.keyframes?.[p.property] || []).some((/** @type {any} */ x) => x.timeUs === toTimeUs)) { say('動かす先に、別の点があります。'); return; }
  if (!await apply('moveKeyframe', { clipId: clip.id, property: p.property, timeUs: p.point.timeUs, toTimeUs })) return;
  setUi(where);
  if (follow) jumpTo(to);
}
const step = (/** @type {number} */ n) => () => act((t, p) => p ? moveTo(t.clip, p, frameOfPoint(t.clip, p.point.timeUs) + n, true) : undefined);
const remove = (/** @type {any} */ clip, /** @type {{property: string, point: any}} */ p) => apply('deleteKeyframe', { clipId: clip.id, property: p.property, timeUs: p.point.timeUs });

/** 名前と読み上げは、承認した見本の言葉。 @type {[string, string, string, () => void][]} */
const TOOLS = [
  ['kfCut', 'カット', '選んだ点をカット', () => void act(async (t, p) => { if (p && await remove(t.clip, p)) { copied = copyOf(p); say('点をカットしました。'); } })],
  ['kfCopy', 'コピー', '選んだ点をコピー', () => void act((_t, p) => { if (p) { copied = copyOf(p); say('点をコピーしました。'); } })],
  ['kfPaste', 'ペースト', '写した点を再生位置に貼る', () => void act(async t => {
    const head = headOf(t.clip);
    if (!copied || !head.inside) return;
    const near = pointNear(t.clip.keyframes?.[copied.property] || [], head), timeUs = near ? near.timeUs : head.localUs, { property } = copied;
    if (await apply('addKeyframe', pasteInput(t.clip.id, copied, timeUs))) setUi({ property, clipId: t.clip.id, timeUs });
  })],
  ['kfBack', '−1F', '選んだ点を 1 コマ前へ', () => void step(-1)()],
  ['kfToHead', 'ヘッドへ移動', '選んだ点を再生位置へ移動', () => void act((t, p) => {
    const e = edit();
    return p ? moveTo(t.clip, p, e.session.clampFrame(e.bridge.getFrame()), false) : undefined;
  })],
  ['kfForward', '+1F', '選んだ点を 1 コマ後ろへ', () => void step(1)()],
  ['kfSpread', '等間隔', '選んだ項目の点を等間隔に並べる', () => void act(async (t, p) => {
    const property = p ? p.property : ui.property, next = spreadPoints(keyPoints(t.clip, property), t.clip, edit().session.frameRate);
    if (!next) { say('点が 3 つ以上あるときに使えます。'); return; }
    if (JSON.stringify(next) === JSON.stringify(keyPoints(t.clip, property))) { say('もう等間隔です。'); return; }
    if (await apply('setKeyframes', { clipId: t.clip.id, keyframes: { [property]: next } })) setUi({ property, clipId: null, timeUs: null });
  })],
  ['kfDelete', '削除', '選んだ点を削除', () => void act(async (t, p) => { if (p) await remove(t.clip, p); })]
];
/** @type {Record<string, string>} */
const ICONS = { kfCut: 'keycut', kfCopy: 'copy', kfPaste: 'paste', kfBack: 'keyback', kfToHead: 'tohead', kfForward: 'keyforward', kfSpread: 'keyspread', kfDelete: 'delete' };
const usual = /** @type {HTMLElement} */ (document.querySelector('.ui2-tools')), key = /** @type {HTMLButtonElement} */ (document.getElementById('ui2KeyBtn'));
const box = document.createElement('div');
box.className = 'ui2-tools kf-tools'; box.setAttribute('role', 'toolbar'); box.setAttribute('aria-label', 'キーフレームの操作');
box.hidden = true;
/** @type {Record<string, HTMLButtonElement>} */ const buttons = {};
for (const [id, text, label, fn] of TOOLS) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'ui2-tool'; b.id = id; b.textContent = text; if (id === 'kfToHead') { const s = document.createElement('span'); s.append('ヘッドへ', document.createElement('br'), '移動'); b.replaceChildren(s); } b.dataset.icon = ICONS[id]; b.setAttribute('aria-label', label);
  b.addEventListener('click', fn);
  buttons[id] = b;
  box.append(b);
}
usual.after(box);

/** 列を入れ替えているか（ui.tools と同じ。下の行の「点と点の間」を押したときも入る） */
let on = false;
/** @param {boolean} next */
function setOn(next) {
  on = next;
  if (ui.tools !== on) setUi({ tools: on });
  box.hidden = !on; usual.hidden = on;
  key.setAttribute('aria-pressed', String(on));
  key.textContent = on ? '完了' : 'キーフレーム'; // 入っている間は、抜けるボタンだと分かる名前にする
}
setOn(false);
// 入れるときは、右の欄の項目も開く（props-panel.js）。戻すときは、右の欄を動かさない
key.addEventListener('click', e => { if (on) e.stopImmediatePropagation(); setOn(!on); }, true);
document.addEventListener('pointerup', e => { if (e.target instanceof Element && e.target.closest('.kf-point')) setOn(true); }, true);

function draw() {
  requestAnimationFrame(draw);
  const t = edit() ? targetOf() : null;
  if (!t) { if (on || ui.tools) setOn(false); return; }
  if (on !== ui.tools) setOn(ui.tools);
  const p = picked(t.clip), off = busy || !w.__editorPage.idle();
  for (const [id, b] of Object.entries(buttons)) {
    const no = off || (id === 'kfPaste' ? !copied || !headOf(t.clip).inside : id === 'kfSpread' ? !PROPS.some(([x]) => keyPoints(t.clip, x).length) : !p);
    if (b.disabled !== no) b.disabled = no;
  }
  for (const x of /** @type {any} */ (document.querySelectorAll('.kf-point'))) x.classList.toggle('picked', !!p && x.dataset.property === p.property && Number(x.dataset.time) === p.point.timeUs);
}
draw();
