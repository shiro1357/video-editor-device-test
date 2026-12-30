// 「リンク／解除」と「クリップ保存」、「メディア」の「保存したクリップ」（VS-81）。編集は COMMANDS_V5 の命令 1 つ（「元に戻す」1 回）。表示は textContent だけ。
import { copyClips, frameToUs } from '../edit-core/index.js';
import { compoundsOf } from '../project/index.js';
import { codeOf, messageFor } from '../editor/messages.js';
import { adaptBoard, readSaved, writeSaved } from './clip-store.js';
import { blockedReason } from './dry-run.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
const make = (/** @type {string} */ tag, /** @type {string} */ className, /** @type {string} */ text = '') => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return /** @type {any} */ (e);
};
const button = (/** @type {string} */ text, /** @type {() => void} */ fn) => { const b = make('button', 'btn', text); b.type = 'button'; b.addEventListener('click', fn); return b; };
const say = (/** @type {string} */ t) => w.__editorTracks.say(t);
/** 選んでいる物（まとめて選んでいれば全部）。 */
const picked = () => {
  const multi = w.__multi.ids(), s = edit()?.session;
  if (multi.length || !s) return multi;
  const one = s.selectedId || s.selectedPhotoId || s.selectedTextId || s.selectedBgmId || s.selectedVoiceId || w.__ui2Tracks?.videoSel();
  return one ? [one] : [];
};

// ---- リンク／解除 ----
/** 今の選びで、押すと何をするか。 @returns {{label: string, name: 'linkClips'|'unlinkClips', input: any}|null} */
function linkAction() {
  const e = edit(), ids = picked();
  if (!e || !ids.length || e.session.project.schemaVersion === undefined) return null;
  const q = e.session.project.sequences.find((/** @type {any} */ x) => x.id === e.session.project.activeSequenceId);
  const all = [...q.videoTracks, ...q.audioTracks, ...(q.textTracks || [])].flatMap((/** @type {any} */ t) => t.clips);
  const found = ids.map((/** @type {string} */ id) => all.find((/** @type {any} */ c) => c.id === id)).filter(Boolean);
  if (found.length === 2 && found.some((/** @type {any} */ c) => c.kind === 'video') && found.some((/** @type {any} */ c) => c.kind === 'audio') && found.every((/** @type {any} */ c) => c.linkedGroupId === undefined)) return { label: 'リンク', name: 'linkClips', input: { clipIds: ids } };
  const grouped = found.find((/** @type {any} */ c) => (q.voiceGroups || []).some((/** @type {any} */ g) => g.textClipId === c.id || g.audioClipId === c.id));
  const one = grouped || (found.length === 1 ? found[0] : null);
  // 番号 1 の編集では、動画の場面はいつも音とリンクしている
  const linked = one && (one.linkedGroupId !== undefined || !!grouped || (e.session.project.schemaVersion === 1 && one.kind === 'video' && e.session.project.assets.some((/** @type {any} */ a) => a.id === one.assetId && a.kind === 'video')));
  return linked ? { label: 'リンク解除', name: 'unlinkClips', input: { clipId: one.id } } : null;
}
let linking = false;
$('ui2Link').addEventListener('click', async () => {
  const act = linkAction();
  if (!act || linking) return;
  linking = true;
  try {
    const why = await blockedReason(act.name, act.input);
    if (why) { say(why); return; }
    const r = await w.__editorV5.apply(act.name, act.input);
    if (r.ok) { w.__multi.clear(); say(act.name === 'linkClips' ? '映像と音をリンクしました。' : 'リンクを解除しました。'); }
  } finally { linking = false; }
});

// ---- コンパウンド（まとめる／解除） ----
/** 選んでいる物で、押すと何をするか。 @returns {{label: string, name: 'makeCompound'|'breakCompound', input: any}|null} */
function compoundAction() {
  const e = edit(), ids = picked();
  if (!e || !ids.length) return null;
  const q = e.session.project.sequences.find((/** @type {any} */ x) => x.id === e.session.project.activeSequenceId);
  const whole = compoundsOf(q).find(g => ids.every((/** @type {string} */ id) => g.clipIds.includes(id)) && g.clipIds.every(id => ids.includes(id)));
  if (whole) return { label: 'コンパウンド解除', name: 'breakCompound', input: { clipId: ids[0] } };
  return ids.length > 1 ? { label: 'コンパウンド', name: 'makeCompound', input: { clipIds: ids } } : null;
}
let grouping = false;
$('ui2Compound').addEventListener('click', async () => {
  const act = compoundAction();
  if (!act || grouping) return;
  grouping = true;
  try {
    const why = await blockedReason(act.name, act.input);
    if (why) { say(why); return; }
    const r = await w.__editorV5.apply(act.name, act.input);
    if (!r.ok) return;
    if (act.name === 'makeCompound') { w.__multi.set(r.result.clipIds); say('コンパウンドにしました。どれか 1 つを選ぶと、まとめて選ばれます。'); }
    else say('コンパウンドを解除しました。');
  } finally { grouping = false; }
});

