// テキストの欄の「フォント」（VS-72）: 端末のフォント（TTF・OTF・WOFF・WOFF2）を取り込んで、選んでいる文字に使う。表示は textContent だけ。
// フォント本体は端末の中（app/fonts。利用者が「そろえる」を使うと、自分のドライブにも置く）。編集データには、中身の SHA-256 と表示名だけを入れる（app/project/edit-v5.js の setTextFont。「元に戻す」1 回）。
// 端末に無い・そのフォントに無い字があるときは知らせて、書き出しは始めない。別の字体で代わりにはしない。
import { createUserTextRenderer, sharedFontLibrary } from '../fonts/index.js';
import { composeKana, findMissingGlyphs } from '../overlay/glyphs.js';
import { FONT_FAMILY, FONT_ID } from '../overlay/constants.js';
import { card, cardRow } from './cards.js';
import { userFontOf } from '../project/v5.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage.get();
const library = sharedFontLibrary();
const renderer = library ? createUserTextRenderer({ library, createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } }) : null;

/** @param {string} tag @param {Record<string, any>} [props] @param {(Node|string)[]} [children] */
const el = (tag, props = {}, children = []) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return /** @type {any} */ (e);
};
const listed = (/** @type {string[]} */ chars) => chars.slice(0, 10).map(c => '「' + c + '」').join('') + (chars.length > 10 ? ' ほか' : '');
const nameOf = (/** @type {string} */ sha) => (edit()?.session.project.fonts || []).find((/** @type {any} */ f) => f.sha256 === sha)?.displayName || infos.find(f => f.sha256 === sha)?.displayName || sha.slice(0, 8);

// ---- 欄を作る ----
const input = el('input', { type: 'file', id: 'fontInput', className: 'picker', accept: '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2', tabIndex: -1 });
input.setAttribute('aria-hidden', 'true');
const importBtn = el('button', { type: 'button', className: 'btn', id: 'fontImportBtn', textContent: 'フォントを取り込む' });
const status = el('p', { id: 'fontStatus', className: 'state' });
status.setAttribute('role', 'status');
const list = el('div', { id: 'fontList', className: 'font-list' });
const warn = el('p', { id: 'fontWarn', className: 'warn', hidden: true });
$('fontSlot').append(
  el('h3', { textContent: 'フォント' }),
  el('p', { className: 'muted', textContent: '文字の帯で文字を選んでから、下の名前を押します。フォントはこの端末に置きます。「保存したものをそろえる」を使うと、自分の Google ドライブにも送ります。' }),
  el('div', { className: 'row' }, [importBtn]), input, status, warn, list
);
/** 右の欄の「フォント」に出すカード（VS-97）。並びは左の一覧と同じで、押すと同じ命令を呼ぶ。置き場は props-panel.js が決める。 */
const fontCards = el('div', { id: 'fontCards' }), fontNote = el('p', { className: 'state' });
fontNote.setAttribute('role', 'status');
new MutationObserver(() => { fontNote.textContent = status.textContent; }).observe(status, { childList: true });
document.body.append(fontCards); // props-panel.js が右の欄へ移す
/** 画面の上と、書き出しの欄にも同じ知らせを出す。 */
const alerts = [el('p', { id: 'fontAlert', className: 'line warn', hidden: true }), el('p', { id: 'fontExportWarn', className: 'warn', hidden: true })];
document.querySelector('.ui2-toast')?.append(alerts[0]);
$('ex2Section')?.prepend(alerts[1]); // 書き出し画面（VS-70）

// ---- 一覧 ----
/** @type {{sha256: string, displayName: string}[]} */ let infos = [];
/** 描けない理由（編集データの文字の分） @type {string[]} */ let problems = [];
let drawnKey = '';
async function reload() {
  if (!library) return;
  try { infos = await library.list(); } catch (_) { status.textContent = 'この端末のフォントの置き場を読めません。'; }
  drawnKey = '';
}
const texts = () => (edit()?.session.project.sequences || []).flatMap((/** @type {any} */ s) => s.textTracks || []).flatMap((/** @type {any} */ t) => t.clips);
function drawList() {
  const clip = edit()?.session.selectedText()?.clip, used = clip ? clip.style.fontId : null;
  const rows = [{ id: FONT_ID, label: '同梱の字体（Noto Sans JP 太字）' }, ...infos.map(f => ({ id: library.fontId(f.sha256), label: f.displayName }))];
  // この編集が使っていて、端末に無いもの
  const absent = (edit()?.session.project.fonts || []).filter((/** @type {any} */ f) => !infos.some(x => x.sha256 === f.sha256));
  list.replaceChildren(...rows.map(r => {
    const b = el('button', { type: 'button', className: 'btn font-item', textContent: r.label, disabled: !clip });
    b.dataset.font = r.id;
    b.setAttribute('aria-pressed', String(used === r.id));
    b.addEventListener('click', () => void choose(r.id));
    return b;
  }), ...absent.map((/** @type {any} */ f) => el('button', { type: 'button', className: 'btn font-item', textContent: '（この端末に無い）' + f.displayName, disabled: true })));
  drawCards(rows, used, !clip);
}

