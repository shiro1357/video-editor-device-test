// 編集画面の「素材」の欄: 保存庫の一覧・消す・動画を選んで始める／末尾に足す・色の情報の知らせ。page.js から分けた（VS-30）。
// page: 読み書きするのは rows・picks・confirming・deleting・waiting。読むのは ed・seen・tidying。
import { buildInitialProject, frameRateNote } from './materials.js';
import { codeOf, messageFor } from './messages.js';
import { busyElsewhere, editingElsewhere, inspectUse } from './stored-media.js';
import { entryKind, opfsSupport } from '../media-store/index.js';
import { KIND_NAME } from './importing.js';
import { thumbKey } from '../ui2/thumb-cache.js';

/** 1 回に選べる本数（指示書は 2〜5 本。1 本でも始められる）。 */
export const MAX_PICKS = 5;

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、保存庫・枠の係 */
export function createMaterialsPanel(page, { $, setText, say, refresh, redraw, refuse, command, exclusive, leaveText, headFrame, useImage, useBgm, mediaStore, editStore, lastEdit, stripVisuals, newMaterials, newId, pageId, editing, openFailures, hasEdit, askAgain, claim, startAsCurrent, firstPicture, beginOpening, endOpening, onNewProject }) {
  async function refreshList() {
    const box = $('storeList');
    page.deleting = null;
    /** @param {string} text */
    const only = text => { const li = document.createElement('li'); li.className = 'store-item'; const s = document.createElement('span'); s.className = 'name'; s.textContent = text; li.append(s); box.replaceChildren(li); return li; };
    if (!opfsSupport().getDirectory) { only('このブラウザーでは素材の保存場所（OPFS）が使えません。'); return; }
    let list;
    try { list = await mediaStore.list(); } catch (_) { only('素材一覧を読めませんでした。'); return; }
    // 番号は、動画・音・画像で別々に数える
    const count = { video: 0, audio: 0, image: 0 };
    page.rows = list.map((/** @type {any} */ e) => { const kind = entryKind(e), number = ++count[kind], name = KIND_NAME[kind] + ' ' + number; return { id: e.id, number, kind, name, text: name + '（' + (e.size / 1048576).toFixed(1) + ' MB）', entry: e }; });
    page.picks = page.picks.map(p => page.rows.find(r => r.id === p.id)).filter(r => r !== undefined).map(r => ({ id: r.id, number: r.number }));
    if (!page.rows.length) {
      const li = only('素材一覧に動画がありません。');
      const a = document.createElement('a'); a.href = './media-store-probe.html'; a.textContent = '動画を保存庫に入れるページを開く';
      li.append(a);
    } else {
      box.replaceChildren(...page.rows.map(r => {
        const li = document.createElement('li'); li.className = 'store-item';
        const s = document.createElement('span'); s.className = 'name'; s.textContent = r.text;
        const f = document.createElement('small'); f.className = 'ml-file'; f.textContent = r.entry.name || ''; f.hidden = !r.entry.name;
        const b = document.createElement('button'); b.type = 'button'; const [cls, label, spoken] = ROW_BUTTON[r.kind]; b.className = 'btn ' + cls; b.textContent = label; b.setAttribute('aria-label', r.name + spoken);
        if (r.kind === 'image') b.addEventListener('click', () => { void exclusive(async () => { if (!page.ed) say(messageFor('IMAGE_NEEDS_EDIT')); else if (leaveText()) await useImage(r.entry); }); });
        else if (r.kind === 'audio') b.addEventListener('click', () => { void exclusive(async () => { const why = page.ed && page.ed.session.problems(headFrame()).bgmAdd; if (!page.ed) say(messageFor('BGM_NEEDS_EDIT')); else if (why) refuse(why); else if (leaveText()) await useBgm(r.entry); }); });
        else b.addEventListener('click', () => { if (page.picks.length < MAX_PICKS) { page.picks.push({ id: r.id, number: r.number }); page.confirming = ''; refresh(); } });
        const d = document.createElement('button'); d.type = 'button'; d.className = 'btn del'; d.textContent = '消す'; d.setAttribute('aria-label', r.name + ' を消す');
        d.addEventListener('click', () => onDelete(r));
        const n = document.createElement('p'); n.className = 'warn del-note'; n.setAttribute('role', 'status'); n.hidden = true;
        li.dataset.id = r.id;
        li.dataset.key = thumbKey(r.entry);
        li.append(s, f, b, d, n);
        return li;
      }));
    }
    showColorNote();
    redraw();
  }

  /** 一覧の行のボタン: 見た目の名前・表の文・読み上げに足す文 */
  const ROW_BUTTON = Object.freeze({ video: ['pick', '選ぶ', ' を選ぶ'], audio: ['use-bgm', 'BGM に使う', ' を BGM に使う'], image: ['use-image', '場面に足す', ' を場面に足す'] });
  /**
   * 動画を消す。1 回目は、使っているかを調べて知らせるだけ。同じボタンをもう一度押したときに調べ直し、1 回目と同じ様子なら消す。
   * @param {{id: string, number: number, name: string, entry: any}} r
   */
  function onDelete(r) {
    void exclusive(async () => {
      const first = page.deleting && page.deleting.id === r.id ? page.deleting : null;
      page.deleting = null; page.confirming = '';
      setText($('materialStatus'), '');
      await page.tidying;
      const other = await busyElsewhere(navigator.locks);
      if (other) { setText($('materialStatus'), messageFor(other)); return; }
      if (await editingElsewhere(navigator.locks, pageId)) { setText($('materialStatus'), messageFor('OTHER_EDITING')); return; } // 別の画面の、まだ書いていない編集・元に戻す分が使っているかもしれない
      if (page.ed) await page.ed.saver.flush(); // 書いていない編集があれば、先に枠へ入れる（だめでも、今の編集は usesMedia で調べる）
      const project = page.ed ? page.ed.session.project : null;
      const use = await inspectUse({ entry: r.entry, mediaStore, editStore, isEditing: page.ed ? page.ed.session.usesMedia : undefined, kept: (lastEdit.read() || { project: null }).project });
      if (use.kind === 'editing' || !first || first.stamp !== use.stamp || first.project !== project) { page.deleting = { id: r.id, kind: use.kind, stamp: use.stamp, project }; return; }
      let gone = true;
      try { await mediaStore.remove(r.id); } catch (_) { gone = false; }
      await refreshList();
      setText($('materialStatus'), gone ? r.name + ' を消しました。' : messageFor('DELETE_FAILED'));
      if (gone) await stripVisuals.forget(r.entry, page.rows.map(x => x.entry));
    });
  }

  /** 選んだ動画を順に開く。1 本でも開けなければ null（今の編集はそのまま）。 @param {any} materials */
  async function openPicks(materials) {
    const out = [];
    for (const p of page.picks) {
      setText($('materialStatus'), '動画 ' + p.number + ' を調べています…');
      try { out.push(await materials.open(p)); } catch (e) {
        const code = codeOf(e);
        openFailures[code] = (openFailures[code] || 0) + 1;
        setText($('materialStatus'), '動画 ' + p.number + ' を開けませんでした: ' + messageFor(code) + (page.ed ? '（今の編集はそのままです）' : ''));
        return null;
      }
    }
    return out;
  }
  function showColorNote() {
    const n = page.ed ? [...new Set(page.ed.list.filter(m => m.color === 'unknown').map(m => { const r = page.rows.find(x => x.id === m.storeId); return r ? r.number : m.number; }))].sort((a, b) => a - b) : [];
    $('colorNote').hidden = n.length === 0;
    setText($('colorNote'), n.length ? n.map(x => '動画 ' + x).join('、') + ': 色の情報が無い動画です。書き出すときは、今見えている色のままになります' : '');
  }
  const onStart = () => {
    if (hasEdit() && page.confirming !== 'start') { askAgain('start'); return; }
    const before = page.confirming === 'start' ? page.seen : null;
    page.confirming = '';
    void exclusive(async () => {
      const c = await claim(before);
      if (c.state === 'ask') { askAgain('start'); return; }
      if (c.state === 'changed') { setText($('materialStatus'), messageFor('SLOT_CHANGED')); return; }
      const materials = newMaterials();
      await editing.hold(); // 動画を調べている間に、ほかの画面に消されないように
      try {
        const list = await openPicks(materials);
        if (!list) return;
        const project = buildInitialProject(list, newId, page.newName);
        onNewProject(project.projectId);
        await beginOpening();
        const code = await startAsCurrent({ project, materials, list, rateNote: frameRateNote, claimed: c.token });
        if (code) { setText($('materialStatus'), messageFor(code)); say(messageFor(code)); return; }
        say(null);
        await firstPicture(); // 映らなければ、理由が上に出る
        page.picks = []; page.waiting = null;
        showColorNote();
        setText($('materialStatus'), list.length + ' 本を並べました。');
        window.scrollTo(0, 0);
      } finally { endOpening(); }
    });
  };
  const onAppend = () => { void exclusive(async () => {
    if (!page.ed) return;
    const list = await openPicks(page.ed.materials);
    if (!list || !page.ed) return;
    let n = 0;
    for (const m of list) {
      // 番号 2（文字のある編集）では、足す動画の音の情報も要る
      const audioStreams = page.ed && page.ed.session.project.schemaVersion !== 1 ? await page.ed.materials.audioOf(m) : null;
      if (!page.ed || !command((s, frame) => s.append(s.project.schemaVersion !== 1 ? { ...m.input, audioStreams: audioStreams || m.audioStreams || undefined } : m.input, frame))) break;
      page.ed.list.push(m); n++; }
    page.picks = page.picks.slice(n);
    showColorNote();
    setText($('materialStatus'), n === list.length ? n + ' 本を末尾に足しました。' : n + ' 本を足しました。残りは足せませんでした（理由は上に出ています）。');
  }); };

  return { refreshList, showColorNote, onStart, onAppend };
}