// ---- クリップ保存 ----
const dialog = make('div', 'cs-dialog'), card = make('div', 'cs-card'), name = make('input', ''), row = make('div', 'row');
dialog.id = 'csDialog'; dialog.hidden = true; dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', 'クリップ保存');
name.id = 'csName'; name.type = 'text'; name.maxLength = 60; name.setAttribute('aria-label', 'クリップの名前');
let pending = /** @type {any} */ (null);
const ok = button('保存', () => {
  if (!pending) return;
  const label = name.value.trim() || name.placeholder, list = readSaved(window.localStorage);
  if (!writeSaved(window.localStorage, [...list, { id: 'saved-' + crypto.randomUUID(), name: label, board: pending }])) { say('この端末に保存できませんでした（空きが足りない可能性があります）。'); return; }
  close();
  drawList();
  say('クリップを保存しました。「メディア」の「保存したクリップ」から足せます。');
});
ok.classList.add('main'); ok.id = 'csSave';
const cancel = button('やめる', () => close());
cancel.id = 'csCancel';
const close = () => { pending = null; dialog.hidden = true; };
row.append(ok, cancel);
card.append(make('strong', '', 'クリップ保存'), name, row);
dialog.append(card);
document.body.append(dialog);
name.addEventListener('keydown', (/** @type {KeyboardEvent} */ ev) => { if (ev.key === 'Enter' && !ev.isComposing) ok.click(); if (ev.key === 'Escape') close(); ev.stopPropagation(); });
$('ui2ClipSave').addEventListener('click', async () => {
  const e = edit(), ids = picked();
  if (!e || !ids.length) return;
  const info = e.session.project.schemaVersion === 1 ? await w.__editorV5.audioInfo() : null;
  if (edit() !== e || info === undefined) return;
  try { pending = copyClips(e.session.project, { clipIds: ids, ...(info ? { migration: { audioStreamsByAsset: info } } : {}) }); } catch (err) { say(messageFor(codeOf(err))); return; }
  name.value = '';
  name.placeholder = 'クリップ ' + (readSaved(window.localStorage).length + 1);
  dialog.hidden = false;
  name.focus();
});

// ---- 保存したクリップ（メディアの欄） ----
const box = make('div', ''), list = make('ul', 'cs-list'), note = make('p', 'muted', 'まだありません。下の列の「クリップ保存」で残せます。');
box.id = 'csBox'; list.id = 'csList';
box.append(make('h2', '', '保存したクリップ'), note, list);
document.querySelector('section[data-view="media"]')?.append(box);
let adding = false;
/** @param {import('./clip-store.js').Saved} saved */
async function add(saved) {
  const e = edit();
  if (!e) { say('先に動画を選んで、編集を始めてください。'); return; }
  if (adding) return;
  adding = true;
  try {
    const made = adaptBoard(saved.board, e.session.project, () => 'asset-' + crypto.randomUUID());
    const missing = await w.__editorClips.openAssets(made.open);
    if (missing === null) { say('今はほかの処理の途中です。少し待ってから、もう一度押してください。'); return; }
    if (missing.length) { say('「' + saved.name + '」は足せません。素材がこの端末の素材一覧にありません（' + missing.join('、') + '）。同じファイルを「動画を取り込む」などで入れ直してください。'); return; }
    if (edit() !== e) return;
    const input = { clipboard: made.board, atUs: frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate) };
    const why = await blockedReason('pasteClips', input);
    if (why) { say(why); return; }
    const r = await w.__editorV5.apply('pasteClips', input);
    if (r.ok) say('「' + saved.name + '」を再生位置に足しました。');
  } catch (err) { say(messageFor(codeOf(err))); } finally { adding = false; }
}
function drawList() {
  const saved = readSaved(window.localStorage);
  note.hidden = saved.length > 0;
  list.replaceChildren(...saved.map(x => {
    const li = make('li', ''), use = button('足す', () => { void add(x); });
    // 消すのは 2 回押し
    const del = button('消す', () => {
      if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'もう一度で消す'; return; }
      writeSaved(window.localStorage, readSaved(window.localStorage).filter(y => y.id !== x.id));
      drawList();
    });
    use.dataset.act = 'add'; del.dataset.act = 'delete';
    li.append(make('span', '', x.name), use, del);
    return li;
  }));
}
drawList();
window.addEventListener('library-synced', drawList);

// ---- 毎フレーム: 押せるかどうか ----
function tick() {
  requestAnimationFrame(tick);
  const act = linkAction(), link = $('ui2Link'), label = act ? act.label : 'リンク';
  if (link.textContent !== label) link.textContent = label;
  if (link.disabled !== !act) link.disabled = !act;
  const comp = compoundAction(), cb = $('ui2Compound'), text = comp ? comp.label : 'コンパウンド';
  if (cb.dataset.text !== text) { cb.dataset.text = text; cb.replaceChildren(...(text === 'コンパウンド解除' ? [make('span', '', 'コンパウンド'), make('br', ''), make('span', '', '解除')] : [make('span', '', text)])); }
  if (cb.disabled !== !comp) cb.disabled = !comp;
  const none = !picked().length;
  if ($('ui2ClipSave').disabled !== none) $('ui2ClipSave').disabled = none;
}
tick();
