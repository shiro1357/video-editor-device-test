// 「VOICEVOX」の欄の「立ち絵」と「表情（立ち絵）」（VS-85）。素材はこの端末の中（app/tachie/store.js。利用者が「そろえる」を使うと、自分のドライブにも置く）。
// 編集データの変更は COMMANDS_V5 の addCharacter・setCharacter・setVoiceGroup だけ（1 回の操作が「元に戻す」1 回）。表示は textContent だけ。
import { closeImages, createTachieRenderer, guessMapping, loadImages, originsOf, readTachiePack, addExpression, removeExpression, setSlot, setList, setExtra, setOffset, mappedFiles, TachieError } from '../tachie/index.js';
import { tachie, tachieStore } from '../tachie/shared.js';
import { TACHIE_SIDES } from '../project/tachie-setting.js';
import { isVoiceOf } from '../playback/tachie-list.js';
import { messageFor } from '../editor/messages.js';
import { createSlider } from './slider.js';
import { skippedList, unusableNote } from './tachie-skipped.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage?.get();
/** @param {string} tag @param {Record<string, any>} [props] @param {any[]} [children] */
function el(tag, props = {}, children = []) {
  const node = /** @type {any} */ (document.createElement(tag));
  for (const [k, v] of Object.entries(props)) if (k === 'text') node.textContent = v; else if (k === 'class') node.className = v; else node.setAttribute(k, v);
  node.append(...children);
  return node;
}
const button = (/** @type {string} */ id, /** @type {string} */ text) => el('button', { type: 'button', id, class: 'btn', text });
const chip = (/** @type {string} */ text, /** @type {boolean} */ on, /** @type {() => void} */ pick) => {
  const b = el('button', { type: 'button', class: 'btn tc-chip', text, 'aria-pressed': String(on) });
  b.addEventListener('click', pick);
  return b;
};
const chips = (/** @type {string} */ id) => el('div', { id, class: 'tc-chips' });

// ---------------------------------------------------------------- 編集データを読む

const projectOf = () => edit()?.session.project;
const characters = () => projectOf()?.characters || [];
const sequenceOf = (/** @type {any} */ p) => p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
/** 選んでいる声か字幕の、声の組。 */
function selectedGroup() {
  const e = edit();
  if (!e) return null;
  const s = e.session, voice = s.selectedVoice(), text = s.selectedText();
  if (!voice && !text) return null;
  return (sequenceOf(s.project).voiceGroups || []).find((/** @type {any} */ g) => (voice ? g.audioClipId === voice.id : g.textClipId === text.id)) || null;
}
/** その声のキャラクター（組の指定が無ければ、同じ声のもの）。 @param {any} group */
const characterOfGroup = group => characters().find((/** @type {any} */ c) => isVoiceOf(c, group)) || null;
/** これから作る声のキャラクター（名前が同じ → 同じ声）。 @param {string} speakerName @param {string|number} styleId */
export function characterForVoice(speakerName, styleId) {
  return characters().find((/** @type {any} */ c) => c.name === speakerName) || characters().find((/** @type {any} */ c) => c.voice?.engine === 'voicevox' && c.voice.speaker === String(styleId)) || null;
}
/** 立ち絵の表情の名前（ふだんが先頭）。 @param {any} character @returns {string[]} */
export const facesOf = character => character?.tachie?.mapping.expressions.map((/** @type {any} */ x) => x.name) || [];

// ---------------------------------------------------------------- 表情（声の欄の中）

/** これから作る声の表情（ふだんなら空） */
let nextFace = '';
/** 声の欄の、セリフの上に置くもの。 */
export const faceBox = el('div', { id: 'tcFaceBox', hidden: '' }, [el('p', { class: 'tc-label', text: '表情（立ち絵）' }), chips('tcFaces')]);
/** 声の欄が今えらんでいる声（話者の名前と番号）を返す。voicevox-panel.js が入れる @type {() => {speakerName: string, styleId: string}|null} */
let current = () => null;
/** @param {() => {speakerName: string, styleId: string}|null} fn */
export function setCurrentVoice(fn) { current = fn; }
/** つないでいるエンジンの話者 @type {() => {speakerName: string, styleId: number}[]} */
let engineVoices = () => [];
/** @param {() => any[]} fn */
export function setEngineVoices(fn) { engineVoices = fn; }
/** これから作る声に入れる、キャラと表情。 @param {string} speakerName @param {string} styleId */
export function faceFor(speakerName, styleId) {
  const c = characterForVoice(speakerName, styleId), faces = facesOf(c);
  return { ...(c ? { characterId: c.id } : {}), ...(nextFace && faces.includes(nextFace) && nextFace !== faces[0] ? { expression: nextFace } : {}) };
}

