// 右の欄の「自分の設定」（VS-72）: 今の文字・映像の設定に名前を付けて保存し、一覧から当てる。ファイルへの書き出しと読み込み。表示は textContent だけ。
// 保存はこの端末の中だけ（app/presets）。当てるのは app/project/edit-v5.js の applyClipPreset を 1 回（「元に戻す」1 回）。
import { createPreset, createPresetStore, MAX_PRESET_FILE_BYTES, NAME_LIMIT, presetValuesFor } from '../presets/index.js';
import { createUserTextRenderer, sharedFontLibrary } from '../fonts/index.js';
import { composeKana, findMissingGlyphs } from '../overlay/glyphs.js';
import { userFontOf } from '../project/v5.js';
import { startJsonDownload } from '../preview/save-json.js';
import { selectedOverlayVideo } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage.get();
const store = createPresetStore();
const library = sharedFontLibrary();
const renderer = library ? createUserTextRenderer({ library, createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } }) : null;

const ITEMS = [['textStyle', '字体・大きさ・縁・影'], ['color', '色'], ['position', '位置'], ['scale', '拡大'], ['keyframes', '動き（キーフレーム）'], ['curves', '動きの進み方']];
const KINDS = { video: '映像', image: '写真・画像', text: '文字' };
const FAILS = { INPUT_INVALID: '名前を入れて、項目を選んでください。', STORE_FAILED: 'この端末に保存できませんでした。', PRESET_INVALID: 'この設定は形が違うので、使えません。' };
const READ_FAILS = { FILE_TOO_LARGE: 'ファイルが大きすぎます。', FILE_INVALID: 'ファイルを読めません。', FORMAT_UNKNOWN: '自分の設定のファイルではありません。', PRESET_INVALID: '形の違う設定が入っているので、何も足しませんでした。', STORE_FAILED: FAILS.STORE_FAILED };

/** @param {string} tag @param {Record<string, any>} [props] @param {(Node|string)[]} [children] */
const el = (tag, props = {}, children = []) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return /** @type {any} */ (e);
};

/** 右の欄が扱うもの: 選んでいる場面・重ねた写真・重ねた動画・文字。 @returns {any} */
function target() {
  const s = edit()?.session;
  return s ? s.selected() || s.selectedPhoto()?.clip || s.selectedText()?.clip || selectedOverlayVideo(s) : null;
}

// ---- 欄を作る ----
const name = el('input', { type: 'text', id: 'presetName', maxLength: NAME_LIMIT, placeholder: '名前', autocomplete: 'off' });
name.setAttribute('aria-label', '自分の設定の名前');
const boxes = ITEMS.map(([key, label]) => {
  const box = el('input', { type: 'checkbox', id: 'presetItem-' + key });
  return { key, box, label: el('label', { className: 'preset-check' }, [box, ' ' + label]) };
});
const saveBtn = el('button', { type: 'button', className: 'btn', id: 'presetSaveBtn', textContent: '今の設定を保存' });
const list = el('ul', { id: 'presetList', className: 'preset-list' });
const exportBtn = el('button', { type: 'button', className: 'btn', id: 'presetExportBtn', textContent: 'ファイルに書き出す' });
const importBtn = el('button', { type: 'button', className: 'btn', id: 'presetImportBtn', textContent: 'ファイルから読み込む' });
const input = el('input', { type: 'file', id: 'presetInput', className: 'picker', accept: 'application/json,.json', tabIndex: -1 });
input.setAttribute('aria-hidden', 'true');
const status = el('p', { id: 'presetStatus', className: 'state' });
status.setAttribute('role', 'status');
const panel = el('div', { id: 'presetPanel', className: 'text-panel preset-panel', hidden: true }, [
  el('strong', { textContent: '自分の設定' }),
  name, el('div', { className: 'preset-items' }, boxes.map(b => b.label)), el('div', { className: 'bx-buttons' }, [saveBtn]),
  list, el('div', { className: 'bx-buttons' }, [exportBtn, importBtn]), input, status
]);
panel.setAttribute('role', 'group');
panel.setAttribute('aria-label', '自分の設定');
$('presetSlot').append(panel);

// ---- 一覧 ----
/** @type {any[]} */ let presets = [];
/** もう一度押すと消す設定 */ let confirming = '';
let drawnKey = '';
async function reload() {
  try { presets = await store.list(); } catch (_) { status.textContent = FAILS.STORE_FAILED; }
  drawnKey = '';
}
/** @param {any} clip */
function drawList(clip) {
  list.replaceChildren(...presets.map(p => {
    const apply = el('button', { type: 'button', className: 'btn preset-apply', textContent: '適用', disabled: !clip || clip.kind !== p.kind });
    const del = el('button', { type: 'button', className: 'btn preset-del', textContent: confirming === p.id ? 'もう一度押して消す' : '消す' });
    apply.addEventListener('click', () => void use(p));
    del.addEventListener('click', async () => {
      if (confirming !== p.id) { confirming = p.id; drawnKey = ''; return; }
      confirming = '';
      const r = await store.remove(p.id);
      if (!r.ok) status.textContent = FAILS.STORE_FAILED;
      await reload();
    });
    const li = el('li', {}, [el('span', { className: 'preset-name', textContent: p.name + '（' + KINDS[/** @type {'text'} */ (p.kind)] + '）' }), apply, del]);
    li.dataset.id = p.id;
    return li;
  }));
}

