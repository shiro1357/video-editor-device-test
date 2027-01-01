// プロジェクトの一覧の画面（見本の Home / HomeNew）。「一覧へ戻る」で出る欄（#below の list）を、画面いっぱいの並びにする見せ方だけ。
// 開く・名前・写し・消すは、editor/library-panel.js が作ったボタンをそのまま押す。表示は textContent だけ。大きさ・言葉は実験的な初期値。
// 絵（サムネイル）は、編集を開いている間に一覧を出した時のプレビューを小さくして、この端末の中（localStorage）にだけ覚える。
import { homeDateText, lengthText } from './home-text.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const make = (/** @type {string} */ tag, /** @type {string} */ cls = '', /** @type {string} */ text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return /** @type {any} */ (e); };
const button = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ cls = '') => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.id = id; return b; };
const below = $('below'), list = $('libraryList');
const THUMB = 'home-thumb:', W = 320, H = 180;
/** 絵を押されて、開くのを待っている編集の鍵 @type {string|null} */ let wanted = null;
/** 「…」を開いている編集の鍵 */ const opened = new Set();

// ---- 上の行 ----
const head = make('div', 'home-head');
const back = button('homeBack', '編集に戻る');
const drive = button('homeDrive', 'ドライブから開く');
const manage = button('homeManage', 'ドライブの管理');
head.append(make('h1', 'home-title', 'プロジェクト'), back, $('openFileBtn'), drive, manage, $('fileConfirm'));
const side = make('aside', 'home-new');
side.id = 'homeNew'; side.hidden = true; side.setAttribute('aria-label', '新規プロジェクト');
below.append(head, side);
// project-panel.js が作る「＋ 新規プロジェクト」を、上の行へ移す
const newBtn = $('pjNewBtn');
if (newBtn) head.append(newBtn);
back.addEventListener('click', () => $('ui2DrawerClose').click());
drive.addEventListener('click', () => /** @type {any} */ (document.querySelector('[data-open="drive"]') || $('ui2Drive')).click());

/** ドライブの画面を開いたときの、開いていた編集の目印 @type {any} */ let managedMark = null;
manage.addEventListener('click', () => {
  managedMark = current()?.mark || null;
  below.dispatchEvent(new CustomEvent('drive-from-home'));
  $('driveManager')?.scrollIntoView({ block: 'start' });
});