/** @param {string} name @param {any} input */
async function run(name, input) {
  const r = await v5().apply(name, input);
  if (!r.ok) say($('message').textContent || messageFor(r.code));
  return r.ok;
}

function drawFaces() {
  const group = selectedGroup();
  const c = group ? characterOfGroup(group) : (() => { const v = current(); return v ? characterForVoice(v.speakerName, v.styleId) : null; })();
  const faces = facesOf(c);
  faceBox.hidden = !faces.length;
  const now = group ? group.voice.expression || faces[0] : nextFace || faces[0];
  $('tcFaces')?.replaceChildren(...faces.map((n, i) => chip(n, n === now, () => {
    if (group) void run('setVoiceGroup', { groupId: group.id, voice: { expression: i ? n : null } });
    else { nextFace = i ? n : ''; drawnKey = ''; }
  })));
}

// ---------------------------------------------------------------- 立ち絵の欄

const who = el('select', { id: 'tcWho' });
const newName = el('input', { type: 'text', id: 'tcName', maxlength: '50', autocomplete: 'off', 'aria-label': '新しいキャラの名前' });
const nameField = el('label', { class: 'vv-field' }, [el('span', { text: '新しいキャラの名前' }), newName]);
const input = el('input', { type: 'file', id: 'tcInput', class: 'picker', accept: '.zip,.psd,application/zip,image/vnd.adobe.photoshop', tabindex: '-1', 'aria-hidden': 'true' });
const importBtn = button('tcImport', '立ち絵の素材を取り込む（PSD か、パーツ画像の ZIP）');
const message = el('p', { id: 'tcMessage', class: 'vv-status', role: 'status' });
const warn = el('p', { id: 'tcWarn', class: 'warn', hidden: '' });
const settings = el('div', { id: 'tcSettings', hidden: '' });
const showBox = chips('tcShow'), sideBox = chips('tcSide'), flagBox = chips('tcFlags');
const size = createSlider(document, { id: 'tcSize', label: '大きさ', unit: '%', min: 50, max: 200, step: 1, def: 100, onCommit: v => void change({ size: v / 100 }) });
const preview = el('canvas', { id: 'tcPreview', class: 'tc-preview', 'aria-label': '立ち絵の見本' });
const mouthBox = chips('tcMouth'), faceList = chips('tcPreviewFaces');
const mapBox = el('div', { id: 'tcMap' });
const details = el('details', { id: 'tcDetails' }, [el('summary', { text: 'パーツの割り当て' }), mapBox]);
const removeBtn = button('tcRemove', 'このキャラの立ち絵を外す');
const claimBtn = button('tcClaim', '選んでいる声を、このキャラの声にする');
settings.append(
  showBox, el('p', { class: 'tc-label', text: '立つ場所' }), sideBox, size.el, flagBox,
  preview, faceList, mouthBox, details, el('div', { class: 'row' }, [claimBtn, removeBtn])
);
$('tachieSlot').append(
  el('h3', { text: '立ち絵' }),
  el('p', { class: 'muted', text: '素材はこの端末に置きます。「保存したものをそろえる」を使うと、自分の Google ドライブにも送ります。素材の利用規約は、素材ごとに確かめてください。' }),
  el('label', { class: 'vv-field' }, [el('span', { text: 'キャラ' }), who]),
  nameField, el('div', { class: 'row' }, [importBtn]), input, message, warn, settings
);
const alerts = [el('p', { id: 'tcAlert', class: 'line warn', hidden: '' }), el('p', { id: 'tcExportWarn', class: 'warn', hidden: '' })];
document.querySelector('.ui2-toast')?.append(alerts[0]);
$('ex2Section')?.prepend(alerts[1]);

