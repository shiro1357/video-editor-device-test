// 編集画面の、保存した編集を開く・枠を動かす: 枠の読み直し・入れ替える前の確かめ・新しい編集を今の編集にする・保存した編集やドライブの編集を開く。page.js から分けた（VS-30）。
// page: 読み書きするのは slots・opening・switching・confirming・seen・waiting。読むのは ed・busy・closed・standardPx。
import { md5 } from '../cloud-store/md5.js';
import { createEditLibrary, createIdbBackend, CURRENT, editFileText, PREVIOUS, readEditFile } from '../edit-store/index.js';
import { receiveFromDrive } from '../share/incoming.js';
import { usToFrame } from '../edit-core/index.js';
import { createCloudSettings } from './cloud-settings.js';
import { restoredRateNote } from './materials.js';
import { codeOf, messageFor } from './messages.js';
import { prepareOpen } from './prepare-open.js';

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、保存庫・枠・記録の係 */
export function createSlotsOpen(page, { $, setText, say, note, refresh, redraw, exclusive, showColorNote, showMissing, openEditor, noteView, leaveTextPanel, unreadableText, newMaterials, mediaStore, editStore, storageLog, openingMark, editing, timelineReady, beforeDrop }) {
  /** 消されにくくする依頼を、もう出したか */
  let persistAsked = false;
  function hasEdit() { return !!page.ed || page.slots.current !== 'empty'; }
  /** 1 回目に押したときの、枠の様子を覚える（別の画面が変えていることがあるので、押したときに読み直す）。 */
  function seenSlots() { return { mark: page.ed && page.ed.mark, token: page.ed ? null : refreshSlots() }; }
  /** もう一度押してもらう。 @param {'start'|'file'} what */
  function askAgain(what) { page.confirming = what; page.seen = seenSlots(); refresh(); }
  /**
   * 今の編集を 1 つ前へ移してよいかを、枠を読み直して確かめる。before: 1 回目の様子（聞いていなければ null）。
   * ok なら token を startAsCurrent に渡す（入れ替える瞬間にも、もう一度比べる）。ask: 聞いていないのに編集があった。changed: 確かめたときと違う。
   * @param {any} before @returns {Promise<{state: 'ok'|'ask'|'changed', token?: any}>}
   */
  async function claim(before) {
    const mark = page.ed && page.ed.mark;
    if (before && before.mark !== mark) return { state: 'changed' };
    if (before && mark) return { state: 'ok', token: { mark } }; // 開いている編集の枠は、自動保存の係が saveToken で見張っている
    const first = before ? await before.token : null, now = await refreshSlots();
    if (before ? now !== first : hasEdit()) return { state: before ? 'changed' : 'ask' };
    return { state: 'ok', token: { mark: null, token: now } };
  }
  /** 編集を開き始める・開き終わった（印と鍵）。鍵を持ってから印を付ける: ほかの画面が、印だけを見て「止まった」と間違えないように。 */
  const beginOpening = async () => { await editing.hold(); openingMark.set(); };
  const endOpening = () => { openingMark.clear(); if (!page.ed) editing.drop(); };
  /** 枠を読み直す。 @returns {Promise<string|null|undefined>} 今の枠の saveToken */
  async function refreshSlots() {
    const [c, p] = /** @type {any[]} */ (await Promise.all([editStore.load(CURRENT), editStore.load(PREVIOUS)]));
    page.slots = { current: c.status, previous: p.status, token: c.token, broken: c.status === 'unreadable' && c.reason === 'invalid' };
    redraw();
    return c.token;
  }
  /** 枠への書き込みが 1 回終わった。最初に保存できたときだけ、消されにくくする依頼を出す（断られても続ける）。 @param {{status: string, ms: number}} r */
  function wrote(r) {
    storageLog.write(r);
    if (r.status !== 'saved' || persistAsked) return;
    persistAsked = true;
    void mediaStore.requestPersist().then(x => storageLog.persist(x));
  }
  /** 今の編集を離れる前: まだ書いていない分を書く。だめなら理由の code。 */
  async function leaveCurrent() {
    if (!page.ed) return null;
    if (!leaveTextPanel()) return 'TEXT_NOT_ENTERED';
    noteView();
    if (await page.ed.saver.flush()) return null;
    return page.ed.saver.status().state === 'conflict' ? 'CONFLICT_FIRST' : 'UNSAVED_CURRENT';
  }
  /** いまの枠の saveToken。 */
  const currentToken = async () => (page.ed ? page.ed.saver.token() : (await editStore.load(CURRENT)).token);
  /** 枠を動かす。 @param {() => Promise<any>} fn */
  async function moveSlots(fn) {
    const t0 = performance.now(), r = await fn();
    wrote({ status: r.status, ms: performance.now() - t0 });
    if (r.status === 'conflict' && page.ed) page.ed.saver.markConflict(page.ed.session.project);
    return r;
  }
  /** ドライブから受け取るときに使う、編集の一覧の窓口（使うときに作る） @type {any} */ let library = null;
  const cloudSettings = createCloudSettings(() => window.localStorage);
  /**
   * ドライブから読んだ編集を、今の枠と一覧の 1 本の両方に入れる（VS-66-share）。一覧が「分かれています」にならないように。
   * 端末に送っていない直しがある（differs）・一覧に書けないときは null（呼ぶ側が、今までどおり枠だけを入れ替える。前の内容は残る）。
   * @param {any} project @param {string|null} token
   */
  async function receive(project, token) {
    library ||= createEditLibrary({ backend: createIdbBackend(), newToken: () => crypto.randomUUID(), newId: () => 'project-' + crypto.randomUUID(), otherScreen: async () => false }); // ほかの画面は、今までどおり saveToken で見分ける
    const r = await receiveFromDrive({ library, store: editStore, project, expectedToken: token ?? null, record: cloudSettings.link(project.projectId), buildText: editFileText, md5 });
    if (r.status === 'ok') return { status: 'saved', token: r.token, savedAt: r.doc.savedAt };
    return r.status === 'conflict' ? { status: 'conflict' } : null;
  }
  /** 新しい編集を「今の編集」にする（前のものは 1 つ前へ）。できたら null、だめなら理由の code（今の編集はそのまま）。 @param {any} o openEditor の入力（saver を除く）と、claimed: claim() の token（確かめたときの枠。違っていたら入れ替えない） */
  async function startAsCurrent(o) {
    page.switching = true;
    try {
      const stop = await leaveCurrent();
      if (stop) return stop;
      const keep = await beforeDrop(); // 上書きで消える「1 つ前」を、先に編集の一覧に残す（VS-38）
      if (keep) return keep;
      // 確かめたときに開いていた編集を、この画面で片付けたあとなら、そのとき書き終えた枠
      const token = page.ed ? page.ed.saver.token() : o.claimed.mark && page.closed && page.closed.mark === o.claimed.mark ? page.closed.token : o.claimed.token;
      const r = await moveSlots(async () => (o.how === 'cloud' && await receive(o.project, token)) || editStore.replace({ project: o.project, expectedToken: token }));
      if (r.status === 'conflict') { await refreshSlots(); return page.ed ? 'CONFLICT_FIRST' : 'SLOT_CHANGED'; }
      if (r.status !== 'saved' && page.ed) return 'UNSAVED_CURRENT';
      // 保存できない端末でも編集は始められる。最初に書けたときに、前のものを 1 つ前へ移す
      await openEditor({ ...o, saver: r.status === 'saved' ? { token: r.token, savedAt: r.savedAt } : { token, unsaved: { project: o.project, moveCurrent: true, reason: r.status } } });
      await refreshSlots();
      return null;
    } finally { page.switching = false; }
  }
  /** 最初の絵が出る（または失敗する）まで待つ。 */
  const firstPicture = async () => { if (page.ed) await page.ed.queue.idle(); };

  const OPENED = /** @type {Record<string, string>} */ ({ auto: '前回の続きを開きました', button: '前回の続きを開きました', previous: '1 つ前の編集を開きました', file: 'ファイルの編集を開きました', conflict: '保存されている方を開きました', cloud: 'ドライブの編集を開きました' });
  /**
   * 保存した編集（枠・ファイル）を開く。全部開けることを確かめてから、枠と画面を入れ替える。だめでも枠は消さない。
   * @param {'auto'|'button'|'previous'|'file'|'conflict'|'cloud'} how @param {number} [relinked] 選び直した本数 @param {any} [fromFile] readEditFile の結果（how が file・cloud のとき。cloud なら、どのファイルかの控え cloud も付く。claimed は claim() の token）
   */
  async function openSaved(how, relinked = 0, fromFile = null) {
    const t0 = performance.now();
    page.waiting = null; page.opening = true;
    setText($('openStatus'), '編集を開いています…');
    redraw();
    await beginOpening();
    /** @type {string|null} */ let code = null;
    try {
      code = await openSavedInner(how, relinked, fromFile);
      if (code === null) { await firstPicture(); code = page.ed && page.ed.queue.isBroken() ? page.ed.failCode : null; }
    } catch (e) { code = codeOf(e); } finally { page.opening = false; endOpening(); }
    storageLog.open({ how, ok: code === null, code, ms: performance.now() - t0, relinked });
    await refreshSlots();
    showColorNote();
    const text = code === null ? OPENED[how] + '（元に戻すの履歴は残りません）' : code === 'SLOT_UNREADABLE' && !page.ed && (how === 'auto' || how === 'button') ? unreadableText() : messageFor(code);
    setText($('openStatus'), text);
    if (code === null) { note(text); window.scrollTo(0, 0); } else say(text);
  }
  /** @param {string} how @param {number} relinked @param {any} fromFile @returns {Promise<string|null>} 開けたら null */
  async function openSavedInner(how, relinked, fromFile) {
    /** @type {any} */
    const from = fromFile ? { status: 'ok', doc: fromFile.doc } : await editStore.load(how === 'previous' ? PREVIOUS : CURRENT);
    if (from.status !== 'ok') return from.status === 'empty' ? 'SLOT_EMPTY' : 'SLOT_UNREADABLE';
    const { project } = from.doc;
    const p = await prepareOpen({ project, store: mediaStore, createMaterials: newMaterials, onProgress: (n, total) => setText($('openStatus'), '編集を開いています…（素材 ' + n + ' / ' + total + '）') });
    if (!p.ok) {
      if (p.missing) { page.waiting = { missing: p.missing, relinked, resume: n => openSaved(/** @type {any} */ (how), n, fromFile) }; showMissing(p.missing); }
      return p.code;
    }
    const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
    // 開く位置（D-057）: ファイルは、ファイルの中の位置（無ければ先頭）と標準の拡大率。端末に残っている位置は使わない。
    // 枠は、端末に残っている位置。1 つ前の編集で残っていなければ、先頭と標準の拡大率
    await timelineReady;
    const left = fromFile ? null : await editStore.loadView(project.projectId);
    /** 位置 → コマ（範囲外なら最後のコマ。openEditor の clampFrame が直す） */
    const plain = { frame: fromFile && fromFile.timelineUs !== null ? usToFrame(fromFile.timelineUs, seq.frameRate) : 0, pxPerFrame: /** @type {number} */ (page.standardPx) };
    const next = { project, materials: p.materials, list: p.list, view: left || (fromFile || how === 'previous' ? plain : null), viewSaved: !!left, rateNote: (/** @type {any[]} */ list) => restoredRateNote(seq.frameRate, list), how, cloud: fromFile && fromFile.cloud };
    if (fromFile) return startAsCurrent({ ...next, claimed: fromFile.claimed });
    page.switching = true;
    try {
      if (how === 'previous') {
        const stop = await leaveCurrent();
        if (stop) return stop;
        const token = await currentToken();
        const r = await moveSlots(() => editStore.swap({ expectedToken: token, expectedPreviousToken: from.token }));
        if (r.status !== 'saved') return r.status === 'conflict' ? 'SLOT_CHANGED' : 'UNSAVED_CURRENT';
      }
      await openEditor({ ...next, saver: { token: from.token, savedAt: from.doc.savedAt } });
    } finally { page.switching = false; }
    return null;
  }

  /** ドライブから読んだ編集を、「ファイルから開く」と同じ道で開く。 @param {string} text @param {any} link ドライブのどのファイルか @param {any} claimed claim() の token @returns {Promise<boolean>} ほかの処理の途中なら false */
  async function openFromCloud(text, link, claimed) {
    if (page.busy) return false;
    page.confirming = '';
    await exclusive(async () => {
      const r = await readEditFile({ size: new TextEncoder().encode(text).length, text: async () => text });
      if (!r.ok) { setText($('openStatus'), messageFor(r.code)); say(messageFor(r.code)); return; }
      await openSaved('cloud', 0, { ...r, cloud: link, claimed });
    });
    return true;
  }

  return { hasEdit, seenSlots, askAgain, claim, beginOpening, endOpening, refreshSlots, wrote, leaveCurrent, currentToken, startAsCurrent, firstPicture, openSaved, openFromCloud };
}
