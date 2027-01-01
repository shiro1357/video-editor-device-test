// 「ドライブの状態」: 編集データが保存されているか、素材がこの端末・ドライブのどちらにあるかを 1 か所で見る（D-165）。表示は textContent だけ。
// 決まり:
// - ドライブを読むのは、「素材の状態を調べる」を押したときだけ。
// - 消すのは、ドライブの素材を「ごみ箱へ移す」だけ。1 回目は確かめ、同じボタンをもう一度押したときに移す。端末の素材と編集データは変えない。
// - ここから消した素材は、自動では送り直さない（控え removedMedia。手で送れば戻る）。
import { entryKind } from '../media-store/index.js';
import { usedAssets } from '../edit-store/match-media.js';
import { createThumbCache, thumbKey } from '../ui2/thumb-cache.js';
import { sizeText, textOf } from './drive-media-panel.js';

const KIND_TEXT = Object.freeze({ video: '動画', audio: '音', image: '画像', export: '書き出し' });
const FROM_DRIVE = Object.freeze({ video: 'video', bgm: 'audio', photo: 'image', export: 'export' });
const STATE_TEXT = Object.freeze({ both: '両方にある', local: 'この端末だけ', drive: 'ドライブだけ', unknown: 'ドライブは未確認' });
/** 時刻の表し方。 @param {number} ms */
const clock = ms => { const d = new Date(ms), two = (/** @type {number} */ n) => String(n).padStart(2, '0'); return (d.toDateString() === new Date().toDateString() ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + d.getHours() + ':' + two(d.getMinutes()); };

/** 編集データの保存の状態の 1 行。 @param {any} view cloud-control.js の view() @param {boolean} has 編集を開いているか */
export function editStateText(view, has) {
  const head = '編集データ: ';
  if (!has) return head + '編集を開いていません。';
  if (view.kind === 'nas') return head + '保存先は NAS です。';
  if (view.kind === 'off') return head + 'この端末だけ（ドライブ保存は使っていません）';
  const at = view.sentAt ? '（' + clock(view.sentAt) + '）' : '';
  if (!view.sentAt && !view.linkId) return head + 'この端末だけ' + (view.granted ? '' : '（ログインすると、保存の状態が分かります）');
  return head + (view.unsent ? '未保存の変更あり' + (view.sentAt ? '（最後の保存 ' + clock(view.sentAt) + '）' : '') : '保存済み' + at);
}

/**
 * この端末の素材と、ドライブの素材を、同じ中身どうしで 1 行にまとめる。
 * @param {any[]} entries 保存庫の一覧（新しい順） @param {any[]|null} drive ドライブの一覧（まだ調べていなければ null） @param {any} project
 */
export function statusRows(entries, drive, project) {
  /** @type {Map<string, any>} */ const out = new Map();
  const assets = new Map((project ? usedAssets(project) : []).map((/** @type {any} */ a) => [thumbKey(a.fingerprint), a]));
  const count = { video: 0, audio: 0, image: 0 };
  for (const e of entries) {
    const kind = entryKind(e), key = thumbKey(e), number = ++count[kind];
    if (!out.has(key)) out.set(key, { key, kind, label: KIND_TEXT[kind] + ' ' + number, file: e.name || '', size: e.size, local: true, ids: /** @type {string[]} */ ([]), used: assets.has(key) });
  }
  for (const f of drive || []) {
    const kind = /** @type {any} */ (FROM_DRIVE)[f.kind];
    if (!kind) continue; // 保存した設定・フォントなどは、素材ではない
    const key = thumbKey(f);
    let row = out.get(key);
    if (!row) { row = { key, kind, label: /** @type {any} */ (KIND_TEXT)[kind], file: f.name, size: f.size, local: false, ids: [], used: assets.has(key) }; out.set(key, row); }
    if (!row.file) row.file = f.name;
    row.ids.push(f.id);
  }
  return [...out.values()].map(r => ({ ...r, state: drive === null ? 'unknown' : !r.ids.length ? 'local' : r.local ? 'both' : 'drive' }));
}

/**
 * @param {{$: (id: string) => any, control: any, mediaStore: any, settings: any, getProject: () => any, getClient: () => any, isBusy: () => boolean, isExporting: () => boolean,
 *   onChecked: (key: string, onDrive: boolean) => void, redraw: () => void}} o
 */
export function createDriveStatus(o) {
  const { $ } = o;
  const make = (/** @type {string} */ tag, /** @type {Record<string, any>} */ props, /** @type {any[]} */ ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
  const set = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  const state = make('p', { id: 'driveEditState', className: 'state' });
  const check = make('button', { type: 'button', className: 'btn', id: 'driveStatusBtn', textContent: '素材の状態を調べる', disabled: true });
  const note = make('p', { id: 'driveStatusText', className: 'muted', role: 'status' });
  const list = make('ul', { id: 'driveStatusList', className: 'store-list ds-list' });
  const box = make('div', { id: 'driveStatus', className: 'drive-media' }, make('h3', { textContent: 'ドライブの状態' }), state, make('div', { className: 'row' }, check), note, list);
  ($('accountBox') || $('driveMedia')).before(box);
  const thumbs = createThumbCache();

  /** @type {any[]} */ let entries = [];
  /** @type {any[]|null} */ let drive = null;
  /** 調べた・読んだときの窓口（替わったら、前の結果は使わない） @type {any} */ let from = null;
  /** 2 回目の押下を待っている素材 */ let asking = '';
  let working = false, ready = false, listKey = '', shownBefore = false;

  async function readLocal() {
    try { entries = await o.mediaStore.list(); } catch (_) { entries = []; }
    drawRows();
  }
  function drawRows() {
    const rows = statusRows(entries, drive, o.getProject()), off = working || o.isBusy() || !ready;
    const key = JSON.stringify([rows.map(r => [r.key, r.state, r.label, r.file, r.used]), asking, off]);
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren(...rows.map(r => {
      const picture = thumbs.image(r.key) || make('span', { className: 'ds-none', textContent: /** @type {any} */ (KIND_TEXT)[r.kind] });
      const badge = make('span', { className: 'ds-badge ds-' + r.state, textContent: /** @type {any} */ (STATE_TEXT)[r.state] });
      const li = make('li', { className: 'store-item ds-row' }, picture,
        make('span', { className: 'ds-text' }, make('strong', { textContent: r.file || r.label }), make('small', { textContent: (r.file ? r.label + '・' : '') + sizeText(r.size) + (r.used ? '・今の編集で使用' : '') })), badge);
      if (r.ids.length) {
        const again = asking === r.key, b = make('button', { type: 'button', className: 'btn del', textContent: again ? 'もう一度押して消す' : 'ドライブから消す', disabled: off });
        b.setAttribute('aria-label', (r.file || r.label) + ' をドライブから消す');
        b.addEventListener('click', () => { void remove(r); });
        li.append(b);
        if (again) li.append(make('p', { className: 'warn del-note', textContent: 'ドライブのごみ箱へ移します（30 日ほどは、ドライブ側で戻せます）。' + (r.local ? 'この端末の素材はそのままです。' : 'この端末には無いので、ほかの端末に無ければ、この素材は使えなくなります。') + (r.used ? '今の編集で使っています。' : '') }));
      }
      return li;
    }));
  }

  async function look() {
    const client = o.getClient();
    if (!client || working) return;
    working = true; asking = ''; set(note, 'ドライブを調べています…'); drawRows(); check.disabled = true;
    let text;
    try {
      const r = await client.list();
      if (o.getClient() !== client) text = '';
      else if (r.status !== 'ok') { drive = null; text = '調べられませんでした。' + textOf(r.status); }
      else {
        drive = r.entries; from = client;
        text = r.complete === false ? '全部は読めませんでした。出ているもののほかにも、ドライブに素材があるかもしれません。' : '調べました（' + clock(Date.now()) + '）。';
        entries = await o.mediaStore.list();
        const there = new Set(r.entries.map(thumbKey)), sure = new Set(r.entries.filter((/** @type {any} */ f) => f.checked === true).map(thumbKey));
        for (const e of entries) if (sure.has(thumbKey(e))) o.onChecked(thumbKey(e), true); else if (r.complete !== false && !there.has(thumbKey(e))) o.onChecked(thumbKey(e), false);
      }
    } catch (_) { drive = null; text = '調べられませんでした。' + textOf('error'); }
    working = false; set(note, text); o.redraw();
  }

  /** @param {{key: string, ids: string[], file: string, label: string}} r */
  async function remove(r) {
    const client = o.getClient();
    if (!client || working || o.isBusy()) return;
    if (asking !== r.key) { asking = r.key; drawRows(); return; }
    asking = ''; working = true; set(note, 'ドライブのごみ箱へ移しています…'); drawRows();
    let failed = '', gone = 0;
    const before = o.settings.removedMedia().includes(r.key);
    try {
      // 自動の送信が、消したそばから送り直さないように、先に控える
      o.settings.setRemovedMedia(r.key, true);
      // ほかの端末も自動で送り直さないように、ドライブに記録を置く
      await o.control.homeParts?.()?.removed?.add('sha:' + r.key.replace(/^sha256:/, '').split(':')[0]);
      for (const id of r.ids) {
        const x = await client.trash({ id });
        if (x.status !== 'ok' && x.status !== 'not-found') { failed = textOf(x.status); break; }
        gone++;
        if (drive) drive = drive.filter(f => f.id !== id);
      }
    } catch (_) { failed = textOf('error'); }
    if (!failed) o.onChecked(r.key, false);
    else if (!gone && !before) o.settings.setRemovedMedia(r.key, false); // 1 つも移せなければ、控えを戻す
    working = false;
    set(note, failed ? '消せませんでした。' + failed : (r.file || r.label) + ' を、ドライブのごみ箱へ移しました。');
    o.redraw();
  }

  check.addEventListener('click', () => { void look(); });
  // 欄を開いたとき（ほかに画面の更新が無くても）、この端末の素材を読み直す
  const drawer = $('below');
  if (drawer && typeof MutationObserver === 'function') new MutationObserver(() => o.redraw()).observe(drawer, { attributes: true, attributeFilter: ['data-view'] });

  return {
    /** 送った・取り戻したあと: この端末の一覧を読み直し、前に調べていれば、ドライブも調べ直す。 */
    async changed() {
      if ($('below')?.dataset.view !== 'drive') { if (drive !== null) { drive = null; set(note, ''); } return; } // 閉じている間に変わったら、前の結果は使わない
      await readLocal(); if (drive !== null) await look();
    },
    /** 消している・調べている途中か（この間は、送る・取り戻すを始めない）。 */
    working: () => working,
    /** 画面の更新のたびに呼ばれる。 @param {boolean} on ログインしていて、通信してよい */
    draw(on) {
      ready = on;
      const view = o.control.view(), client = o.getClient();
      if (from && client !== from) { from = null; drive = null; asking = ''; set(note, ''); }
      set(state, editStateText(view, !!o.getProject()));
      check.disabled = !on || working || o.isBusy();
      check.hidden = !client || view.kind === 'nas';
      const shown = $('below')?.dataset.view === 'drive';
      if (shown && !shownBefore) { asking = ''; void readLocal(); } else if (shown) drawRows();
      shownBefore = shown;
    }
  };
}