const say = (/** @type {string} */ t) => { message.textContent = t; };
const NEW = 'new';
/** 欄で選んでいるもの: キャラの id、'speaker:名前'、NEW */
let chosen = NEW;
const character = () => characters().find((/** @type {any} */ c) => c.id === chosen) || null;
function fillWho() {
  const list = characters();
  const speakers = [...new Set(engineVoices().map(v => v.speakerName))].filter(n => !list.some((/** @type {any} */ c) => c.name === n));
  const options = [...list.map((/** @type {any} */ c) => [c.id, c.name + (c.tachie ? '' : '（立ち絵なし）')]), ...speakers.map(n => ['speaker:' + n, n]), [NEW, '名前を書いて足す']];
  if (!options.some(o => o[0] === chosen)) chosen = list[0]?.id || NEW;
  who.replaceChildren(...options.map(([value, text]) => el('option', { value, text })));
  who.value = chosen;
  nameField.hidden = chosen !== NEW;
}
who.addEventListener('change', () => { chosen = who.value; drawnKey = ''; });

/** @param {Record<string, any>} patch */
async function change(patch) {
  const c = character();
  if (c?.tachie) await run('setCharacter', { characterId: c.id, tachie: { ...c.tachie, ...patch } });
}

const FAILURES = /** @type {Record<string, string>} */ ({
  PSD_BROKEN: 'PSD が壊れています。', PSD_UNSUPPORTED: 'この形の PSD は使えません。RGB・8 ビットの PSD（PSB ではないもの）にして保存し直してください。', PSD_TOO_LARGE: 'PSD が大きすぎます（100 MB まで）。',
  PSD_TOO_WIDE: 'PSD の絵が大きすぎます（縦・横とも 4096 画素まで）。小さくして保存し直してください。', PSD_NO_LAYERS: 'この PSD にはレイヤーがありません（1 枚にまとめてあります）。', PSD_TOO_MANY: 'PSD のレイヤーが多すぎます。',
  ZIP_NOT_ZIP: 'ZIP でも PSD でもありません。PSD か、パーツ画像（PNG）をまとめた ZIP を選んでください。', ZIP_ENCRYPTED: 'パスワード付きの ZIP は使えません。',
  ZIP_UNSUPPORTED: 'この形の ZIP は使えません。', ZIP_BROKEN: 'ZIP が壊れています。', ZIP_TOO_LARGE: 'ZIP が大きすぎます（100 MB まで）。', ZIP_TOO_MANY: 'ZIP の中のファイルが多すぎます。',
  PACK_EMPTY: '使える画像がありません。', PACK_TOO_LARGE: 'パーツ画像が大きすぎます。使う画像を減らしてください。', PACK_TOO_MANY: 'パーツ画像が多すぎます。', PACK_DECODE_FAILED: '画像を解読できません。', ZIP_NO_DECOMPRESSION: 'このブラウザーは ZIP を展開できません。'
});
const why = (/** @type {unknown} */ e) => (e instanceof TachieError && FAILURES[e.code] && FAILURES[e.code] + (e.details.name ? '（' + e.details.name + '）' : '') + (e.code === 'PACK_EMPTY' ? unusableNote(/** @type {any} */ (e.details.skipped)) : '')) || '素材を取り込めませんでした。端末の空きを確かめてください。';

