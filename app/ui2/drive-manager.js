// ドライブの設定の中の「ドライブのデータ」: 何が置いてあるかを種類ごとに見て、選んで消す。ホームの「ドライブの管理」からも開く。表示は textContent だけ。
// 決まり: ドライブを読むのは、この欄を開いたときと「調べ直す」だけ。消すのは、選んで確かめてから、ドライブのごみ箱へ移すだけ。この端末のものは消さない。
import { createLocalLibrary } from '../share/library-local.js';
import { packItem } from '../share/library-sync.js';
import { createPresetStore } from '../presets/index.js';
import { sharedFontLibrary } from '../fonts/index.js';
import { tachieStore } from '../tachie/shared.js';
import { driveName, sizeText, textOf } from '../editor/drive-media-panel.js';
import { CATEGORIES, buildRows, projectRows, removeRows, shasOf, summarize } from './drive-manager-model.js';

const make = (/** @type {string} */ tag, /** @type {string} */ cls = '', /** @type {string} */ text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return /** @type {any} */ (e); };
const button = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ cls = '') => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.id = id; return b; };
const WHERE = /** @type {Record<string, string>} */ ({ both: 'この端末にもある', drive: 'ドライブ', local: 'この端末だけ' });
const dateText = (/** @type {any} */ v) => { const d = new Date(v); return v && !Number.isNaN(d.getTime()) ? d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() : ''; };

