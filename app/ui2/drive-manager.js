// ドライブの設定の中の「ドライブのデータ」: 何が置いてあるかを種類ごとに見て、選んで消す。ホームの「ドライブの管理」からも開く。表示は textContent だけ。
// 決まり: ドライブを読むのは、この欄を開いたときと「調べ直す」だけ。消すのは、選んで確かめてから、ドライブのごみ箱へ移すだけ。この端末のものは消さない。
import { createLocalLibrary } from '../share/library-local.js';
import { packItem } from '../share/library-sync.js';
import { createPresetStore } from '../presets/index.js';
import { sharedFontLibrary } from '../fonts/index.js';
import { tachieStore } from '../tachie/shared.js';
import { sizeText, textOf } from '../editor/drive-media-panel.js';
import { CATEGORIES, buildRows, removeRows, summarize } from './drive-manager-model.js';

const make = (/** @type {string} */ tag, /** @type {string} */ cls = '', /** @type {string} */ text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return /** @type {any} */ (e); };
const button = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ cls = '') => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.id = id; return b; };
const WHERE = /** @type {Record<string, string>} */ ({ both: 'この端末にもある', drive: 'ドライブ', local: 'この端末だけ' });
const dateText = (/** @type {any} */ v) => { const d = new Date(v); return v && !Number.isNaN(d.getTime()) ? d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() : ''; };

/**
 * 欄が無い画面（editor.html）では、何もしない。
 * @param {{control: any, createMedia: (auth: any) => any, library: any, mediaStore: any, settings: any, newId: () => string, isBusy: () => boolean}} o
 */
