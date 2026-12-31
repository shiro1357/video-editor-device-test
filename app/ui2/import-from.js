// ファイルを選ぶ画面（D-162）。素材・フォント・BGM など、どのファイル選びも、この 1 つの画面を通る。上で取り込み元（この端末・Google ドライブ・NAS）を選ぶ。表示は textContent だけ。
// しくみ: 画面の中の input[type=file] が押される（click()）のを止めて、この画面を出す。ドライブで受け取った File は、同じ入力欄に入れる（取り込みの道は 1 つのまま）。
// 通信が始まるのは、利用者がドライブの側でボタンを押したときだけ。
// ドライブの許可は読むだけ（D-162）で、このページを開いている間だけ持つ。
import { IMPORT_SOURCES } from '../import-source/sources.js';
import { createGoogleDriveSource } from '../import-source/google-drive.js';
import { createCloudSettings } from '../editor/cloud-settings.js';
import { googleReadAuth } from '../editor/cloud-google.js';
import { CLIENT_ID_TEXT, loginText } from '../editor/cloud-text.js';

/** 入力欄ごとの、画面の題。無い欄は「ファイル」。 */
const LABEL = /** @type {Record<string, string>} */ ({
  mediaInput: '素材', videoInput: '動画', overlayVideoInput: '重ねる動画', bgmInput: 'BGM', imageInput: '画像', photoInput: '写真', rpInput: '差し替える素材',
  fontInput: 'フォント', tcInput: '立ち絵の素材', voiceInput: '声・効果音', presetInput: 'プリセット', editInput: '編集データ',
  relinkInput: '足りない動画', relinkAudioInput: '足りない音', relinkImageInput: '足りない画像'
});
/** 最後に使った取り込み元。 */
export const TAB_KEY = 'ui2.importFrom.tab.v1';
const TEXT = /** @type {Record<string, string>} */ ({
  cancelled: '中止しました。',
  'login-required': 'ログインが切れました。「ログインして一覧を見る」を押してください。',
  refused: 'ドライブに断られました。Google Cloud で「Google Drive API」が有効か確かめてください。',
  'not-found': 'そのファイルを読めませんでした。',
  network: '受け取れませんでした。ネットを確かめて、もう一度押してください。',
  'size-mismatch': '受け取った大きさが合わないため、取り込みませんでした。',
  error: 'うまくいきませんでした。もう一度押してください。'
});
const sizeText = (/** @type {number} */ b) => (b < 1e6 ? Math.max(1, Math.round(b / 1000)) + ' KB' : b < 1e9 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e9).toFixed(2) + ' GB');