importBtn.addEventListener('click', () => {
  if (!edit()) { say('先に、動画の場面を作ってください。'); return; }
  if (chosen === NEW && !newName.value.trim()) { say('先に、キャラの名前を書いてください。'); return; }
  input.click();
});
input.addEventListener('change', async () => {
  const file = input.files[0], target = chosen, e = edit();
  input.value = '';
  if (!file || !e) return;
  say('取り込んでいます…');
  let got;
  try { got = await tachieStore.add(file); } catch (err) { say(why(err)); return; }
  if (edit() !== e) { say('編集が替わったので、足していません。'); return; }
  const c = characters().find((/** @type {any} */ x) => x.id === target) || null, old = c?.tachie;
  const same = old?.packSha256 === got.sha256;
  const guessed = same ? null : guessMapping(got.pack);
  const t = {
    packSha256: got.sha256, packName: got.name, mapping: same ? old.mapping : /** @type {any} */ (guessed).mapping,
    show: old?.show || 'always', side: old?.side || TACHIE_SIDES[characters().filter((/** @type {any} */ x) => x.tachie).length % 2 ? 2 : 0], size: old?.size || 1, flip: old?.flip || false, lipSync: old ? old.lipSync : true
  };
  tachie.retry();
  if (c && same) { say('素材を取り込み直しました。'); e.engine.repaint(); drawnKey = ''; return; }
  let ok;
  if (c) ok = await run('setCharacter', { characterId: c.id, tachie: t });
  else {
    const speakerName = target.startsWith('speaker:') ? target.slice(8) : null, name = speakerName || newName.value.trim();
    const voice = speakerName && engineVoices().find(v => v.speakerName === speakerName);
    const id = 'character-' + crypto.randomUUID();
    ok = await run('addCharacter', { characterId: id, name, ...(voice ? { voice: { engine: 'voicevox', speaker: String(voice.styleId) } } : {}), tachie: t });
    if (ok) { chosen = id; newName.value = ''; }
  }
  if (!ok) return;
  const left = guessed?.unassigned.length || 0;
  say('取り込みました。' + (left ? '名前から決められなかった画像が ' + left + ' 枚あります。「パーツの割り当て」で選べます。' : '「パーツの割り当て」で確かめてください。') + (got.pack.canvas ? unusableNote(got.pack.skipped) : got.pack.skipped.length ? '（使わなかったファイル ' + got.pack.skipped.length + ' 個）' : ''));
  e.engine.repaint();
});
removeBtn.addEventListener('click', () => { const c = character(); if (c?.tachie) void run('setCharacter', { characterId: c.id, tachie: null }); });
claimBtn.addEventListener('click', () => {
  const c = character(), g = selectedGroup();
  if (c && g) void run('setVoiceGroup', { groupId: g.id, characterId: c.id }).then(ok => { if (ok) say('この声を「' + c.name + '」の声にしました。'); });
});

// ---------------------------------------------------------------- 素材と見本

/** 読んだ素材 @type {{sha: string, pack: any}|null} */ let loaded = null;
/** @type {Set<string>} */ const missing = new Set();
let previewFace = 0, previewMouth = /** @type {'closed'|'half'|'open'} */ ('closed');
/** @type {{key: string, images: Map<string, any>, renderer: any}|null} */ let look = null;
let generation = 0;

async function packOf(/** @type {string} */ sha) {
  if (loaded?.sha === sha) return loaded.pack;
  const b = await tachieStore.blob(sha);
  if (!b) return null;
  loaded = { sha, pack: await readTachiePack(b) };
  return loaded.pack;
}
function closeLook() { if (look) { look.renderer.close(); closeImages(look.images); look = null; } }

async function drawPreview() {
  const c = character(), t = c?.tachie, mine = ++generation;
  if (!t) { closeLook(); return; }
  try {
    const pack = await packOf(t.packSha256);
    if (mine !== generation) return;
    if (!pack) { closeLook(); preview.width = preview.height = 1; mapBox.replaceChildren(el('p', { class: 'warn', text: 'この端末に素材がありません。同じ素材（PSD・ZIP）をもう一度取り込んでください。' })); return; }
    const key = t.packSha256 + JSON.stringify(t.mapping);
    if (look?.key !== key) {
      let images;
      // 解読できない画像があっても、割り当ては直せるようにする
      try { images = await loadImages(pack, t.mapping); } catch (err) { if (mine === generation) { closeLook(); preview.width = preview.height = 1; drawMap(c, pack); } throw err; }
      if (mine !== generation) { closeImages(images); return; }
      closeLook();
      look = { key, images, renderer: createTachieRenderer({ mapping: t.mapping, images, origins: originsOf(pack, t.mapping) }) };
      drawMap(c, pack);
    }
    const e = t.mapping.expressions[Math.min(previewFace, t.mapping.expressions.length - 1)];
    const { width, height } = t.mapping.canvas, k = Math.min(1, 240 / width, 320 / height);
    preview.width = Math.max(1, Math.round(width * k)); preview.height = Math.max(1, Math.round(height * k));
    look.renderer.draw(preview.getContext('2d'), { expressionId: e.id, mouth: previewMouth, eyes: 'open' }, { scale: k, flipHorizontal: t.flip });
  } catch (err) { if (mine === generation) say(why(err)); }
}

