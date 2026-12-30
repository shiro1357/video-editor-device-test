// 右の欄の「編集」を、承認した見本の形にする: 名前と × / プリセット / 上のボタン（ビデオ・オーディオ・速度・モーション）/ 縦に長い 1 つの一覧。
// 上のボタンを押すと、その節までスクロールする。指で送ると、見えている節のボタンに印が移る。節の中は折りたたみ。
// 編集の処理は持たない。今の欄（中の部品と id）を並べ直し、出し分けるだけ。欄を出すかどうかは、今までどおり各部品の hidden が決める。表示は textContent だけ。
import { TEXT_COLORS } from '../editor/text-plan.js';
import { dress } from './cards.js';
import { keyPoints, targetOf } from './keyframes.js';
import { openCurve } from './curve-panel.js';
import { showSide } from './shell.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage.get();
const make = (/** @type {string} */ tag, /** @type {Record<string, string>} */ attrs = {}, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const button = (/** @type {Record<string, string>} */ attrs, /** @type {string} */ text, /** @type {() => void} */ fn) => {
  const b = make('button', { type: 'button', class: 'btn', ...attrs }, text);
  b.addEventListener('click', fn);
  return b;
};
const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
const show = (/** @type {any} */ e, /** @type {boolean} */ on) => { if (e.hidden === on) e.hidden = !on; };
const shown = (/** @type {string} */ id) => !$(id).hidden;
const props = $('ui2Props'), list = props.querySelector('.ui2-props-in');

// ---- 節 ----
/** [名前, 見出し, 出すかどうか] */
const SECTIONS = /** @type {const} */ ([
  ['text', 'テキスト', () => shown('textPanel')],
  ['video', 'ビデオ', () => shown('basicPanel') || shown('maskPanel') || shown('textTransform')],
  // 動画全体の音と無音カットは、何も選んでいなくても使える
  ['audio', 'オーディオ', () => !['text', 'photo'].includes(now.kind)],
  ['speed', '速度', () => shown('speedPanel')],
  ['motion', 'モーション', () => ['text', 'photo', 'scene', 'overlay'].includes(now.kind)]
]);
/** 選んでいる物 */
let now = { id: '', name: '', kind: '' };
/** @type {Record<string, any>} */
const sections = {};
for (const [key, label] of SECTIONS) {
  sections[key] = make('section', { class: 'ui2-sec', 'data-sec': key });
  sections[key].append(make('h3', { class: 'ui2-sec-name' }, label));
}
list.prepend(...SECTIONS.map(([key]) => sections[key]));

// ---- 折りたたみ ----
/** @typedef {{key: string, box: any, mark: any, setOpen: (open: boolean) => void, when: (() => boolean)|null, props: string[], section: string}} Fold */
/** @type {Fold[]} */
const folds = [];
/**
 * 見出しを押すと中身が開く箱を作る。
 * @param {string} section @param {string} key @param {string} label @param {(Element|null)[]} nodes 中身（この順に移す）
 * @param {{into?: Element, when?: () => boolean, props?: string[], open?: boolean}} [o] into: 入れる所（省くと節の最後）。when: 中身があるかどうか。props: ひし形を出すキーフレームの項目
 */
function fold(section, key, label, nodes, o = {}) {
  const box = make('div', { class: 'ui2-fold', 'data-fold': key }), mark = make('i', { 'aria-hidden': 'true' }), body = make('div', { class: 'ui2-fold-body', id: 'ui2FoldBody-' + key });
  const head = button({ class: 'ui2-fold-head', id: 'ui2Fold-' + key, 'aria-expanded': 'false', 'aria-controls': body.id }, label, () => setOpen(head.getAttribute('aria-expanded') !== 'true'));
  const setOpen = (/** @type {boolean} */ open) => { head.setAttribute('aria-expanded', String(open)); show(body, open); };
  mark.hidden = true;
  head.append(mark);
  body.append(.../** @type {Element[]} */ (nodes.filter(Boolean)));
  box.append(head, body);
  (o.into || sections[section]).append(box);
  setOpen(!!o.open);
  folds.push({ key, box, mark, setOpen, when: o.when || null, props: o.props || [], section });
}
/** 選ぶ所（行）をまとめて。 @param {string} id 中の入力の id @param {string} selector */
const rowOf = (id, selector) => $(id).closest(selector);
const query = (/** @type {string} */ selector) => /** @type {any} */ (document.querySelector(selector));

// 節に置く欄。中身の無くなった見出しは出さない
sections.text.append($('textPanel'));
sections.video.append($('photoPanel'), $('basicPanel'), $('maskPanel'), $('fxLook'));
sections.audio.append($('clipAudioPanel'), $('soundPanel'), $('silenceBox'));
sections.speed.append($('speedPanel'));
sections.motion.append($('lookPanel'), $('fxAnimation'));

// テキスト（打つ欄なので、初めから開いておく）
fold('text', 'text', 'テキスト', [...$('textPanel').children], { into: $('textPanel'), open: true });
{
  const details = $('textDetails'), nodes = [...details.children], at = nodes.findLastIndex((/** @type {any} */ e) => e.tagName === 'H3');
  details.replaceChildren();
  sections.text.append(details);
  fold('text', 'font', 'フォント', [$('fontCards'), ...nodes.slice(1, at)], { into: details });
  // テキストの色は、色そのもののカードにする（VS-97）。押したときの処理は editor/text-panel.js のまま
  const colors = $('textColors');
  colors.classList.add('cd-row');
  for (const [key, name] of TEXT_COLORS) dress(colors.querySelector('[data-key="' + key + '"]'), name, { color: key });
  fold('text', 'fcol', 'テキストカラー', [colors], { into: details });
  fold('text', 'deco', 'ストローク・シャドウ', nodes.slice(at + 1), { into: details });
}

// 文字の「ビデオ」（回転と不透明度だけ。モックと同じ場所）
{
  const box = $('textTransform'), [rotation, opacity] = [...box.children];
  sections.video.append(box);
  fold('video', 'textPlace', 'トランスフォーム', [rotation], { into: box });
  fold('video', 'textOpacity', '不透明度', [opacity], { into: box });
}

// ビデオ
{
  const away = $('photoAway');
  fold('video', 'photo', '重ねた写真', [...$('photoPanel').children].filter(e => e !== away), { into: $('photoPanel') });
  /** 基本の編集の、見出しから次の見出しの手前まで */
  const basic = $('basicPanel'), groups = [...basic.querySelectorAll(':scope > h3')].map(h => {
    const nodes = [];
    for (let n = h.nextElementSibling; n && n.tagName !== 'H3'; n = n.nextElementSibling) nodes.push(n);
    return { h, nodes };
  });
  const group = (/** @type {string} */ id) => { const at = groups.findIndex(g => g.nodes.includes($(id))), [g] = groups.splice(at, 1); g.h.remove(); return g.nodes; };
  fold('video', 'transform', 'トランスフォーム', [...group('basicTransform'), $('lookResetBtn')], { into: basic, props: ['position', 'scale', 'rotation'] });
  fold('video', 'opacity', '不透明度・ブレンド', [...group('basicOpacity'), rowOf('fxBlend', '.cd-box')], { into: basic, props: ['opacity'] });
  fold('video', 'color', 'カラー調整', group('basicColor'), { into: basic });
  fold('video', 'crop', 'クロップ', group('basicCrop'), { into: basic });
  groups.forEach(({ h, nodes }, i) => { fold('video', 'basic' + i, h.textContent || '', nodes, { into: basic }); h.remove(); }); // あとから増えた見出し
}
const shapes = make('div'); // 図形のマスク。重ねた動画には使えない（ペンは使える）
shapes.append(rowOf('fxMask', '.cd-box'), $('fxMaskInvert').parentElement);
fold('video', 'mask', 'マスク', [shapes, $('mkPenBox')], { into: $('maskPanel') });
const look = $('fxLook'), chroma = [$('fxKeyRow'), $('fxChromaColor').closest('.fx-select').parentElement];
const blur = [rowOf('fxMosaic', '.bx-row'), rowOf('fxBlur', '.bx-row'), $('fxReset')];
look.replaceChildren();
fold('video', 'key', '背景除去', chroma, { into: look });
fold('video', 'blur', 'モザイク・ブラー', blur, { into: look });
fold('video', 'track', 'トラッカー', [$('mkTrackBox')], { when: () => shown('maskPanel') && shown('mkTrackBox') });
fold('video', 'order', '並べ替え', [query('.ui2-order')], { when: () => now.kind === 'scene' });

// オーディオ
{
  const body = $('auBody'), rows = { gain: rowOf('auGain', '.bx-row'), db: rowOf('auGainDb', '.bx-row'), fadeIn: rowOf('auFadeIn', '.bx-row'), fadeOut: rowOf('auFadeOut', '.bx-row'), mute: $('auMute').parentElement, channel: query('.au-channels') };
  const effects = $('auEffects'), denoise = $('denoiseBox');
  body.replaceChildren();
  fold('audio', 'volume', '音量', [rows.gain, rows.db, rows.mute], { into: body });
  fold('audio', 'fade', 'フェード', [rows.fadeIn, rows.fadeOut], { into: body });
  fold('audio', 'channel', 'チャンネル', [rows.channel], { into: body });
  fold('audio', 'denoise', 'ノイズリダクション', [denoise], { into: body, when: () => !denoise.hidden });
  fold('audio', 'afx', 'オーディオエフェクト', [effects], { into: body });
  const sound = $('soundPanel'), bgm = [$('bgmBox'), $('bgmPickSilentBtn')];
  fold('audio', 'bgm', 'BGM', bgm, { into: sound, when: () => shown('bgmBox') || shown('bgmPickSilentBtn') });
  fold('audio', 'allsound', '動画全体の音', [...sound.children].filter(e => !e.matches('.ui2-fold')), { into: sound });
  fold('audio', 'silence', '無音カット', [...$('silenceBox').children], { into: $('silenceBox') });
}

// 速度
{
  const panel = $('speedPanel'), curve = $('speedCurve'), reverse = [$('reverseBtn'), $('reverseNote')];
  const rest = [...panel.children].filter(e => e !== curve && !reverse.includes(e));
  fold('speed', 'speed', '速度', rest, { into: panel });
  fold('speed', 'curve', 'スピードランプ', [curve], { into: panel });
  fold('speed', 'reverse', 'リバース', reverse, { into: panel });
}

// モーション
{
  const anim = $('fxAnimation'), boxes = [...anim.querySelectorAll('.fx-anim')];
  anim.replaceChildren();
  [['in', 'イン'], ['loop', 'ループ'], ['out', 'アウト']].forEach(([key, label], i) => fold('motion', key, label, [boxes[i]], { into: anim }));
  fold('motion', 'dip', '暗くする・混ぜる', [query('.look-toggles')], { into: $('lookPanel') });
  sections.motion.append($('lookPanel'));
}

// ---- 上の部分（一覧と一緒には動かない）: 名前と ×、プリセット、上のボタン ----
const name = make('strong', { id: 'ui2PropName' });
const head = make('div', { class: 'ui2-head' });
head.append(name, button({ id: 'ui2PropClose', 'aria-label': '右の欄を閉じる' }, '×', () => showSide('')));
const presetBox = make('div', { class: 'ui2-fold-body ui2-preset-box', id: 'ui2PresetBox' });
presetBox.hidden = true;
presetBox.append($('presetSlot'));
const openPreset = (/** @type {boolean} */ open) => { show(presetBox, open); useBtn.setAttribute('aria-expanded', String(open)); };
const useBtn = button({ id: 'ui2PresetUse', 'aria-expanded': 'false', 'aria-controls': 'ui2PresetBox' }, 'プリセットを適用', () => openPreset(presetBox.hidden));
const saveBtn = button({ id: 'ui2PresetSave' }, 'プリセットを保存', () => { openPreset(true); presetBox.scrollTop = 0; $('presetName').focus({ preventScroll: true }); });
const presetRow = make('div', { class: 'ui2-preset-row' });
presetRow.append(useBtn, saveBtn);
const tabs = make('div', { class: 'ui2-tabs', role: 'group', 'aria-label': '項目へ移動' });
/** @type {Record<string, any>} */
const tabButtons = {};
for (const [key, label] of SECTIONS) tabs.append(tabButtons[key] = button({ id: 'ui2Tab-' + key, 'aria-pressed': 'false' }, label, () => goSection(key)));
const none = make('p', { class: 'ui2-none', id: 'ui2None' });
none.append('クリップが選択されていません。', make('br'), 'タイムラインのクリップをタップして選択してください。');
// 「今の位置では出ていません」は、見せ方の欄が出ているときだけ（中の hidden は、今の部品が決める）
const awayBox = make('div'), notes = make('div', { class: 'ui2-notes' });
awayBox.append($('lookAway'));
notes.append(none, awayBox, $('voicePanel'), $('fxEffectGl'), $('mkStatus'));
props.prepend(head, presetRow, presetBox, tabs);
list.prepend(notes);
// 最後の節も、いちばん上まで送れるように（見本と同じ高さ）
list.append(make('div', { class: 'ui2-list-end', 'aria-hidden': 'true' }));

// ---- 上のボタンと、一覧の位置 ----
let tab = '';
/** この時刻までは、一覧の位置で印を変えない（押して動いている途中） */
let jumpUntil = 0;
const JUMP_MS = 700, TOP_MARGIN = 60;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** @param {string} key */
function mark(key) {
  if (tab === key) return;
  tab = key;
  props.dataset.tab = key;
  for (const [k] of SECTIONS) tabButtons[k].setAttribute('aria-pressed', String(k === key));
}
/** 一覧の中の、上からの位置。 @param {Element} e */
const topOf = e => e.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
/** @param {Element} e */
function scrollTo(e) {
  jumpUntil = performance.now() + JUMP_MS;
  list.scrollTo({ top: topOf(e), behavior: calm.matches ? 'instant' : 'smooth' });
}
/** @param {string} key */
function goSection(key) { mark(key); scrollTo(sections[key]); }
/** 右の欄を開いて、その項目を開いた形で見せる。 @param {string} key */
export function goFold(key) {
  const f = folds.find(x => x.key === key);
  if (!f) return;
  showSide('edit', true);
  draw();
  f.setOpen(true);
  mark(f.section);
  scrollTo(f.box);
}
function follow() {
  if (performance.now() < jumpUntil) return;
  const seen = SECTIONS.map(([key]) => key).filter(key => !sections[key].hidden);
  const at = seen.filter(key => topOf(sections[key]) <= list.scrollTop + TOP_MARGIN);
  mark(at.at(-1) || seen[0] || '');
}
list.addEventListener('scroll', follow, { passive: true });
// 指で送り始めたら、すぐ印を追いかける
list.addEventListener('pointerdown', () => { jumpUntil = 0; }, { passive: true });

// ---- 下の帯の「キーフレーム」: 点を打てる項目を開く ----
$('ui2KeyBtn').addEventListener('click', () => {
  if (openCurve()) return; // もう動きがあれば、カーブの欄（見本と同じ）
  for (const f of folds) if (f.key === 'opacity') f.setOpen(true);
  goFold('transform');
});

// ---- 左の「エフェクト」: 右の項目を開くボタン ----
const cards = make('div', { class: 'fx-go', role: 'group', 'aria-label': 'エフェクト' });
const goButtons = [['key', 'クロマキー'], ['blur', 'モザイク・ぼかし'], ['color', 'カラー調整'], ['mask', 'マスク'], ['opacity', '混合モード'], ['in', 'アニメーション']].map(([key, label]) => {
  const b = button({ id: 'fxGo-' + key }, label, () => goFold(key));
  cards.append(b);
  return { b, key };
});
$('fxEffectNote').after(cards);
// 文字の欄の「動きを直す」
$('textMotionBtn').addEventListener('click', () => goFold('in'));

// ---- 毎フレーム: 名前、節と項目の出し分け、ひし形 ----
/** 選んでいる物の id・名前・種類 */
function current() {
  const s = edit()?.session, t = s && targetOf(), w = /** @type {any} */ (window), many = s ? w.__multi?.ids().length || 0 : 0;
  if (!s) return { id: '', name: '', kind: '' };
  if (many > 1) return { id: 'many', name: ($('compoundPanel')?.hidden === false ? 'コンパウンド（' : '複数選択（') + many + ' 個）', kind: 'many' };
  if (t) return { id: t.clip.id, name: t.name, kind: t.kind === 'video' ? 'overlay' : t.kind };
  if (s.selectedTextId) return { id: s.selectedTextId, name: '文字', kind: 'text' };
  if (s.selectedBgmId) return { id: s.selectedBgmId, name: 'BGM', kind: 'bgm' };
  if (s.selectedVoiceId) return { id: s.selectedVoiceId, name: '声・効果音', kind: 'voice' };
  return { id: '', name: '', kind: '' };
}
function draw() {
  const before = now.kind, info = props.dataset.side === 'info', curve = props.dataset.side === 'curve';
  now = current();
  const other = now.kind !== before;
  if (other) { list.scrollTop = 0; jumpUntil = 0; } // 種類が変わったら、いちばん上から。同じ種類なら、見ていた所のまま
  setText(name, info ? 'クリップ情報' : curve ? 'カーブ' : now.name || '編集');
  show(none, !now.kind);
  show(shapes, !look.hidden);
  show(awayBox, shown('lookPanel'));
  for (const [key, , when] of SECTIONS) { const on = when(); show(sections[key], on); show(tabButtons[key], on); }
  const t = edit() && targetOf();
  for (const f of folds) {
    if (f.when) show(f.box, f.when());
    show(f.mark, !!t && f.props.some(p => keyPoints(t.clip, p).length));
  }
  for (const { b, key } of goButtons) { const off = !now.kind || (key === 'in' ? sections.motion.hidden : sections.video.hidden || now.kind === 'text'); if (b.disabled !== off) b.disabled = off; }
  const noPreset = !(t || edit()?.session.selectedTextId);
  if (saveBtn.disabled !== noPreset) saveBtn.disabled = noPreset;
  if ($('ui2KeyBtn').disabled !== !t) $('ui2KeyBtn').disabled = !t;
  if (other || !tab || sections[tab].hidden) follow();
}
function tick() { requestAnimationFrame(tick); draw(); }
tick();
