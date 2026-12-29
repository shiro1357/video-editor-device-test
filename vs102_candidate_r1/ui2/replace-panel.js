// 右の欄の「置換・レンダリング」（VS-94）: 「メディア置換」と、選んでいる図形の形・色。
// 選んだ物の中身だけを替える命令（replaceMedia）を 1 つ呼ぶ（「元に戻す」1 回）。表示は textContent だけ。
import { coverAtRisk } from '../project/index.js';
import { messageFor } from '../editor/messages.js';
import { blockedReason } from './dry-run.js';
import { convertibleKind } from '../image/convert.js';
import { shapeOf } from './shape-draw.js';
import { createShapeControls, el, lineIcon, shapeAsset } from './shape-controls.js';

const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get();
const PREFIX = 'media-store:';
const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden === on) e.hidden = !on; };

/** 選んでいる場面・重ねた写真・重ねた動画。 @returns {any} */
function target() {
  const e = edit();
  if (!e) return null;
  const s = e.session, id = s.selectedId || s.selectedPhotoId || w.__ui2Tracks?.videoSel();
  return id ? s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.activeSequenceId).videoTracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id) || null : null;
}
const assetOf = (/** @type {any} */ clip) => edit().session.project.assets.find((/** @type {any} */ a) => a.id === clip.assetId);

const status = el('p', { class: 'muted', id: 'rpStatus', role: 'status', 'aria-live': 'polite' });
/** 欄の下に隠れていたら、見える所まで送る。 @param {any} e */
const reveal = e => requestAnimationFrame(() => requestAnimationFrame(() => { if (!e.hidden) e.scrollIntoView({ block: 'nearest' }); }));
const say = (/** @type {string} */ text) => { if (status.textContent === text) return; status.textContent = text; if (text) reveal(status); };
const button = (/** @type {string} */ id, /** @type {string} */ text, /** @type {() => void} */ onClick) => { const b = el('button', { type: 'button', class: 'btn', id }, text); b.addEventListener('click', onClick); return b; };
const setStep = (/** @type {''|'cover'|'pick'} */ next) => { step = next; if (next) reveal(next === 'cover' ? coverBox : pickBox); };
/** @type {''|'cover'|'pick'} */ let step = '';
/** モザイクを止めて残すと決めたか */ let freeze = false;
let busy = false, clipId = '';

const start = button('rpReplace', '', () => { if (step) { setStep(''); say(''); return; } const c = target(); if (!c) return; freeze = false; say(''); setStep(coverAtRisk(c) ? 'cover' : 'pick'); });
start.classList.add('rp-replace');
start.append(lineIcon('M4 8h14l-3-3M20 16H6l3 3'), 'メディア置換');
const coverBox = el('div', { class: 'rp-step', id: 'rpCover' }, el('p', {}, 'マスクやモザイク・ぼかしが付いています。中身を替えると、隠す場所がずれることがあります。'),
  button('rpCoverKeep', 'モザイクを残す（動きは消えて、最初の場所で止まる）', () => { freeze = true; setStep('pick'); }), button('rpCoverStop', 'やめる', () => setStep('')));
const file = el('input', { type: 'file', class: 'picker', id: 'rpInput', accept: 'video/mp4,video/quicktime,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.mp4,.mov,.m4v,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif', tabindex: '-1', 'aria-hidden': 'true' });
const list = el('div', { class: 'rp-list', id: 'rpList' });
const pickBox = el('div', { class: 'rp-step', id: 'rpPick' }, button('rpFile', '端末から選ぶ', () => file.click()), file, list, button('rpCancel', 'やめる', () => setStep('')));
const controls = createShapeControls({ id: 'rpShape', withShape: true, onChange: spec => { void recolor(spec); } });
/** 右の欄の一覧（props-panel.js）と同じ見た目の、折りたたみ。 @param {string} key @param {string} label @param {boolean} open @param {Node[]} nodes */
function fold(key, label, open, ...nodes) {
  const body = el('div', { class: 'ui2-fold-body', id: 'ui2FoldBody-' + key }, ...nodes), head = el('button', { type: 'button', class: 'ui2-fold-head', id: 'ui2Fold-' + key, 'aria-controls': body.id }, label);
  const set = (/** @type {boolean} */ on) => { head.setAttribute('aria-expanded', String(on)); body.hidden = !on; };
  head.addEventListener('click', () => { set(body.hidden); if (!body.hidden) reveal(body); });
  set(open);
  return el('div', { class: 'ui2-fold', 'data-fold': key }, head, body);
}
const shapeBox = fold('shape', '図形', true, controls.el);
const panel = el('div', { class: 'rp', id: 'replacePanel', hidden: '' }, shapeBox, fold('replace', '置換・レンダリング', false, start, coverBox, pickBox), status); // 図形を替えられなかった文も見えるように、閉じる箱の外に置く
// 「ビデオ」の節の最後（見本では、トラッカーのあと）
(document.querySelector('.ui2-sec[data-sec="video"]') || document.querySelector('.ui2-props-in'))?.append(panel);