/**
 * 欄が無い画面（editor.html）では、何もしない。
 * @param {{control: any, createMedia: (auth: any) => any, library: any, mediaStore: any, settings: any, newId: () => string, isBusy: () => boolean,
 *   openProject: () => any, uploadProject: (projectId: string) => Promise<string>, removeProject: (projectId: string) => Promise<boolean>, refreshMedia: () => Promise<any>}} o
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
  const upload = button('dmUpload', '', 'main'), drop = button('dmDeviceDelete', '', 'danger');
  const actions = make('div', 'row'); actions.append(upload, del, drop);
  bar.append(actions, confirm);
  // 全体か、プロジェクトごとか
  const modeAll = button('dmAll', '全体'), modeOne = button('dmByProject', 'プロジェクトごと');
  const modes = make('div', 'row dm-modes'); modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', '表示のしかた'); modes.append(modeAll, modeOne);
  const select = make('select'); select.id = 'dmProject'; select.setAttribute('aria-label', 'プロジェクト');
  box.append(make('h3', '', 'ドライブのデータ'), note, modes, select, tiles, lists, bar, reload);
  before.before(box);

  /** @type {any[]|null} */ let rows = null;
  /** @type {Set<string>} */ const picked = new Set();
  /** @type {Set<string>} */ const closed = new Set();
  /** 'all' か 'project' */ let mode = 'all', chosen = '';
  /** 確かめている操作 'drive'|'upload'|'device' */ let action = 'drive';
  /** プロジェクトごとに使っている指紋 @type {Map<string, Set<string>>} */ const uses = new Map();
  let working = false, asking = false, status = '', wasAuth = /** @type {any} */ (null), shown = false;
  const parts = () => o.control.homeParts();
  const local = () => createLocalLibrary({ storage: window.localStorage, presets: createPresetStore(), fonts: sharedFontLibrary(), tachie: typeof indexedDB === 'undefined' ? null : tachieStore, newId: o.newId });

  async function localSettings() {
    const out = [];
    try {
      for (const e of /** @type {any[]} */ (await local().list())) out.push(e.kind === 'item' ? { sha256: (await packItem(e.type, e.item)).sha256, type: e.type, name: e.item.name, entry: e } : { sha256: e.sha256, type: e.kind, name: e.name, entry: e });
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
        uses.clear();
        for (const x of lib.status === 'ok' ? lib.items : []) {
          if (x.unreadable) continue;
          const open = o.openProject(), found = open?.projectId === x.projectId ? { status: 'ok', doc: { project: open } } : await o.library.peek(x.projectId);
          if (found.status === 'ok') uses.set(x.projectId, shasOf(found.doc.project));
        }
        status = edits.complete === false || media.complete === false ? '全部は読めませんでした。出ているもののほかにも、あるかもしれません。' : '';
      }
    } catch (_) { rows = null; status = '調べられませんでした。' + textOf('error'); }
    for (const key of [...picked]) if (!rows?.some(r => r.key === key && (r.del || r.up || r.local))) picked.delete(key);
    working = false; render();
    await loadUses();
  }

  /** この端末に無いプロジェクトを選んだとき: ドライブの編集データを読んで、使っている素材を知る。 */
  async function loadUses() {
    const p = parts(), row = rows?.find(r => r.category === 'edit' && r.projectId === chosen && r.del?.type === 'edit');
    if (mode !== 'project' || !chosen || uses.has(chosen) || !p || !row) return;
    const id = chosen;
    try {
      const r = await p.storage.load({ id: row.del.ids[0] });
      if (r.status === 'ok') { uses.set(id, shasOf(r.doc.project)); render(); } else { status = 'このプロジェクトの中身を読めませんでした。' + textOf(r.status); render(); }
    } catch (_) { status = 'このプロジェクトの中身を読めませんでした。' + textOf('error'); render(); }
  }
  /** 今の表示に出す行。 @returns {any[]} */
  const shownRows = () => (!rows ? [] : mode === 'all' ? rows : projectRows(rows, chosen, uses.get(chosen) || new Set()));
  /** プロジェクトの名前（一覧の順） */
  const projectList = () => [...new Map((rows || []).filter(r => r.category === 'edit' && r.del?.type !== 'copy').map(r => [r.projectId, r.name + (r.where === 'local' ? '（この端末だけ）' : r.where === 'drive' ? '（ドライブ）' : '')]))];
  const TARGET = /** @type {Record<string, string>} */ ({ drive: 'del', upload: 'up', device: 'local' });
  const targetsOf = (/** @type {string} */ a) => shownRows().filter(r => picked.has(r.key) && r[TARGET[a]]);

  /** この端末だけのものを、ドライブへ送る。 */
  async function send() {
    const p = parts(), auth = o.control.mediaAuth();
    if (!p || !auth || working || o.isBusy()) return;
    const targets = targetsOf('upload'), client = o.createMedia(auth);
    let done = 0, failed = 0, reason = '';
    working = true; asking = false; status = 'ドライブへ送っています…'; render();
    for (const row of targets) {
      const up = row.up;
      try {
        if (up.type === 'edit') {
          if (o.settings.destination(up.projectId) !== 'drive') { failed++; reason = '保存先が NAS のプロジェクトは送れません。'; continue; }
          const r = await o.uploadProject(up.projectId);
          if (r === 'ok') done++; else { failed++; reason = textOf(r); }
          continue;
        }
        let source, input;
        if (up.type === 'media') {
          const { file } = await o.mediaStore.open(up.id);
          source = file;
          input = { name: driveName(up.name, up.mime), kind: up.kind, sha256: up.sha, ...(up.mime ? { mimeType: up.mime } : {}) };
        } else {
          const e = up.entry;
          if (e.kind === 'item') { source = new Blob([(await packItem(e.type, e.item)).bytes]); input = { name: e.type + '-' + String(e.item.name || '') + '.json', kind: 'item', sha256: up.sha, mimeType: 'application/json' }; }
          else { source = await e.blob(); input = { name: e.name, kind: e.kind, sha256: up.sha }; }
        }
        if (!source) { failed++; reason = textOf('source-error'); continue; }
        await p.removed?.clear('sha:' + up.sha);
        const blob = source, r = await client.upload({ ...input, allowUnknownSpace: true, source: { size: blob.size, read: async (/** @type {number} */ a, /** @type {number} */ b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()) },
          onProgress: (/** @type {any} */ x) => { note.textContent = row.name + ' を送っています… ' + Math.floor(100 * x.done / x.total) + ' %'; } });
        if (['saved', 'exists', 'saved-unverified'].includes(r.status)) { done++; if (up.type === 'media') { o.settings.setRemovedMedia(up.sha + ':' + up.size, false); o.settings.setSentMedia(up.sha + ':' + up.size, r.status !== 'saved-unverified'); } }
        else { failed++; reason = textOf(r.status); }
      } catch (_) { failed++; reason = textOf('error'); }
    }
    picked.clear(); working = false;
    await look();
    status = done + ' 件をドライブへ送りました。' + (failed ? failed + ' 件は送れませんでした。' + reason : '');
    render();
  }

  /** この端末から消す（プロジェクトごとの表示だけ）。 */
  async function removeFromDevice() {
    if (working || o.isBusy()) return;
    const targets = targetsOf('device').sort((a, b) => Number(b.category === 'edit') - Number(a.category === 'edit'));
    let done = 0, failed = 0, used = 0;
    working = true; asking = false; status = 'この端末から消しています…'; render();
    for (const row of targets) {
      try {
        if (row.local.type === 'edit') { if (await o.removeProject(row.local.projectId)) done++; else failed++; continue; }
        // 開いている編集が使っている素材は、消さない
        if (shasOf(o.openProject()).has(row.sha)) { used++; continue; }
        for (const id of row.local.ids) await o.mediaStore.remove(id);
        done++;
      } catch (_) { failed++; }
    }
    try { await o.refreshMedia(); } catch (_) { /* 一覧は次に開いたときに直る */ }
    picked.clear(); working = false;
    await look();
    status = done + ' 件をこの端末から消しました。' + (used ? used + ' 件は、開いている編集で使っているので消していません。' : '') + (failed ? failed + ' 件は消せませんでした。' : '');
    render();
  }

  async function remove() {
    const p = parts(), auth = o.control.mediaAuth();
    if (!p?.removed || !auth || !rows || working || o.isBusy()) return;
    const targets = targetsOf('drive');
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
    const check = make('input'); check.type = 'checkbox'; check.disabled = !(row.del || row.up || (mode === 'project' && row.local)) || working; check.checked = picked.has(row.key);
    check.addEventListener('change', () => { if (check.checked) picked.add(row.key); else picked.delete(row.key); asking = false; renderBar(); });
    const text = make('span', 'dm-text');
    const shared = mode === 'project' && row.category !== 'edit' && [...uses].some(([id, set]) => id !== chosen && set.has(row.sha));
    text.append(make('span', 'dm-name', row.name), make('span', 'dm-info muted', [row.note, row.size === null ? '' : sizeText(row.size), dateText(row.date), shared ? 'ほかのプロジェクトでも使用' : ''].filter(Boolean).join('・')));
    label.append(check, text, make('span', 'dm-where dm-' + row.where, WHERE[row.where]));
    li.append(label);
    return li;
  }
  function renderBar() {
    const counts = { drive: targetsOf('drive').length, upload: targetsOf('upload').length, device: mode === 'project' ? targetsOf('device').length : 0 };
    const any = counts.drive + counts.upload + counts.device;
    upload.textContent = 'ドライブにアップロード（' + counts.upload + '）'; upload.hidden = !counts.upload;
    del.textContent = any ? 'ドライブから削除（' + counts.drive + '）' : 'まず、上の一覧で選んでください'; del.hidden = !!any && !counts.drive;
    drop.textContent = 'この端末から削除（' + counts.device + '）'; drop.hidden = !counts.device;
    upload.disabled = drop.disabled = working; del.disabled = working || !counts.drive;
    actions.hidden = !rows || asking;
    confirm.hidden = !asking;
    if (!asking || !rows) return;
    const targets = targetsOf(action), ul = make('ul');
    ul.append(...targets.map(r => make('li', '', (CATEGORIES.find(c => c[0] === r.category)?.[1] || '') + ': ' + r.name)));
    const lost = targets.filter(r => r.where === 'local').length;
    const message = action === 'drive' ? 'この ' + targets.length + ' 件を、ドライブのごみ箱へ移します。この端末の中のものは消えません。ほかの端末からも、自動では送り直されません。'
      : action === 'upload' ? 'この ' + targets.length + ' 件を、ドライブへ送ります。編集データは、そのプロジェクトの「ドライブに自動で同期」もオンになります。'
        : 'この ' + targets.length + ' 件を、この端末から消します。' + (lost ? 'うち ' + lost + ' 件はドライブに無いので、消すと元に戻せません。' : 'ドライブのものは残ります。') + (targets.some(r => r.category !== 'edit' && [...uses].some(([id, set]) => id !== chosen && set.has(r.sha))) ? 'ほかのプロジェクトで使っている素材があります。消すと、そちらで素材が足りなくなります。' : '');
    const yes = button('dmYes', action === 'upload' ? 'アップロードする' : '削除する', action === 'upload' ? 'main' : 'danger'), no = button('dmNo', 'やめる');
    yes.addEventListener('click', () => void (action === 'upload' ? send() : action === 'device' ? removeFromDevice() : remove()));
    no.addEventListener('click', () => { asking = false; renderBar(); });
    const buttons = make('div', 'row'); buttons.append(yes, no);
    confirm.replaceChildren(make('p', action === 'upload' ? '' : 'warn', message), ul, buttons);
  }
  function render() {
    const auth = o.control.mediaAuth(), ready = !!auth && auth.hasGrant();
    note.textContent = !ready ? 'ログインすると、ドライブに置いてあるデータを種類ごとに確認して、いらないものを消せます。' : status || 'このアプリがドライブに置いたものだけが出ます。';
    reload.hidden = !ready; reload.disabled = working;
    tiles.hidden = lists.hidden = modes.hidden = !ready || !rows;
    select.hidden = !ready || !rows || mode !== 'project';
    modeAll.setAttribute('aria-pressed', String(mode === 'all')); modeOne.setAttribute('aria-pressed', String(mode === 'project'));
    if (!ready) { bar.hidden = true; return; }
    bar.hidden = false;
    if (rows) {
      const projects = projectList();
      if (!projects.some(([id]) => id === chosen)) { const open = o.openProject()?.projectId; chosen = projects.some(([id]) => id === open) ? open : projects[0]?.[0] || ''; }
      select.replaceChildren(...projects.map(([id, name]) => { const e = make('option', '', name); e.value = id; return e; }));
      select.value = chosen;
      const shown = shownRows(), sum = summarize(shown);
      tiles.replaceChildren(...sum.map(s => { const t = make('div', 'dm-tile'); t.append(make('span', 'dm-tile-name', s.label), make('strong', '', s.count + ' 件'), make('span', 'muted', sizeText(s.bytes).replace(/^1 KB$/, s.bytes ? '1 KB' : '0 KB'))); return t; }));
      lists.replaceChildren(...sum.filter(s => s.count + s.localOnly).map(s => {
        const d = make('details', 'dm-cat'); d.open = !closed.has(s.id);
        d.addEventListener('toggle', () => { if (d.open) closed.delete(s.id); else closed.add(s.id); });
        const ul = make('ul'); ul.append(...shown.filter(r => r.category === s.id).map(line));
        d.append(make('summary', '', s.label + '（ドライブ ' + s.count + ' 件' + (s.localOnly ? '・この端末だけ ' + s.localOnly + ' 件' : '') + '）'), ul);
        return d;
      }));
    }
    renderBar();
  }
  for (const [b, a] of /** @type {const} */ ([[del, 'drive'], [upload, 'upload'], [drop, 'device']])) b.addEventListener('click', () => { if (targetsOf(a).length) { action = a; asking = true; renderBar(); } });
  /** 表示を替えたら、選び直してもらう。 */
  const switchView = () => { picked.clear(); asking = false; render(); void loadUses(); };
  modeAll.addEventListener('click', () => { mode = 'all'; switchView(); });
  modeOne.addEventListener('click', () => { mode = 'project'; switchView(); });
  select.addEventListener('change', () => { chosen = select.value; switchView(); });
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