saveBtn.addEventListener('click', async () => {
  const e = edit(), clip = target();
  if (!clip) return;
  const items = boxes.filter(b => b.box.checked && !b.label.hidden).map(b => b.key);
  const made = createPreset({ clip, items, name: name.value, id: crypto.randomUUID(), now: Date.now(), fonts: e.session.project.fonts || [] });
  if (!made.ok) { status.textContent = made.code === 'NOTHING_TO_SAVE' ? '「' + ITEMS.find(i => i[0] === made.item)?.[1] + '」に当たる設定がありません。チェックを外してください。' : FAILS.INPUT_INVALID; return; }
  const r = await store.save(made.preset);
  status.textContent = r.ok ? '保存しました: ' + made.preset.name : FAILS.STORE_FAILED;
  if (r.ok) name.value = '';
  await reload();
});

/** 当てる前に、フォントと字を確かめる。だめなら何も変えない。 @param {any} preset */
async function use(preset) {
  const e = edit(), clip = target();
  if (!clip) return;
  const r = presetValuesFor(preset, clip);
  if (!r.ok) { status.textContent = r.code === 'KIND_MISMATCH' ? '種類が違うので、適用できません。' : r.code === 'NOTHING_TO_APPLY' ? '適用する値がありません。' : FAILS.PRESET_INVALID; return; }
  for (const f of r.fonts) {
    const got = library ? await library.load(f.sha256) : { ok: false };
    if (!got.ok) { status.textContent = 'フォント「' + f.displayName + '」はこの端末にありません。適用しませんでした。'; return; }
  }
  if (r.patch.style) {
    const style = { ...clip.style, ...r.patch.style }, sha = userFontOf(style), text = composeKana(clip.text);
    if (sha !== null && !(library && (await library.load(sha)).ok)) { status.textContent = 'この文字のフォントがこの端末にありません。適用しませんでした。'; return; }
    const chars = sha === null ? findMissingGlyphs(text) : renderer.missing(sha, text) || [];
    if (chars.length) { status.textContent = 'フォントに無い字があるので、適用しませんでした: ' + chars.slice(0, 10).join(' '); return; }
  }
  if (edit() !== e || target()?.id !== clip.id) return;
  const done = await v5().apply('applyClipPreset', { clipId: clip.id, patch: r.patch, fonts: r.fonts });
  status.textContent = done.ok ? '適用しました: ' + preset.name : '';
}

exportBtn.addEventListener('click', async () => {
  if (!presets.length) { status.textContent = '書き出す設定がありません。'; return; }
  let text;
  try { text = await store.exportText(); } catch (_) { status.textContent = FAILS.STORE_FAILED; return; }
  startJsonDownload({
    text, filename: 'presets.json',
    resources: /** @type {any} */ ({ createObjectURL: (/** @type {Blob} */ b) => URL.createObjectURL(b), revokeObjectURL: (/** @type {string} */ u) => URL.revokeObjectURL(u), setTimeout: (/** @type {any} */ f, /** @type {number} */ ms) => setTimeout(f, ms) }),
    createAnchor: ({ url, filename }) => { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); }
  });
  status.textContent = '書き出しました（フォントのファイルは入っていません）。';
});
importBtn.addEventListener('click', () => input.click());
input.addEventListener('change', async () => {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > MAX_PRESET_FILE_BYTES) { status.textContent = READ_FAILS.FILE_TOO_LARGE; return; }
  const r = await store.importText(await file.text());
  status.textContent = r.ok ? '読み込みました（足した ' + r.added + ' 件、同じ中身で飛ばした ' + r.skipped + ' 件）。' : READ_FAILS[/** @type {'FILE_INVALID'} */ (r.code)];
  await reload();
});

function tick() {
  requestAnimationFrame(tick);
  const e = edit();
  if (panel.hidden !== !e) panel.hidden = !e;
  if (!e) return;
  const clip = target(), kind = clip ? clip.kind : '';
  const key = [clip?.id, kind, confirming, presets.length].join('/');
  if (key === drawnKey) return;
  const changedKind = panel.dataset.kind !== kind;
  drawnKey = key; panel.dataset.kind = kind;
  for (const b of boxes) {
    b.label.hidden = b.key === 'textStyle' && kind !== 'text';
    if (changedKind) b.box.checked = b.key === 'color' || (b.key === 'textStyle' && kind === 'text');
  }
  saveBtn.disabled = !clip;
  drawList(clip);
}
void reload();
window.addEventListener('library-synced', () => void reload());
tick();