/** 中身を見て、動画か写真かを決める。 @param {File} f */
async function isImage(f) {
  const b = new Uint8Array(await f.slice(0, 32).arrayBuffer());
  return (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8) || !!convertibleKind(b) || f.type.startsWith('image/');
}
const seconds = (/** @type {number} */ us) => (Math.ceil(us / 1e5) / 10).toFixed(1);

/** 命令を 1 つ呼び、選び直す。 @param {any} clip @param {any} got @param {any} extra @returns {Promise<boolean>} */
async function replace(clip, got, extra) {
  const length = clip.timelineEndUs - clip.timelineStartUs;
  if (got.video && got.durationUs < length) { say('新しい動画が ' + seconds(length - got.durationUs) + ' 秒足りません。もっと長い動画を選ぶか、先にこの場面を短くしてください。'); return false; }
  const input = { clipId: clip.id, ...(got.image ? { image: got.image } : { video: got.video }), ...extra };
  const why = await blockedReason('replaceMedia', input);
  if (why) { say(why); return false; }
  const r = await w.__editorV5.apply('replaceMedia', input);
  if (!r.ok) { say(r.code === 'NO_CHANGE' ? '今と同じ素材です。' : messageFor(r.code)); return false; }
  w.__ui2Tracks.select(clip.id);
  const words = r.result.dropped.map((/** @type {'speed'|'reverse'} */ k) => ({ speed: '速さの変更', reverse: '逆再生' })[k]);
  say('入れ替えました。' + (words.length ? words.join('と') + 'は外れました（1 倍・前向きになります）。' : ''));
  return true;
}
/** 素材を用意してから入れ替える。 @param {() => Promise<any>} open */
async function run(open) {
  const e = edit(), clip = target(), extra = freeze ? { cover: 'freeze' } : {};
  if (busy || !clip) return;
  busy = true; say('素材を調べています…');
  try {
    const got = await open();
    if (edit() !== e) return;
    if (!got) { say(document.getElementById('importText')?.textContent || '素材を開けませんでした。'); return; }
    // 調べている間に、消した・長さを変えたかもしれないので、今の物で比べる
    const now = target();
    if (now?.id !== clip.id) { say('選んでいる物が変わったので、入れ替えていません。'); return; }
    if (await replace(now, got, extra)) setStep('');
  } catch (_) { say('素材を開けませんでした。'); } finally { busy = false; }
}
file.addEventListener('change', () => {
  const f = file.files?.[0];
  file.value = '';
  if (!f) return;
  void run(async () => {
    if (await isImage(f)) { const image = await w.__editorV5.addStill(f); return image && { image }; }
    const got = await w.__editorV5.addOverlaySource(f);
    return got && { video: got.input, durationUs: got.durationUs };
  });
});

/** 図形の形・色を替える。作っている間に次が来たら、最後のものだけを続けて作る。 @type {any} */ let waiting = null;
/** @param {any} spec */
async function recolor(spec) {
  waiting = { spec, id: target()?.id };
  if (busy) return;
  busy = true;
  try {
    while (waiting) {
      const { spec: next, id } = waiting, e = edit();
      waiting = null;
      const image = await shapeAsset(next), clip = target();
      if (edit() !== e || clip?.id !== id) continue;
      if (!image) { say('図形を作り直せませんでした。'); continue; }
      // 図形はどれも同じ大きさの絵なので、マスクの動きは残してよい
      if (await replace(clip, { image }, coverAtRisk(clip) ? { cover: 'keep' } : {})) say('');
    }
  } catch (_) { say('図形を作り直せませんでした。'); } finally { busy = false; controls.reset(); }
}

let listKey = '';
function drawList() {
  const now = target(), seen = new Map();
  for (const a of edit().session.project.assets) if ((a.kind === 'video' || a.kind === 'image') && String(a.storageRef).startsWith(PREFIX) && !seen.has(a.storageRef)) seen.set(a.storageRef, a);
  const current = assetOf(now).storageRef, rows = [...seen.values()].filter(a => a.storageRef !== current).map(a => ({ id: a.storageRef.slice(PREFIX.length), name: a.displayName }));
  const key = JSON.stringify(rows);
  if (key === listKey) return;
  listKey = key;
  list.replaceChildren(...(rows.length ? [el('p', { class: 'muted' }, 'この編集の素材から選ぶ')] : []), ...rows.map(r => { const b = button('', r.name, () => void run(() => w.__editorV5.openStored(r.id))); b.removeAttribute('id'); b.dataset.store = r.id; return b; }));
}
function tick() {
  requestAnimationFrame(tick);
  const clip = target(), id = clip ? clip.id : '';
  if (id !== clipId) { clipId = id; setStep(''); say(''); controls.reset(); }
  show(panel, !!clip);
  if (!clip) return;
  const spec = shapeOf(assetOf(clip));
  show(shapeBox, !!spec);
  if (spec && !busy) controls.set(spec);
  show(coverBox, step === 'cover'); show(pickBox, step === 'pick');
  if (start.getAttribute('aria-expanded') !== String(!!step)) start.setAttribute('aria-expanded', String(!!step));
  for (const b of panel.querySelectorAll('.ui2-fold-body button')) if (b.disabled !== busy) b.disabled = busy;
  if (step === 'pick') drawList();
}
tick();