/** @param {{isBusy: () => boolean}} o */
export function createImportFrom(o) {
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  // editor.html（前の画面）では、何もしない（端末の選ぶ画面がそのまま出る）
  if (!$('mediaInput')) return;
  const make = (/** @type {string} */ tag, /** @type {Record<string, any>} */ props = {}, /** @type {any[]} */ ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return /** @type {any} */ (e); };
  const button = (/** @type {string} */ id, /** @type {string} */ label, cls = 'btn') => make('button', { type: 'button', className: cls, id, textContent: label });
  const settings = createCloudSettings(() => window.localStorage);

  // ---- 一覧の画面 ----
  const title = make('h2', { id: 'importFromTitle' }), close = button('importFromClose', '閉じる');
  const idInput = make('input', { type: 'text', id: 'importFromId', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, placeholder: '….apps.googleusercontent.com' });
  const idRow = make('div', {}, make('p', { textContent: '初めに、Google のクライアント ID を貼ってください（ドライブの保存で使うものと同じです）。' }), idInput);
  const note = make('p', { className: 'muted', textContent: 'ドライブを読むだけの許可を使います。ドライブのファイルは、変えません・消しません。「確認されていないアプリ」と出たら、自分で作ったアプリなので「詳細」から進めます。' });
  const loginBtn = button('importFromLogin', 'ログインして一覧を見る', 'btn main');
  const loginBox = make('div', { className: 'if-login' }, idRow, note, loginBtn);
  // ---- 取り込み元の切り替え ----
  const tabIds = ['local', ...IMPORT_SOURCES.map(s => s.id)];
  const tabs = make('div', { className: 'row if-tabs', role: 'group', ariaLabel: '取り込み元' });
  for (const id of tabIds) {
    const src = IMPORT_SOURCES.find(s => s.id === id), b = button('importFromTab-' + id, src ? src.label : 'この端末');
    b.disabled = !!src && !src.ready;
    b.addEventListener('click', () => select(id));
    tabs.append(b);
  }
  const deviceBtn = button('importFromDevice', 'この端末から選ぶ', 'btn main');
  const deviceBox = make('div', { className: 'if-device' }, make('p', { className: 'muted', textContent: 'この端末の写真・ファイルから選びます。iPad では「ファイル」の中の Google Drive や NAS も選べます。' }), deviceBtn);
  const searchInput = make('input', { type: 'search', id: 'importFromSearch', placeholder: '名前で探す' }), searchBtn = make('button', { type: 'submit', className: 'btn', textContent: '探す' });
  const search = make('form', { className: 'row' }, searchInput, searchBtn);
  const up = button('importFromUp', '← 戻る'), where = make('nav', { id: 'importFromWhere', className: 'if-where', ariaLabel: '今いる場所' });
  const list = make('ul', { id: 'importFromList', className: 'if-list' }), more = button('importFromMore', 'もっと見る');
  const browse = make('div', { className: 'if-browse' }, search, make('div', { className: 'row' }, up, where), list, more);
  const status = make('p', { id: 'importFromStatus', className: 'state', role: 'status' });
  const take = button('importFromTake', '取り込む', 'btn main'), stop = button('importFromStop', '中止');
  const dialog = make('dialog', { id: 'importFrom', className: 'if-dialog' },
    make('div', { className: 'if-head' }, title, close), tabs, deviceBox, loginBox, browse, status, make('div', { className: 'row' }, take, stop));
  dialog.setAttribute('aria-labelledby', 'importFromTitle');
  $('work').append(dialog); // 画面の見た目（.ui2 の色・ボタン）をそろえる
  // 画面の上で押したキー・落としたファイルは、編集の操作にしない
  for (const type of ['keydown', 'drop', 'dragover']) dialog.addEventListener(type, (/** @type {Event} */ e) => {
    e.stopPropagation();
    if (type !== 'keydown') e.preventDefault(); // 止めないと、ブラウザーが落としたファイルを開いて、編集画面から離れる
  });

  /** @type {{clientId: string, auth: any}|null} */ let login = null;
  const source = createGoogleDriveSource({ auth: { authorization: () => login?.auth.authorization() ?? null, logout: () => login?.auth.logout() }, fetch: (u, i) => window.fetch(u, i) });
  /** 開いている入力欄 @type {HTMLInputElement|null} */ let input = null;
  let tab = 'local';
  /** この端末の選ぶ画面を、そのまま出すとき */ let pass = false;
  /** 開いているフォルダー（上から順） @type {{id: string, name: string}[]} */ let path = [];
  let query = '';
  /** @type {any[]} */ let entries = [];
  /** @type {string|null} */ let next = null;
  /** 選んでいるファイル @type {Map<string, any>} */ const picked = new Map();
  /** 通信の途中 @type {AbortController|null} */ let running = null;
  let loading = false;
  const say = (/** @type {string} */ v) => { status.textContent = v; };

  /** ログインの窓口（クライアント ID が変わったら作り直す）。部品を先に読んでおく: 窓は、押したその場でしか開けないため。 */
  function prepare() {
    const clientId = settings.clientId();
    if (!clientId) return;
    if (login?.clientId !== clientId) { login?.auth.logout(); login = { clientId, auth: googleReadAuth(clientId) }; }
    void login.auth.prepare().then((/** @type {any} */ r) => { if (r.status !== 'ok') say('Google の部品を読み込めませんでした。ネットを確かめて、開き直してください。'); });
  }

  function draw() {
    const drive = tab === 'drive', granted = drive && !!login?.auth.hasGrant(), downloading = !!running && !loading;
    for (const id of tabIds) $('importFromTab-' + id).setAttribute('aria-pressed', String(id === tab));
    deviceBox.hidden = drive;
    loginBox.hidden = !drive || granted; idRow.hidden = !!settings.clientId();
    browse.hidden = !granted;
    up.hidden = !path.length && !query;
    drawWhere();
    more.hidden = !next; more.disabled = !!running;
    searchBtn.disabled = up.disabled = !!running;
    take.hidden = !granted; take.disabled = !!running || !picked.size;
    take.textContent = picked.size ? picked.size + ' 個を取り込む' : '取り込む';
    stop.hidden = !downloading;
    const rows = entries.map(e => {
      if (e.folder) {
        const b = button('', (e.id === 'recent' ? '🕘 ' : '📁 ') + e.name, 'btn if-item');
        b.disabled = !!running;
        b.addEventListener('click', () => { path.push({ id: e.id, name: e.name }); query = ''; searchInput.value = ''; void load(); });
        return make('li', {}, b);
      }
      const b = button('', '', 'btn if-item');
      b.append(make('span', { textContent: e.name }), make('small', { textContent: sizeText(e.size) }));
      b.disabled = !!running;
      b.setAttribute('aria-pressed', String(picked.has(e.id)));
      b.addEventListener('click', () => {
        if (picked.has(e.id)) picked.delete(e.id);
        else { if (!input?.multiple) picked.clear(); picked.set(e.id, e); }
        draw();
      });
      return make('li', {}, b);
    });
    list.replaceChildren(...rows);
  }

  /** 開いている場所（depth: 上から何段までを残すか。0 はマイドライブ）へ移る。 @param {number} depth */
  function go(depth) {
    path = path.slice(0, depth); query = ''; searchInput.value = ''; void load();
  }
  /** 今いる場所の表示。途中の名前を押すと、そこへ飛ぶ。今いる所は、押せない。 */
  function drawWhere() {
    const names = ['マイドライブ', ...path.map(p => p.name), ...(query ? ['「' + query + '」を探した結果'] : [])];
    where.replaceChildren(...names.flatMap((name, i) => {
      const last = i === names.length - 1, c = last ? make('span', { textContent: name, ariaCurrent: 'location' }) : button('', name, 'btn if-crumb');
      if (!last) { c.disabled = !!running; c.addEventListener('click', () => go(i)); }
      return i ? [make('span', { textContent: '/', ariaHidden: 'true' }), c] : [c];
    }));
    where.scrollLeft = where.scrollWidth; // 深い所では、今いる側を見せる
  }

  /** @param {boolean} [add] 続きを足す */
  async function load(add = false) {
    running?.abort();
    const me = running = new AbortController();
    loading = true;
    if (!add) { entries = []; next = null; }
    say('読んでいます…'); draw();
    const r = await source.list({ folder: path.at(-1)?.id || 'root', search: query, accept: input?.accept || '', page: add ? next : null, signal: me.signal });
    if (running !== me) return;
    running = null; loading = false;
    if (r.status === 'ok') {
      entries = entries.concat(r.entries); next = r.next;
      // 最近使ったものと共有されたものは、マイドライブの一番上から開く
      if (!add && !path.length && !query) entries.unshift({ id: 'recent', name: '最近使った項目', folder: true }, { id: 'shared', name: '共有アイテム', folder: true });
      say(r.entries.length ? '' : next ? 'ここまでには、使えるファイルがありません。「もっと見る」で続きを探せます。' : '使えるファイルはありません。');
    } else say(TEXT[r.status] || TEXT.error);
    draw();
  }

  /** 取り込みの道が空くまで待つ（ほかの処理の途中に入れると、黙って捨てられる）。 @param {HTMLInputElement} to @param {File[]} files @param {AbortSignal} signal */
  async function deliver(to, files, signal) {
    while (o.isBusy()) { if (signal.aborted) return false; await new Promise(r => setTimeout(r, 200)); }
    if (signal.aborted) return false;
    const data = new DataTransfer();
    for (const f of files) data.items.add(f);
    to.files = data.files;
    to.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  async function takePicked() {
    const to = input;
    if (running || !to || !picked.size) return;
    const me = running = new AbortController(), chosen = [...picked.values()];
    loading = false; draw();
    /** @type {File[]} */ const files = [];
    let failed = '';
    for (const [n, e] of chosen.entries()) {
      const head = '受け取っています…（' + (n + 1) + ' / ' + chosen.length + '）' + e.name;
      say(head);
      const r = await source.download(e, { signal: me.signal, onProgress: (done, total) => say(head + (total ? ' ' + Math.floor(100 * done / total) + '%' : '')) });
      if (r.status !== 'ok' || !r.file) { failed = TEXT[r.status] || TEXT.error; break; }
      files.push(r.file);
    }
    const delivered = !me.signal.aborted && files.length > 0 && await deliver(to, files, me.signal);
    // 画面を閉じた・取り込み元を替えた（running が別のもの）なら、今の画面には何も書かない
    if (running !== me) return;
    running = null;
    if (delivered) picked.clear();
    if (delivered && !failed) { say(''); dialog.close(); } else say((delivered ? files.length + ' 個は取り込みに回しました。' : '') + (failed || TEXT.cancelled));
    draw();
  }

  loginBtn.addEventListener('click', () => {
    if (!settings.clientId()) {
      const c = settings.setClientId(idInput.value);
      if (!c.ok) { if (c.code === 'secret') idInput.value = ''; say(CLIENT_ID_TEXT[c.code]); return; }
      idInput.value = ''; prepare(); draw(); say('覚えました。もう一度「ログインして一覧を見る」を押してください。'); return;
    }
    if (!login) { prepare(); say('準備しています。もう一度押してください。'); return; }
    // ログインの窓は、押したその場で開く（この前に await を入れない）
    const waiting = login.auth.login();
    say('ログインの窓で、続けてください…');
    void waiting.then((/** @type {any} */ r) => { if (r.status === 'ok') { if (dialog.open && tab === 'drive') void load(); } else say(r.status === 'not-ready' ? '準備しています。少し待ってから、もう一度押してください。' : loginText(r.status)); draw(); });
  });
  search.addEventListener('submit', (/** @type {Event} */ e) => { e.preventDefault(); query = searchInput.value.trim(); if (!running) void load(); });
  up.addEventListener('click', () => { if (query) { query = ''; searchInput.value = ''; } else path.pop(); void load(); });
  more.addEventListener('click', () => { if (!running) void load(true); });
  take.addEventListener('click', () => void takePicked());
  stop.addEventListener('click', () => running?.abort());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { running?.abort(); running = null; });

  /** @param {string} id */
  function select(id) {
    if (tab === id) return;
    running?.abort(); running = null;
    tab = id;
    try { window.localStorage.setItem(TAB_KEY, id); } catch (_) { /* 覚えられなくても使える */ }
    show();
  }
  /** 今の取り込み元の中身を出す。 */
  function show() {
    path = []; query = ''; searchInput.value = ''; entries = []; next = null; picked.clear(); say('');
    if (tab === 'drive') prepare();
    draw();
    if (tab === 'drive' && login?.auth.hasGrant()) void load();
  }
  /** @param {HTMLInputElement} to */
  function open(to) {
    if (dialog.open) return;
    input = to; running = null;
    title.textContent = (LABEL[to.id] || 'ファイル') + 'を選ぶ';
    try { tab = window.localStorage.getItem(TAB_KEY) === 'drive' ? 'drive' : 'local'; } catch (_) { tab = 'local'; }
    dialog.showModal();
    show();
  }
  deviceBtn.addEventListener('click', () => {
    const to = input;
    if (!to) return;
    dialog.close();
    pass = true;
    try { to.click(); } finally { pass = false; }
  });
  document.addEventListener('click', e => {
    const to = e.target;
    if (pass || !(to instanceof HTMLInputElement) || to.type !== 'file') return;
    e.preventDefault(); // 端末の選ぶ画面は、まだ出さない
    open(to);
  }, true);
}