/** 割り当ての一覧を作り直す。 @param {any} c @param {any} pack */
function drawMap(c, pack) {
  const t = c.tachie, m = t.mapping, psd = !!pack.canvas, names = psd ? [...pack.parts.keys()] : [...pack.parts.keys()].sort();
  // PSD は重なりの順が分かるので、選んだ画像をその順に並べる
  const inOrder = (/** @type {string[]} */ files) => (psd ? names.filter(n => files.includes(n)) : files);
  const set = (/** @type {() => any} */ make) => { let mapping; try { mapping = make(); } catch (err) { say(err instanceof TachieError ? '割り当てを変えられませんでした。' : why(err)); return; } void change({ mapping }); };
  const select = (/** @type {string} */ label, /** @type {string|null} */ value, /** @type {(v: string|null) => any} */ make) => {
    const s = el('select', { 'aria-label': label }, [el('option', { value: '', text: 'なし' }), ...names.map(n => el('option', { value: n, text: n }))]);
    s.value = value || '';
    s.addEventListener('change', () => set(() => make(s.value || null)));
    return el('label', { class: 'vv-field' }, [el('span', { text: label }), s]);
  };
  const list = (/** @type {string} */ title, /** @type {string[]} */ chosenFiles, /** @type {(files: string[]) => any} */ make) => el('fieldset', { class: 'tc-list' }, [el('legend', { text: title }), ...names.map(n => {
    const box = el('input', { type: 'checkbox' });
    box.checked = chosenFiles.includes(n);
    box.addEventListener('change', () => set(() => make(box.checked ? inOrder([...chosenFiles, n]) : chosenFiles.filter(x => x !== n))));
    return el('label', { class: 'tc-check' }, [box, el('span', { text: n })]);
  })]);
  const faces = m.expressions.map((/** @type {any} */ e, /** @type {number} */ i) => {
    const d = el('details', { class: 'tc-face' }, [el('summary', { text: '表情: ' + e.name }),
      select('眉', e.brows, v => setSlot(m, e.id, 'brows', null, v)),
      ...['open', 'half', 'closed'].map(s => select('目（' + { open: '開き', half: '半分', closed: '閉じ' }[/** @type {'open'} */ (s)] + '）', e.eyes[s], v => setSlot(m, e.id, 'eyes', /** @type {any} */ (s), v))),
      ...['closed', 'half', 'open'].map(s => select('口（' + { closed: '閉じ', half: '半開き', open: '開き' }[/** @type {'open'} */ (s)] + '）', e.mouth[s], v => setSlot(m, e.id, 'mouth', /** @type {any} */ (s), v))),
      list('この表情だけで重ねる部品（涙など）', e.extra, files => setExtra(m, e.id, files))]);
    if (i) { const del = button('tcDel-' + e.id, 'この表情を消す'); del.addEventListener('click', () => set(() => removeExpression(m, e.id))); d.append(del); }
    return d;
  });
  const faceName = el('input', { type: 'text', id: 'tcFaceName', maxlength: '50', autocomplete: 'off', 'aria-label': '新しい表情の名前' });
  const add = button('tcFaceAdd', '表情を足す');
  add.addEventListener('click', () => {
    const name = faceName.value.trim();
    if (!name || m.expressions.some((/** @type {any} */ e) => e.name === name)) { say('ほかと違う名前を書いてください。'); return; }
    let n = m.expressions.length;
    while (m.expressions.some((/** @type {any} */ e) => e.id === 'expression-' + n)) n++;
    set(() => addExpression(m, 'expression-' + n, name));
  });
  const used = mappedFiles(m);
  const part = el('select', { id: 'tcPart', 'aria-label': '位置を直す画像' }, used.map((/** @type {string} */ n) => el('option', { value: n, text: n })));
  const x = el('input', { type: 'number', id: 'tcX', step: '1', 'aria-label': '横の位置（画素）' }), y = el('input', { type: 'number', id: 'tcY', step: '1', 'aria-label': '縦の位置（画素）' });
  const showOffset = () => { const o = m.offsets[part.value] || { x: 0, y: 0 }; x.value = String(o.x); y.value = String(o.y); };
  part.addEventListener('change', showOffset); showOffset();
  for (const i of [x, y]) i.addEventListener('change', () => set(() => setOffset(m, part.value, { x: Math.round(Number(x.value) || 0), y: Math.round(Number(y.value) || 0) })));
  const open = new Set([...mapBox.querySelectorAll('details[open] > summary')].map(s => s.textContent));
  mapBox.replaceChildren(
    el('p', { class: 'muted', text: '素材: ' + t.packName }),
    ...skippedList(pack),
    list('体（下から順に重ねる）', m.body, files => setList(m, 'body', files)),
    list('手前（前髪など）', m.front, files => setList(m, 'front', files)),
    ...faces, faceName, add,
    el('p', { class: 'muted', text: psd ? '画像の位置は PSD のとおりです。ずらしたいときだけ、ここで直します。' : '切り抜かれた画像がずれるときは、ここで位置を直します。' }),
    el('label', { class: 'vv-field' }, [el('span', { text: '画像' }), part]), el('label', { class: 'vv-field' }, [el('span', { text: '横' }), x]), el('label', { class: 'vv-field' }, [el('span', { text: '縦' }), y])
  );
  for (const d of mapBox.querySelectorAll('details')) if (open.has(d.querySelector('summary')?.textContent || '')) d.open = true;
}