// ---- 絵 ----
function capture() {
  const session = /** @type {any} */ (window).__editorPage?.get()?.session, screen = $('screen');
  if (!session || !screen.width || !screen.height) return;
  const c = make('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), k = Math.min(W / screen.width, H / screen.height);
  const w = screen.width * k, h = screen.height * k;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.drawImage(screen, (W - w) / 2, (H - h) / 2, w, h);
  try { localStorage.setItem(THUMB + session.project.projectId, c.toDataURL('image/jpeg', 0.7).split(',')[1]); } catch (_) { /* 覚えられなければ、絵なしで出す */ }
}
/** data: の画像は CSP で出せないので、canvas に描く。 @param {any} canvas @param {string} id */
async function paint(canvas, id) {
  let text = null;
  try { text = localStorage.getItem(THUMB + id); } catch (_) { /* 読めなければ、絵なし */ }
  if (!text) return;
  try {
    const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    canvas.getContext('2d').drawImage(image, 0, 0, W, H);
    canvas.classList.add('has-picture');
    image.close();
  } catch (_) { /* 壊れた控えは使わない */ }
}

// ---- 1 本ずつ ----
function decorate() {
  for (const li of list.querySelectorAll('.library-item:not([data-home])')) {
    li.dataset.home = '';
    const { key, projectId, durationUs, savedAt } = li.dataset;
    const name = li.querySelector('.library-name').textContent;
    const card = button('', '', 'home-thumb');
    card.removeAttribute('id');
    card.setAttribute('aria-label', name + 'を開く');
    const canvas = make('canvas'); canvas.width = W; canvas.height = H;
    card.append(canvas);
    void paint(canvas, projectId || '');
    card.addEventListener('click', () => {
      // 起動してすぐは、前の編集を読み込んでいる途中のことがある。終わってから開く（下の tick）
      wanted = key; li.classList.add('home-waiting');
    });
    const more = button('', '…', 'home-more');
    more.removeAttribute('id');
    more.setAttribute('aria-label', name + 'の名前変更・複製・削除');
    const show = () => { li.classList.toggle('home-open', opened.has(key)); more.setAttribute('aria-expanded', String(opened.has(key))); };
    more.addEventListener('click', () => { if (!opened.delete(key)) opened.add(key); show(); });
    show();
    li.prepend(card);
    li.querySelector('.library-head').append(more);
    if (durationUs && savedAt) li.querySelector('.library-head').after(make('p', 'home-meta', lengthText(Number(durationUs)) + '　' + homeDateText(savedAt, new Date())));
    if (li.querySelector('.library-open') === null && li.querySelector('.library-badge')) card.setAttribute('aria-label', name + 'の編集に戻る');
  }
}
new MutationObserver(decorate).observe(list, { childList: true });
decorate();

// ---- 出し入れ ----
const editor = () => /** @type {any} */ (window).__editorPage;
const current = () => editor()?.get() || null;
const closeHome = () => { if (below.dataset.view === 'list') $('ui2DrawerClose').click(); };
// 編集の画面からホームへ出たら、再生を止め、編集中の知らせを残さない（ホームでの操作の知らせは、このあと出る）
new MutationObserver((/** @type {any} */ changes) => {
  if (below.dataset.view === 'list' && changes[0].oldValue !== 'list' && current()) editor().leave();
}).observe(below, { attributes: true, attributeFilter: ['data-view'], attributeOldValue: true });
function repaint() {
  capture();
  for (const li of list.querySelectorAll('.library-item')) { const c = li.querySelector('.home-thumb canvas'); if (c) void paint(c, li.dataset.projectId || ''); }
}
/** 編集を開くボタンを押した時の、開いていた編集の目印と、開きたい編集。開き終えたら、編集の画面へ移る @type {{mark: any, projectId: string}|null} */
let leaving = null;
below.addEventListener('click', (/** @type {any} */ e) => {
  const b = below.dataset.view === 'list' && e.target instanceof Element ? e.target.closest('button') : null;
  if (!b) return;
  if (!b.matches('.home-thumb')) wanted = null;
  const opens = b.matches('.library-open, #openFileBtn, #resumeBtn, #previousBtn');
  leaving = opens ? { mark: current()?.mark || null, projectId: b.closest('.library-item')?.dataset.projectId || '' } : null;
}, true);
/** 前に見た編集の目印 @type {any} */ let lastMark = null;
let shown = false;
function tick() {
  requestAnimationFrame(tick);
  const now = below.dataset.view === 'list', e = current(), mark = e?.mark || null, ready = !!editor()?.idle();
  // ドライブの画面から別の編集を開いたら、編集の画面を見せる
  if (below.dataset.fromHome && ready && mark !== managedMark) { delete below.dataset.fromHome; $('ui2DrawerClose').click(); }
  if (!now) { shown = false; wanted = null; leaving = null; lastMark = mark; return; }
  if (back.hidden !== !e) back.hidden = !e;
  if (!shown || (ready && mark !== lastMark)) { if (!e || ready) lastMark = mark; repaint(); }
  shown = true;
  if (leaving && ready && mark !== leaving.mark) {
    const id = leaving.projectId;
    leaving = null;
    if (!id || e.session.project.projectId === id) { closeHome(); return; } // 開けずに元の編集へ戻ったときは、一覧に残って理由を見せる
  }
  if (wanted === null) return;
  const li = [...list.querySelectorAll('.library-item')].find(x => x.dataset.key === wanted);
  if (!li) { wanted = null; return; }
  const open = li.querySelector('.library-open');
  if (open && !open.disabled) { wanted = null; li.classList.remove('home-waiting'); open.click(); }
  else if (!open && ready) { wanted = null; closeHome(); }
  else if (!open && li.dataset.projectId === undefined) wanted = null; // 読めない編集
}
// アプリを離れるときの絵を覚える（次に開いたとき、一覧に出る）
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') capture(); });

tick();
