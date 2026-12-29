// 編集画面の、音の欄のつなぎ: 動画の音の情報・音の欄のつまみ・BGM を足す。page.js から分けた（VS-30）。欄は sound-panel.js。
// page: 読み書きするのは soundOpen。読むのは ed・exporting・switching・rows。
import { codeOf, messageFor } from './messages.js';
import { createSoundPanel } from './sound-panel.js';

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、取り込みの係。stale: 次の表示で作り直させる */
export function createSoundWiring(page, { $, say, note, refresh, redraw, stale, refuse, command, commitText, leaveText, stopPlayback, changed, loadPlaylist, headFrame, importMedia }) {
  /**
   * 番号 1 の編集で動画の音を変えるときに要る情報。音の欄を開いたときに先に読んでおく（つまみの値を、その場で編集データに入れるため。あとから入れると、保存や次の操作に間に合わないことがある）。
   * info: 読めた値。null は読んでいる途中か、読めなかった（failed）
   * @type {{e: any, key: string, info: any, failed: boolean}|null}
   */
  let videoSoundInfo = null;
  /** 動画の音のつまみを使えるか。使えないなら読み始める。 @param {any} e */
  function videoSoundReady(e) {
    if (e.session.project.schemaVersion !== 1) return true;
    const key = e.session.project.assets.map((/** @type {any} */ a) => a.id).join();
    if (!videoSoundInfo || videoSoundInfo.e !== e || videoSoundInfo.key !== key) {
      /** @type {any} */ const mine = videoSoundInfo = { e, key, info: null, failed: false };
      e.materials.audioInfoFor(e.session.project).then((/** @type {any} */ info) => { mine.info = info; }, () => { mine.failed = true; if (page.ed === e && videoSoundInfo === mine) refuse('AUDIO_INFO_MISSING'); }).then(() => { stale(); if (page.ed === e) refresh(); });
    }
    return videoSoundInfo.info !== null;
  }
  /** 動画の音・BGM の命令に要る、動画の音の情報（番号 1 のときだけ読む）。読めなければ断って undefined。 @returns {Promise<any>} */
  async function audioInfo() {
    const e = page.ed;
    if (!e) return undefined;
    if (e.session.project.schemaVersion !== 1) return null;
    try { const info = await e.materials.audioInfoFor(e.session.project); return page.ed === e ? info : undefined; } catch (_) { refuse('AUDIO_INFO_MISSING'); return undefined; }
  }
  const soundPanel = createSoundPanel({
    $, onBgm: change => applySound(s => s.bgmEdit(change, headFrame())),
    onVideo: change => { if (page.ed && videoSoundReady(page.ed)) applySound(s => s.setVideoSound(change, headFrame(), videoSoundInfo && videoSoundInfo.e === page.ed ? videoSoundInfo.info : null)); else redraw(); },
    onDelete: () => { command((s, f) => s.bgmDelete(f)); }, onToStart: () => { command((s, f) => s.bgmToStart(f)); },
    onPickSilent: () => { const b = page.ed && page.ed.session.bgms.find((/** @type {any} */ x) => x.silent === 'all'); if (b && leaveText()) { say(null); /** @type {any} */ (page.ed).session.selectBgm(b.id); refresh(); } },
    onClose: () => { page.soundOpen = false; if (page.ed) { commitText(); page.ed.session.selectBgm(null); } refresh(); }
  });
  /** つまみの値を編集データに入れる（1 回だけ）。長さも位置も変わらないので、タイムラインは止めない。 @param {(s: any) => any} fn */
  function applySound(fn) {
    if (!page.ed || page.switching || page.exporting) return false;
    const r = fn(page.ed.session);
    if (!r.ok) { if (r.code !== 'NO_CHANGE') say(messageFor(r.code)); redraw(); return false; }
    stopPlayback(true);
    changed();
    loadPlaylist(headFrame());
    refresh();
    return true;
  }
  /** BGM を足す。選んだファイルを確かめて保存庫に入れ（同じ音があれば使い回す）、置いて選ぶ。 @param {File} file */
  async function addBgm(file) {
    if (!page.ed || !page.ed.session.clips.length) { say(messageFor('BGM_NEEDS_EDIT')); return; }
    const before = page.ed, why = page.ed.session.problems(headFrame()).bgmAdd;
    if (why) { refuse(why); return; }
    if (!leaveText()) return;
    note('音を取り込んでいます…');
    const got = await importMedia(file, 'audio');
    if (page.ed !== before) return;
    if (!got) { say($('importText').textContent); return; }
    await useBgm(got.entry);
  }
  /** 保存庫の音を BGM として置く。 @param {any} entry */
  async function useBgm(entry) {
    const e = page.ed;
    if (!e) return;
    const row = page.rows.find(r => r.id === entry.id);
    /** @type {any} */ let m;
    try { m = await e.materials.openAudio({ id: entry.id, number: row ? row.number : 1 }); } catch (err) { if (page.ed === e) refuse(codeOf(err)); return; }
    const info = await audioInfo();
    if (page.ed !== e || info === undefined) return;
    command((s, f) => s.bgmAdd(m.asset, f, info));
  }

  return { soundPanel, videoSoundReady, audioInfo, addBgm, useBgm };
}
