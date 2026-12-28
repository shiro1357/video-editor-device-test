// 右の欄を、承認した見本の形にする（VS-74）: 名前と × / プリセット / タブ（ビデオ・オーディオ・速度・モーション）/ 折りたたみ。
// 編集の処理は持たない。今の欄（中の部品と id）はそのままで、並べる・出し分ける・今あるボタンを押すだけ。表示は textContent だけ。
import { keyPoints, targetOf } from './keyframes.js';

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
const shown = (/** @type {string} */ id) => !!$(id) && !$(id).hidden;

// ---- 折りたたみ ----
/** 見出しを押すと中身が開く箱にする。 @param {string} key @param {string} label @param {Element[]} nodes 中身（この順に移す） */
function fold(key, label, nodes) {
  const box = make('div', { class: 'ui2-fold', 'data-fold': key }), mark = make('i', { 'aria-hidden': 'true' }), body = make('div', { class: 'ui2-fold-body' });
  const head = button({ class: 'ui2-fold-head', id: 'ui2Fold-' + key, 'aria-expanded': 'false' }, label, () => setOpen(head.getAttribute('aria-expanded') !== 'true'));
  const setOpen = (/** @type {boolean} */ open) => { head.setAttribute('aria-expanded', String(open)); body.hidden = !open; };
  mark.hidden = true;
  head.append(mark);
  nodes[0].before(box);
  body.append(...nodes);
  box.append(head, body);
  setOpen(false);
  return { box, mark, setOpen };
}
/** 基本の編集の、見出しから次の見出しの手前まで。キーフレームの進み方（#kfBetween）は、折りたたみに入れない。 */
const sections = [...$('basicPanel').querySelectorAll(':scope > h3')].map(h => {
  const nodes = [];
  for (let n = h.nextElementSibling; n && n.tagName !== 'H3' && n.id !== 'kfBetween'; n = n.nextElementSibling) nodes.push(n);
  return { h, nodes };
});
const NAMES = [['transform', ['position', 'scale', 'rotation']], ['opacity', ['opacity']], ['crop', []], ['color', []]];
const folds = sections.map(({ h, nodes }, i) => {
  const [key, props] = /** @type {[string, string[]]} */ (NAMES[i]), f = fold(key, h.textContent || '', nodes);
  h.remove();
  return { ...f, props };
});
const presetTitle = $('presetPanel').querySelector(':scope > strong');
presetTitle.remove();
const presetFold = fold('preset', '自分の設定', [...$('presetPanel').children]);

// ---- 上の部分: 名前と ×、プリセット、タブ ----
const name = make('strong', { id: 'ui2PropName' });
const head = make('div', { class: 'ui2-head' });
head.append(name, button({ id: 'ui2PropClose', 'aria-label': '右の欄を閉じる' }, '×', () => $('ui2EditBtn').click()));
/** @param {boolean} save */
function openPreset(save) {
  select('video');
  presetFold.setOpen(true);
  (save ? $('presetName') : presetFold.box).scrollIntoView({ block: 'nearest' });
  if (save) $('presetName').focus({ preventScroll: true });
}
const useBtn = button({ id: 'ui2PresetUse' }, 'プリセットを適用', () => openPreset(false)), saveBtn = button({ id: 'ui2PresetSave' }, 'プリセットを保存', () => openPreset(true));
const presetRow = make('div', { class: 'ui2-preset-row' });
presetRow.append(useBtn, saveBtn);
const TABS = [['video', 'ビデオ'], ['audio', 'オーディオ'], ['speed', '速度'], ['motion', 'モーション']];
const tabs = make('div', { class: 'ui2-tabs', role: 'tablist' });
const tabButtons = TABS.map(([key, label]) => {
  const b = button({ id: 'ui2Tab-' + key, role: 'tab' }, label, () => open(key));
  tabs.append(b);
  return b;
});
const note = make('p', { class: 'text-help', id: 'ui2TabNote' });
document.querySelector('.ui2-props-in')?.prepend(head, presetRow, tabs, note);

let tab = 'video';
/** @param {string} key */
function select(key) {
  tab = key;
  $('ui2Props').dataset.tab = key;
  TABS.forEach(([k], i) => tabButtons[i].setAttribute('aria-selected', String(k === key)));
}
/** タブを押した: ほかのタブの欄を閉じてから、出し分ける。 @param {string} key */
function open(key) {
  if (shown('lookPanel')) $('lookCloseBtn').click();
  if (key !== 'speed' && shown('speedPanel')) $('speedCloseBtn').click();
  if (key !== 'audio' && shown('soundPanel')) $('soundCloseBtn').click();
  if (key === 'speed' && !shown('speedPanel') && !$('speedBtn').disabled) $('speedBtn').click();
  if (key === 'motion') for (const f of folds) if (f.props.length) f.setOpen(true);
  select(key);
}

// ---- 右下の「キーフレーム」: 右の欄のモーションを開く ----
$('ui2KeyBtn').addEventListener('click', () => {
  if (!$('work').classList.contains('props-open')) $('ui2EditBtn').click();
  $('ui2Tab-motion').click();
});

// ---- 毎フレーム: 名前、出た欄のタブへ移る、ひし形 ----
/** 欄が出たら、その欄のあるタブにする */
const FOLLOW = [['textPanel', 'video'], ['photoPanel', 'video'], ['lookPanel', 'video'], ['soundPanel', 'audio'], ['voicePanel', 'audio'], ['speedPanel', 'speed']];
let before = /** @type {Set<string>} */ (new Set()), selected = '';
/** 選んでいる物の名前と、選んだもの（変わったかを見る） */
function current() {
  const s = edit()?.session, t = s && targetOf();
  if (!s) return { id: '', name: '', sound: false };
  if (t) return { id: t.clip.id, name: t.name, sound: false };
  if (s.selectedTextId) return { id: s.selectedTextId, name: '文字', sound: false };
  if (s.selectedBgmId) return { id: s.selectedBgmId, name: 'BGM', sound: true };
  if (s.selectedVoiceId) return { id: s.selectedVoiceId, name: '声・効果音', sound: true };
  return { id: '', name: '', sound: false };
}
function tick() {
  requestAnimationFrame(tick);
  const now = current(), up = new Set(FOLLOW.map(x => x[0]).filter(shown));
  if (now.id !== selected) { selected = now.id; if (now.id) select(now.sound ? 'audio' : tab === 'audio' || tab === 'speed' ? tab : 'video'); }
  for (const [id, key] of FOLLOW) if (up.has(id) && !before.has(id)) select(key);
  if (tab === 'speed' && before.has('speedPanel') && !up.has('speedPanel') && !$('speedBtn').disabled) select('video');
  before = up;
  setText(name, now.name || '選んでいません');
  const t = edit() && targetOf();
  for (const f of folds) { const off = !(t && f.props.some(p => keyPoints(t.clip, p).length)); if (f.mark.hidden !== off) f.mark.hidden = off; }
  const noPreset = !(t || edit()?.session.selectedTextId);
  if (useBtn.disabled !== noPreset) useBtn.disabled = saveBtn.disabled = noPreset;
  if ($('ui2KeyBtn').disabled !== !t) $('ui2KeyBtn').disabled = !t;
  const why = tab === 'speed' && !up.has('speedPanel') ? '動画の場面を選ぶと、速さを変えられます。' : tab === 'motion' && !t ? '場面か写真を選ぶと、動きを付けられます。' : '';
  note.hidden = !why;
  setText(note, why);
}
select('video');
tick();