/** 字体の名前（CSS）。取り込んだフォントは、読み込んでから使う。 @param {string} id */
function familyFor(id) {
  if (id === FONT_ID) return '"' + FONT_FAMILY + '", sans-serif';
  const sha = userFontOf({ fontId: id });
  if (!library || sha === null) return 'sans-serif';
  void library.load(sha);
  return '"next-user-' + sha + '", sans-serif';
}
/** @param {{id: string, label: string}[]} rows @param {string|null} used @param {boolean} off */
function drawCards(rows, used, off) {
  const cards = rows.map(r => {
    const b = card(document, 'fontCard-' + r.id.replace(/[^A-Za-z0-9-]/g, '-'), r.id === FONT_ID ? 'ゴシック' : r.label, { text: 'あア', font: familyFor(r.id) }, () => void choose(r.id));
    b.dataset.card = r.id;
    b.setAttribute('aria-pressed', String(used === r.id));
    b.disabled = off;
    return b;
  });
  const add = card(document, 'fontCardAdd', '＋フォントを追加', { icon: 'plus' }, () => input.click());
  add.disabled = !library;
  add.removeAttribute('aria-pressed');
  fontCards.replaceChildren(cardRow(document, 'フォント', [...cards, add]), fontNote);
}

/** 選んでいる文字に、このフォントを使う。そのフォントに無い字があれば、変えずに知らせる。 @param {string} fontId */
async function choose(fontId) {
  const e = edit(), t = e?.session.selectedText();
  if (!t) return;
  const sha = userFontOf({ fontId }), text = composeKana(t.clip.text);
  if (sha === null) {
    const chars = findMissingGlyphs(text);
    if (chars.length) { status.textContent = '同梱の字体に無い字があるので、変えませんでした: ' + listed(chars); return; }
  } else {
    const r = await library.load(sha);
    if (!r.ok) { status.textContent = 'フォントを読めないので、変えませんでした: ' + r.reason; return; }
    const chars = renderer.missing(sha, text) || [];
    if (chars.length) { status.textContent = 'このフォントに無い字があるので、変えませんでした: ' + listed(chars); return; }
  }
  if (edit() !== e || e.session.selectedText()?.id !== t.id) return;
  status.textContent = '';
  if (t.clip.style.fontId !== fontId) await v5().apply('setTextFont', { clipId: t.id, fontId, ...(sha === null ? {} : { displayName: nameOf(sha) }) });
}

importBtn.addEventListener('click', () => input.click());
input.addEventListener('change', async () => {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (!library) { status.textContent = 'このブラウザーでは、フォントを取り込めません。'; return; }
  status.textContent = '取り込んでいます…';
  const r = await library.add(file);
  if (!r.ok) { status.textContent = '取り込めませんでした: ' + r.reason; return; }
  await library.load(r.font.sha256);
  await reload();
  status.textContent = (r.already ? 'もう取り込んであります: ' : '取り込みました: ') + r.font.displayName;
  checked = null; // 足りなかったフォントなら、描き直す
});
if (!library) importBtn.disabled = true;

// ---- 描けるかを調べる（編集が変わったとき） ----
/** 調べた編集データ @type {any} */ let checked = null;
let checking = false;
async function check() {
  const e = edit(), project = e ? e.session.project : null;
  if (checking || project === checked) return;
  checking = true;
  try {
    /** @type {string[]} */ const found = [];
    let used = false;
    for (const c of texts()) {
      const sha = userFontOf(c.style);
      if (sha === null) continue;
      used = true;
      const r = library ? await library.load(sha) : { ok: false };
      if (!r.ok) found.push('フォント「' + nameOf(sha) + '」はこの端末にありません。同じファイルを取り込んでください。');
      else {
        const chars = renderer.missing(sha, composeKana(c.text)) || [];
        if (chars.length) found.push('フォント「' + nameOf(sha) + '」に無い字があります: ' + listed(chars));
      }
    }
    if (edit() !== e || (e && e.session.project !== project)) return; // 次の回で、もう一度調べる
    checked = project; problems = [...new Set(found)]; drawnKey = '';
    if (e && used) e.engine.repaint(); // フォントを読み終わったので、今の絵に文字を描き直す
  } finally { checking = false; }
}

// 無いフォントがあるまま書き出しを始めない（前に書き出した動画も消さない）
document.addEventListener('click', ev => {
  if (!problems.length || !(ev.target instanceof Element) || !ev.target.closest('#ex2Go')) return;
  if ($('ex2Kind-audio').getAttribute('aria-pressed') === 'true') return; // 音だけの書き出しには、文字が出ない
  ev.preventDefault(); ev.stopPropagation();
  $('ex2Status').textContent = '書き出しを始めませんでした。' + problems.join(' ');
  $('ex2Status').scrollIntoView({ block: 'nearest' });
}, true);

function tick() {
  requestAnimationFrame(tick);
  void check();
  const e = edit(), sel = e?.session.selectedText();
  const key = [!!e, sel?.id, sel?.clip.style.fontId, e?.session.project.fonts?.length, infos.length, problems.join('|')].join('/');
  if (key === drawnKey) return;
  drawnKey = key;
  drawList();
  const text = e ? problems.join(' ') : '';
  for (const a of [warn, ...alerts]) { a.hidden = !text; a.textContent = text ? text + '（このままでは書き出せません）' : ''; }
}
void reload();
window.addEventListener('library-synced', () => { checked = null; void reload(); });
tick();