export function createDriveManager(o) {
  const section = document.getElementById('cloudSection'), before = document.getElementById('driveMore');
  if (!section || !before) return { draw() {} };
  const box = make('div', 'drive-manager'); box.id = 'driveManager';
  const note = make('p', 'muted'); note.id = 'dmNote'; note.setAttribute('role', 'status');
  const reload = button('dmReload', '調べ直す');
  const tiles = make('div', 'dm-tiles'), lists = make('div', 'dm-lists');
  const bar = make('div', 'dm-bar'), del = button('dmDelete', '', 'danger');
  const confirm = make('div', 'dm-confirm'); confirm.id = 'dmConfirm'; confirm.hidden = true;
  bar.append(del, confirm);
  box.append(make('h3', '', 'ドライブのデータ'), note, tiles, lists, bar, reload);
  before.before(box);

  /** @type {any[]|null} */ let rows = null;
  /** @type {Set<string>} */ const picked = new Set();
  /** @type {Set<string>} */ const closed = new Set();
  let working = false, asking = false, status = '', wasAuth = /** @type {any} */ (null), shown = false;
  const parts = () => o.control.homeParts();
  const local = () => createLocalLibrary({ storage: window.localStorage, presets: createPresetStore(), fonts: sharedFontLibrary(), tachie: typeof indexedDB === 'undefined' ? null : tachieStore, newId: o.newId });

  async function localSettings() {
    const out = [];
    try {
      for (const e of /** @type {any[]} */ (await local().list())) out.push(e.kind === 'item' ? { sha256: (await packItem(e.type, e.item)).sha256, type: e.type, name: e.item.name } : { sha256: e.sha256, type: e.kind, name: e.name });
    } catch (_) { /* 読めた分だけ */ }
    return out;
  }
  async function look() {
    const p = parts(), auth = o.control.mediaAuth();
    if (!p || !auth || working) return;
    working = true; asking = false; status = 'ドライブを調べています…'; render();
    try {
      const [edits, media] = await Promise.all([p.storage.list({}), o.createMedia(auth).list()]);
      if (edits.status !== 'ok' || media.status !== 'ok') { status = '調べられませんでした。' + textOf(edits.status !== 'ok' ? edits.status : media.status); rows = null; }
      else {
        const lib = await o.library.list();
        let localMedia = []; try { localMedia = await o.mediaStore.list(); } catch (_) { /* 素材の一覧が読めなくても、ドライブの分は出す */ }
        rows = buildRows({ edits: edits.entries, media: media.entries, localEdits: lib.status === 'ok' ? lib.items : [], localMedia, localSettings: await localSettings() });
        status = edits.complete === false || media.complete === false ? '全部は読めませんでした。出ているもののほかにも、あるかもしれません。' : '';
      }
    } catch (_) { rows = null; status = '調べられませんでした。' + textOf('error'); }
    for (const key of [...picked]) if (!rows?.some(r => r.key === key && r.del)) picked.delete(key);
    working = false; render();
  }

  async function remove() {
    const p = parts(), auth = o.control.mediaAuth();
    if (!p?.removed || !auth || !rows || working || o.isBusy()) return;
    const targets = rows.filter(r => picked.has(r.key));
    working = true; asking = false; status = 'ドライブのごみ箱へ移しています…'; render();
    const r = await removeRows({ rows: targets, storage: p.storage, media: o.createMedia(auth), removed: p.removed,
      onEdit: id => o.control.droppedRemote(id), onMedia: key => { o.settings.setRemovedMedia(key, true); o.settings.setSentMedia(key, false); } });
    picked.clear(); working = false;
    await look();
    status = r.gone + ' 件をドライブのごみ箱へ移しました（約 30 日は、Google ドライブの画面から戻せます）。' + (r.failed ? r.failed + ' 件は消せませんでした。' + textOf(r.reason) : '');
    render();
  }

  /** @param {any} row */
  function line(row) {
    const li = make('li', 'dm-row'), label = make('label');
    const check = make('input'); check.type = 'checkbox'; check.disabled = !row.del || working; check.checked = picked.has(row.key);
    check.addEventListener('change', () => { if (check.checked) picked.add(row.key); else picked.delete(row.key); asking = false; renderBar(); });
    const text = make('span', 'dm-text');
    text.append(make('span', 'dm-name', row.name), make('span', 'dm-info muted', [row.note, row.size === null ? '' : sizeText(row.size), dateText(row.date)].filter(Boolean).join('・')));
    label.append(check, text, make('span', 'dm-where dm-' + row.where, WHERE[row.where]));
    li.append(label);
    return li;
  }
  function renderBar() {
    const n = picked.size;
    del.textContent = n ? '選んだ ' + n + ' 件をドライブから削除' : 'ドライブから削除（まず選んでください）';
    del.disabled = !n || working;
    del.hidden = !rows || asking;
    confirm.hidden = !asking;
    if (!asking || !rows) return;
    const targets = rows.filter(r => picked.has(r.key)), ul = make('ul');
    ul.append(...targets.map(r => make('li', '', (CATEGORIES.find(c => c[0] === r.category)?.[1] || '') + ': ' + r.name)));
    const yes = button('dmYes', '削除する', 'danger'), no = button('dmNo', 'やめる');
    yes.addEventListener('click', () => void remove());
    no.addEventListener('click', () => { asking = false; renderBar(); });
    const buttons = make('div', 'row'); buttons.append(yes, no);
    confirm.replaceChildren(make('p', 'warn', 'この ' + targets.length + ' 件を、ドライブのごみ箱へ移します。この端末の中のものは消えません。ほかの端末からも、自動では送り直されません。'), ul, buttons);
  }
  function render() {
    const auth = o.control.mediaAuth(), ready = !!auth && auth.hasGrant();
    note.textContent = !ready ? 'ログインすると、ドライブに置いてあるデータを種類ごとに確認して、いらないものを消せます。' : status || 'このアプリがドライブに置いたものだけが出ます。';
    reload.hidden = !ready; reload.disabled = working;
    tiles.hidden = lists.hidden = !ready || !rows;
    if (!ready) { bar.hidden = true; return; }
    bar.hidden = false;
    if (rows) {
      const sum = summarize(rows);
      tiles.replaceChildren(...sum.map(s => { const t = make('div', 'dm-tile'); t.append(make('span', 'dm-tile-name', s.label), make('strong', '', s.count + ' 件'), make('span', 'muted', sizeText(s.bytes).replace(/^1 KB$/, s.bytes ? '1 KB' : '0 KB'))); return t; }));
      lists.replaceChildren(...sum.filter(s => s.count + s.localOnly).map(s => {
        const d = make('details', 'dm-cat'); d.open = !closed.has(s.id);
        d.addEventListener('toggle', () => { if (d.open) closed.delete(s.id); else closed.add(s.id); });
        const ul = make('ul'); ul.append(...rows.filter(r => r.category === s.id).map(line));
        d.append(make('summary', '', s.label + '（ドライブ ' + s.count + ' 件' + (s.localOnly ? '・この端末だけ ' + s.localOnly + ' 件' : '') + '）'), ul);
        return d;
      }));
    }
    renderBar();
  }
  del.addEventListener('click', () => { if (picked.size) { asking = true; renderBar(); } });
  reload.addEventListener('click', () => void look());

  /** 欄を開いたとき・ログインしたときに調べる。 */
  function draw() {
    const auth = o.control.mediaAuth(), ready = !!auth && auth.hasGrant(), now = ready ? auth : null;
    if (now !== wasAuth) { wasAuth = now; rows = null; picked.clear(); asking = false; status = ''; shown = false; render(); }
    const open = document.getElementById('below')?.dataset.view === 'drive';
    if (!open) { shown = false; return; }
    if (ready && !shown) { shown = true; void look(); }
  }
  const below = document.getElementById('below');
  if (below && typeof MutationObserver === 'function') new MutationObserver(draw).observe(below, { attributes: true, attributeFilter: ['data-view'] });
  render(); draw();
  return { draw };
}