// ---------------------------------------------------------------- 表示

/** この端末に素材が無いキャラ。 */
async function checkMissing() {
  missing.clear();
  for (const c of characters()) if (c.tachie && c.tachie.show !== 'hidden' && !await tachieStore.has(c.tachie.packSha256).catch(() => false)) missing.add(c.name);
  const text = missing.size ? '立ち絵の素材がこの端末にありません: ' + [...missing].join('、') + '。「VOICEVOX」の「立ち絵」で同じ素材（PSD・ZIP）を取り込んでください（このままでは書き出せません）。' : '';
  for (const a of [warn, ...alerts]) { a.hidden = !text; a.textContent = text; }
}

let drawnKey = '';
window.addEventListener('library-synced', () => { tachie.retry(); drawnKey = ''; edit()?.engine.repaint(); });
function draw() {
  const group = selectedGroup(), v = current();
  const key = JSON.stringify([!!edit(), characters(), chosen, group?.id, group?.voice.expression, group?.characterId, v, nextFace, previewFace, previewMouth, engineVoices().length, message.textContent === '取り込んでいます…']);
  if (key === drawnKey) return;
  drawnKey = key;
  fillWho();
  const c = character(), t = c?.tachie;
  settings.hidden = !t;
  claimBtn.hidden = !(c && group && group.characterId !== c.id);
  drawFaces();
  void checkMissing();
  if (!t) { closeLook(); return; }
  showBox.replaceChildren(...[['always', 'いつも出す'], ['speaking', '話すときだけ'], ['hidden', '出さない']].map(([k, n]) => chip(n, t.show === k, () => void change({ show: k }))));
  sideBox.replaceChildren(...[['left', '左'], ['center', '中央'], ['right', '右']].map(([k, n]) => chip(n, t.side === k, () => void change({ side: k }))));
  flagBox.replaceChildren(chip('左右反転', t.flip, () => void change({ flip: !t.flip })), chip('口パク・まばたき', t.lipSync, () => void change({ lipSync: !t.lipSync })));
  size.drop(); size.set(Math.round(t.size * 100));
  faceList.replaceChildren(...t.mapping.expressions.map((/** @type {any} */ e, /** @type {number} */ i) => chip(e.name, i === previewFace, () => { previewFace = i; drawnKey = ''; })));
  mouthBox.replaceChildren(...[['closed', '口: 閉じ'], ['half', '半開き'], ['open', '開き']].map(([k, n]) => chip(n, previewMouth === k, () => { previewMouth = /** @type {any} */ (k); drawnKey = ''; })));
  void drawPreview();
}
function tick() { requestAnimationFrame(tick); draw(); }
tick();
