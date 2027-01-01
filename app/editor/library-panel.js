// 編集の一覧の画面（VS-38）。名前を付けた編集を何本も端末に持つ。しまう仕組みは app/edit-store/library.js（VS-33）で、先頭の注の順番を守る:
//   書き終える（leaveCurrent）→ keep() → list()。開くときは peek() → 素材がそろうか確かめる → 編集画面を片付ける → open()。
//   'ok' でなければ、元の編集を開き直す。名前・写しへの分け方で今の編集が変わったら、開き直す。今の編集を消すときは、先に片付ける。
// 表示は textContent だけ。ドライブには何も消しに行かない（消すのは、この端末の中だけ）。
// page: page.js と分けた部品が一緒に使う値の入れ物（読むのは ed・busy・switching・exporting・slots・standardPx。書くのは switching・waiting）。
import { CURRENT, PREVIOUS } from '../edit-store/index.js';
import { secondsText } from './clip-strip.js';
import { restoredRateNote } from './materials.js';
import { codeOf, messageFor } from './messages.js';
import { prepareOpen } from './prepare-open.js';

/** 一覧の操作が断られた理由（library.js の status） → messages.js の code。 */
const REASONS = /** @type {Record<string, string>} */ ({
  conflict: 'SLOT_CHANGED', 'other-screen': 'LIBRARY_OTHER_SCREEN', 'pending-edit': 'LIBRARY_PENDING_EDIT', differs: 'LIBRARY_DIFFERS',
  unreadable: 'LIBRARY_UNREADABLE', 'not-found': 'LIBRARY_NOT_FOUND', 'invalid-name': 'LIBRARY_BAD_NAME', 'quota-exceeded': 'LIBRARY_NO_SPACE',
  'read-failed': 'LIBRARY_READ_FAILED', unsupported: 'LIBRARY_UNSUPPORTED', 'write-failed': 'LIBRARY_WRITE_FAILED', 'invalid-input': 'PROJECT_INVALID'
});
const reason = (/** @type {string} */ status) => messageFor(REASONS[status] || 'LIBRARY_WRITE_FAILED');
/** 日付と時刻（この端末の時刻）。 @param {string} iso */
function dateText(iso) {
  const d = new Date(iso);
  return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
}

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、保存・素材の係 */
export function createLibraryPanel(page, { $, setText, say, redraw, exclusive, library, editStore, mediaStore, editing, newMaterials, timelineReady, openEditor, closeEditor, headUs, cloud, leaveCurrent, openSaved, beginOpening, endOpening, firstPicture, refreshSlots, showMissing, showColorNote, setAutoSync, exportProject }) {
  /** 最後に読んだ一覧 @type {any[]} */ let items = [];
  /** 一覧を読んだときの、今の枠の saveToken @type {string|null} */ let listToken = null;
  /** 1 つ前の編集が、一覧の中身と分かれているときの名前（無ければ null） @type {string|null} */ let previousSplit = null;
  /** 名前を入れている途中 @type {{key: string, value: string}|null} */ let renaming = null;
  /** もう一度押すのを待っている操作（'remove:鍵'・'replace:枠'） */ let armed = '';
  /** 消すときに、force が要ると分かった鍵 @type {Set<string>} */ const forced = new Set();
  let seen = '', loadedKey = '';
  /** 読み直しは 1 つずつ @type {Promise<void>} */ let chain = Promise.resolve();

  const status = (/** @type {string} */ text) => setText($('libraryStatus'), text);
  const locked = () => page.busy || page.switching || page.exporting;

  /** 一覧を読み直して出す。keep: 先に、今の枠と 1 つ前を一覧へ写す。 @param {boolean} keep */
  function reload(keep) {
    chain = chain.then(async () => {
      if (keep) {
        const k = await library.keep();
        const split = k.status === 'ok' && k.differs.includes('previous');
        const old = split ? await editStore.load(PREVIOUS) : null;
        previousSplit = old && old.status === 'ok' ? old.doc.project.name : null;
      }
      const r = await library.list();
      if (r.status !== 'ok') { items = []; status(reason(r.status)); render(); return; }
      items = r.items; listToken = r.token;
      render();
    }).catch(() => { status(messageFor('LIBRARY_READ_FAILED')); });
    return chain;
  }

  /** 画面の様子が変わったら呼ぶ（page.js の表示の更新から）。何かが保存・入れ替わったときだけ読み直す。 */
  function draw() {
    disable();
    if (locked()) return;
    const slots = [page.slots.current, page.slots.previous, page.slots.token].join('|') + '|' + (page.ed ? 'open' : '');
    const st = page.ed ? page.ed.saver.status() : null;
    const key = slots + '|' + (st && st.state === 'saved' ? st.savedAt : '') + '|' + (page.ed ? page.ed.session.project.projectId : '');
    if (key === seen) return;
    seen = key;
    // 枠が入れ替わったときだけ一覧へ写す（自動保存のたびには書かない。今の編集の名前・長さは list が今の枠から出す）
    const id = slots + '|' + (page.ed ? page.ed.session.project.projectId : '');
    const keep = id !== loadedKey;
    loadedKey = id;
    void reload(keep);
  }
  function disable() {
    const off = locked();
    for (const b of /** @type {any} */ ($('librarySection')).querySelectorAll('button, input')) b.disabled = off;
  }

  /** @param {string} label @param {() => void} fn @param {string} [css] */
  function button(label, fn, css = '') {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn' + (css ? ' ' + css : ''); b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }
  /** 押したら、ほかの「もう一度押して」は取り消す。 @param {() => Promise<void>} fn */
  const run = fn => () => { armed = ''; status(''); void exclusive(async () => { try { await fn(); } catch (e) { status(messageFor(codeOf(e))); } }); };
  /** 2 回押してもらう操作。 @param {string} key @param {string} text @param {() => Promise<void>} fn */
  const twice = (key, text, fn) => () => {
    if (armed !== key) { armed = key; status(text); render(); return; }
    run(fn)();
  };
  /** 分かれた中身を、どうするかのボタン。 @param {'current'|'previous'} slot */
  function choices(slot) {
    const box = document.createElement('div'); box.className = 'library-actions';
    box.append(
      button('別の 1 本にする（両方残す）', run(() => resolve(slot, 'copy')), 'library-copy'),
      button(armed === 'replace:' + slot ? 'もう一度押して置き換える' : '一覧の中身を置き換える', twice('replace:' + slot, messageFor('LIBRARY_REPLACE_CONFIRM'), () => resolve(slot, 'replace')), 'library-replace'));
    return box;
  }

  function render() {
    const split = $('librarySplit');
    split.hidden = previousSplit === null;
    if (previousSplit !== null) {
      const p = document.createElement('p');
      p.textContent = '「1 つ前の編集」（' + previousSplit + '）が、一覧の中身と分かれています。どちらも残すか、一覧を置き換えるか選んでください。';
      split.replaceChildren(p, choices('previous'));
    } else split.replaceChildren();
    $('libraryEmpty').hidden = items.length > 0;
    $('libraryList').replaceChildren(...items.map(row));
    disable();
    const input = renaming && /** @type {any} */ ($('libraryList').querySelector('.library-input'));
    if (input) input.focus();
  }

  /** @param {any} item */
  function row(item) {
    const li = document.createElement('li'); li.className = 'library-item'; li.dataset.key = item.key;
    // 新しい画面の一覧（ui2/home.js）が、絵と短い書き方に使う
    if (!item.unreadable) Object.assign(li.dataset, { projectId: item.projectId, durationUs: String(item.durationUs), savedAt: item.savedAt });
    const head = document.createElement('div'); head.className = 'library-head';
    const name = document.createElement('strong'); name.className = 'library-name';
    name.textContent = item.unreadable ? '読めない編集' : item.name;
    head.append(name);
    const syncable = !item.unreadable && cloud.hasClientId(), synced = syncable && cloud.autoSync(item.projectId);
    if (syncable && !synced) { const b = document.createElement('span'); b.className = 'library-badge library-nosync'; b.textContent = '同期オフ'; head.append(b); }
    if (item.open && page.ed) { const b = document.createElement('span'); b.className = 'library-badge'; b.textContent = '開いています'; head.append(b); }
    const info = document.createElement('p'); info.className = 'library-info';
    // 長さ → 更新日時の順に、行を分けて出す（VS-71）
    if (item.unreadable) info.textContent = 'この端末の控えが壊れているか、新しい版のものです（消してはいません）。';
    else info.replaceChildren(...['長さ ' + secondsText(item.durationUs) + '・場面 ' + item.sceneCount + ' 個', '更新 ' + dateText(item.savedAt)].map(t => { const x = document.createElement('span'); x.textContent = t; return x; }));
    li.append(head, info);
    if (item.differs) {
      const p = document.createElement('p'); p.className = 'warn library-warn'; p.textContent = '今の内容が、一覧に残っている中身と分かれています。どうするか選んでください。';
      li.append(p, choices('current'));
    }
    const actions = document.createElement('div'); actions.className = 'library-actions';
    if (renaming && renaming.key === item.key) {
      const input = document.createElement('input');
      input.type = 'text'; input.className = 'library-input'; input.value = renaming.value; input.maxLength = 120; input.setAttribute('aria-label', '編集の名前');
      input.addEventListener('input', () => { if (renaming) renaming.value = input.value; });
      input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) run(() => rename(item))(); });
      actions.append(input, button('決定', run(() => rename(item)), 'main library-ok'), button('やめる', () => { renaming = null; render(); }, 'library-cancel'));
    } else {
      if (!item.unreadable) {
        if (!(item.open && page.ed)) actions.append(button('開く', run(() => open(item.projectId, 0)), 'main library-open'));
        actions.append(
          button('名前を変える', () => { renaming = { key: item.key, value: item.name }; armed = ''; render(); }, 'library-rename'),
          button('写し', run(() => duplicate(item)), 'library-dup'),
          button('書き出す', run(() => exportFile(item)), 'library-export'));
        if (syncable) actions.append(button('ドライブに自動で同期: ' + (synced ? 'オン' : 'オフ'), () => {
          armed = '';
          void setAutoSync(item.projectId, !synced);
          status(synced ? 'このプロジェクトは、ドライブと同期しません（この端末だけの設定です）。' : 'このプロジェクトは、ドライブと自動で同期します。');
        }, 'library-sync'));
      }
      const key = 'remove:' + item.key, sure = armed === key;
      const text = item.unreadable ? 'LIBRARY_REMOVE_UNREADABLE' : item.differs || forced.has(item.key) ? 'LIBRARY_REMOVE_SPLIT' : item.open && page.ed ? 'LIBRARY_REMOVE_OPEN' : 'LIBRARY_REMOVE_CONFIRM';
      actions.append(button(sure ? 'もう一度押して消す' : '消す', twice(key, messageFor(text), () => remove(item)), 'library-remove'));
    }
    li.append(actions);
    return li;
  }

  // ---- 操作（どれも exclusive の中で呼ぶ） ----
  /** openEditor の入力（素材・位置・保存の続き）。 @param {any} project @param {any} prepared prepareOpen の結果 @param {any} view @param {{token: string, savedAt: string}} saver @param {string} how クラウドの係に渡す開き方 */
  const editorInput = (project, prepared, view, saver, how) => {
    const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
    return { project, materials: prepared.materials, list: prepared.list, view, viewSaved: false, how, saver, rateNote: (/** @type {any[]} */ list) => restoredRateNote(seq.frameRate, list) };
  };
  const prepare = (/** @type {any} */ project) => prepareOpen({ project, store: mediaStore, createMaterials: newMaterials, onProgress: (/** @type {number} */ n, /** @type {number} */ total) => status('編集を開いています…（素材 ' + n + ' / ' + total + '）') });
  /** 書き終えて、今の枠の saveToken を返す。だめなら理由を出して null。 @returns {Promise<{token: string|null}|null>} */
  async function settled() {
    const stop = await leaveCurrent();
    if (stop) { status(messageFor(stop)); return null; }
    if (page.ed) return { token: page.ed.saver.token() };
    return { token: listToken };
  }

  /** 一覧の 1 本を開く。 @param {string} projectId @param {number} relinked 選び直した本数 */
  async function open(projectId, relinked) {
    page.waiting = null;
    const now = await settled();
    if (!now) return;
    await library.keep();
    const found = await library.peek(projectId);
    if (found.status !== 'ok') { status(reason(found.status)); await reload(true); return; }
    const prepared = await prepare(found.doc.project);
    if (!prepared.ok) {
      if (prepared.missing) { page.waiting = { missing: prepared.missing, relinked, resume: n => open(projectId, n) }; showMissing(prepared.missing); redraw(); }
      status(messageFor(prepared.code));
      return;
    }
    await timelineReady;
    const left = await editStore.loadView(projectId), had = !!page.ed;
    page.switching = true;
    await beginOpening();
    let ok = false;
    try {
      if (had) await closeEditor(false, projectId); // 自動保存を止めてから、枠を動かす
      const r = await library.open({ projectId, expectedToken: now.token, entryToken: found.token });
      if (r.status !== 'ok') {
        prepared.materials.clear();
        if (had) await openSaved('button'); // 元の編集（枠は変わっていない）を開き直す
        status(reason(r.status));
      } else {
        // 一覧の版は、前にドライブへ送った版より古いことがある。「1 つ前の編集」と同じ扱い（古ければ、選んでもらう）
        await openEditor(editorInput(r.doc.project, prepared, left || { frame: 0, pxPerFrame: page.standardPx }, { token: r.token, savedAt: r.doc.savedAt }, 'previous'));
        ok = true;
      }
    } catch (e) {
      prepared.materials.clear();
      if (had && !page.ed) await openSaved('button');
      status(messageFor(codeOf(e)));
    } finally { page.switching = false; endOpening(); }
    if (ok) { await firstPicture(); say(null); status('開きました（元に戻すの履歴は残りません）。'); showColorNote(); }
    await refreshSlots();
    await reload(true);
    if (ok) window.scrollTo(0, 0);
  }

  /** 枠の今の編集が変わったので、開き直す。 @param {any} prepared @param {{frame: number, pxPerFrame: number}} view @param {string} token @returns {Promise<void>} */
  async function reopen(prepared, view, token) {
    const cur = await editStore.load(CURRENT);
    if (cur.status !== 'ok' || cur.token !== token) { prepared.materials.clear(); await closeEditor(false); await openSaved('button'); return; }
    // 名前だけが変わった中身は、ドライブの係にも「続き」だと先に知らせる（知らせないと、ぶつかりになる）
    if (cur.doc.project.projectId === page.ed.session.project.projectId) cloud.local({ project: cur.doc.project, state: 'saving', savedAt: null, timelineUs: headUs() });
    await openEditor(editorInput(cur.doc.project, prepared, view, { token: cur.token, savedAt: cur.doc.savedAt }, ''));
  }
  /** 開いている編集を、同じ中身のまま開き直す用意。開いていなければ null。失敗したら false。 */
  async function ready() {
    if (!page.ed) return null;
    const prepared = await prepare(page.ed.session.project);
    if (!prepared.ok) { status(messageFor(prepared.code)); return false; }
    return { prepared, view: { frame: page.ed.bridge.getFrame(), pxPerFrame: page.ed.bridge.view().pxPerFrame } };
  }
  /** 今の編集が変わる操作（名前・分ける）。fn が current: true を返し、中身が変わっていたら開き直す。 @param {(token: string|null) => Promise<any>} fn @param {boolean} mayChange @returns {Promise<any>} */
  async function change(fn, mayChange) {
    const now = await settled();
    if (!now) return null;
    const back = mayChange ? await ready() : null;
    if (back === false) return null;
    let used = false;
    page.switching = true;
    try {
      const r = await fn(now.token);
      if (r.status === 'ok' && r.current && back && r.token !== now.token) { used = true; await reopen(back.prepared, back.view, r.token); }
      return r;
    } finally { if (back && !used) back.prepared.materials.clear(); page.switching = false; }
  }
  /** 終わったあと: 枠と一覧を読み直して、知らせる。 @param {string} text */
  async function done(text) { await refreshSlots(); await reload(true); status(text); redraw(); }

  /** @param {any} item */
  async function rename(item) {
    if (!renaming) return;
    const name = renaming.value;
    const r = await change(token => library.rename({ projectId: item.projectId, name, expectedToken: token }), item.open);
    if (!r) return;
    if (r.status === 'ok') renaming = null;
    await done(r.status === 'ok' ? '名前を変えました。' + (r.current && page.ed ? '（元に戻すの履歴は残りません）' : '') : reason(r.status));
  }
  /** この編集を、ファイルに書き出す（開いている編集は、画面の今の内容）。 @param {any} item */
  async function exportFile(item) {
    if (page.ed && item.open) { exportProject(page.ed.session.project, headUs()); return; }
    const found = await library.peek(item.projectId);
    if (found.status !== 'ok') { status(reason(found.status)); return; }
    exportProject(found.doc.project, 0);
  }
  /** @param {any} item */
  async function duplicate(item) {
    if (!await settled()) return;
    const r = await library.duplicate({ projectId: item.projectId });
    if (r.status === 'ok') cloud.copyDestination(item.projectId, r.projectId);
    await done(r.status === 'ok' ? '写しを作りました。' : reason(r.status));
  }
  /** @param {'current'|'previous'} slot @param {'copy'|'replace'} as */
  async function resolve(slot, as) {
    // 別の画面とぶつかっている間は、この画面の内容を書き終えられない。「1 つ前」を別の 1 本にするのは、今の枠にも画面にも触らず何も消さないので、
    // 書き終えるのを待たずに通す（通さないと、分かれた「1 つ前」がある限り「この画面の内容を残す」に進めない。VS-43）。置き換えは通さない
    const stuck = slot === 'previous' && as === 'copy' && !!page.ed && page.ed.saver.status().state === 'conflict';
    const r = stuck ? await library.resolve({ slot, as, expectedToken: (await editStore.load(CURRENT)).token })
      : await change(token => library.resolve({ slot, as, expectedToken: token }), slot === 'current' && as === 'copy');
    if (!r) return;
    if (r.status === 'ok' && r.from) cloud.copyDestination(r.from, r.project.projectId);
    await done(r.status === 'ok' ? (as === 'copy' ? '別の 1 本にしました。' : '一覧の中身を置き換えました。') : reason(r.status));
  }
  /** @param {any} item */
  async function remove(item) {
    const now = await settled();
    if (!now) return;
    const force = item.unreadable || item.differs || forced.has(item.key);
    const closing = !!page.ed && item.open;
    const back = closing ? await ready() : null;
    if (back === false) return;
    let used = false, r;
    page.switching = true;
    try {
      if (closing) await closeEditor(false); // 開いたまま消すと、自動保存がぶつかる
      r = await library.remove({ key: item.key, expectedToken: now.token, force });
      if (closing) {
        if (r.status !== 'ok') { used = true; await restore(back); } else editing.drop();
      }
    } finally { if (back && !used) back.prepared.materials.clear(); page.switching = false; }
    if (r.status === 'ok') { forced.delete(item.key); await done('消しました（この端末の中だけです。動画とドライブのファイルは消していません）。'); return; }
    if (!force && (r.status === 'differs' || r.status === 'unreadable')) { forced.add(item.key); armed = 'remove:' + item.key; await done(messageFor('LIBRARY_REMOVE_SPLIT')); return; }
    await done(reason(r.status));
  }
  /** 消せなかった: 片付けた編集を、枠の中身から開き直す。 @param {any} back */
  async function restore(back) {
    const cur = await editStore.load(CURRENT);
    if (cur.status !== 'ok') { back.prepared.materials.clear(); await openSaved('button'); return; }
    await openEditor(editorInput(cur.doc.project, back.prepared, back.view, { token: cur.token, savedAt: cur.doc.savedAt }, ''));
  }

  // どのスイッチで切り替えても、一覧の印をそろえる
  window.addEventListener('autosync-changed', () => render());
  $('libraryNewBtn').addEventListener('click', () => { armed = ''; status(messageFor('LIBRARY_NEW_HOW')); $('storeList').scrollIntoView({ block: 'center' }); });

  return {
    /** ドライブの管理から、この端末の編集を消す（確かめは呼ぶ側）。消えたら true。 @param {string} projectId */
    async removeProject(projectId) {
      await reload(true);
      const item = items.find(i => i.projectId === projectId);
      if (!item) return false;
      forced.add(item.key); armed = '';
      await exclusive(async () => { try { await remove(item); } catch (e) { status(messageFor(codeOf(e))); } });
      await reload(true);
      return !items.some(i => i.projectId === projectId);
    },
    /** 一覧を読み直す（ドライブから受け取ったあと）。 */
    reload: () => reload(false),
    draw,
    reload: () => reload(true),
    /**
     * 「1 つ前の編集」が上書きで消える操作（始める・ファイル・ドライブ・「この画面の内容を残す」）の直前に呼ぶ。一覧に残せないなら、理由の code を返す（やめる）。
     * @returns {Promise<string|null>}
     */
    async beforeDrop() {
      const k = await library.keep();
      if (k.status === 'unsupported') return null;
      if (k.status === 'conflict') return 'SLOT_CHANGED';
      const losing = page.slots.previous !== 'empty';
      if (k.status !== 'ok') return losing ? 'LIBRARY_KEEP_FAILED' : null;
      if (k.differs.includes('previous')) { await reload(true); return 'LIBRARY_CHOOSE'; }
      if (k.unreadable.includes('previous') && (await library.salvage()).status !== 'ok') return 'LIBRARY_KEEP_FAILED';
      return null;
    }
  };
}
