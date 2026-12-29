// 編集画面の、文字の欄と画面の上の指の操作のつなぎ: 見本を出す・入力中の文を入れる・文字を足す。page.js から分けた（VS-30）。欄は text-panel.js。
// page: 読み書きするのは previewing。読むのは ed・exporting・switching。
import { frameAtOrAfter } from './frames.js';
import { messageFor } from './messages.js';
import { createScreenDrag, createTextPanel } from './text-panel.js';

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、動画の音の情報 */
export function createTextWiring(page, { $, say, refresh, refuse, command, exclusive, commitText, leaveText, stopPlayback, showFrame, showAgain, changed, loadPlaylist, audioInfo }) {
  /** 差し替えの途中に出した見本（差し替えが終わると消えるので、出し直す） @type {any} */ let latest = null, waiting = null;
  /** 選んでいる文字の見本を画面に出す（編集データは変えない）。null で元に戻す。 @param {any} change */
  function previewText(change) {
    if (!page.ed || page.exporting || (!change && !page.previewing)) return;
    page.previewing = !!change;
    latest = change;
    const e = page.ed;
    if (change && waiting !== e && e.queue.isBusy()) { // 「文字を足す」の直後などは、映像の差し替えがまだ終わっていないことがある
      waiting = e;
      void e.queue.idle().then(() => { waiting = null; if (page.ed === e && page.previewing) previewText(latest); });
    }
    if (!page.ed.engine.setTextPreview(change ? page.ed.session.previewTracks(change) : null) && !page.ed.queue.isBusy()) showAgain(); // 取りに行っている途中なら、その絵に見本も出る
  }
  /** 入力中の文を編集データに入れる（1 回の入力が、元に戻す 1 回）。長さも位置も変わらないので、タイムラインは止めない。 @param {string} text */
  function applyText(text) {
    if (!page.ed) return false;
    if (page.exporting) return null;
    const r = page.ed.session.textEdit({ text }, page.ed.bridge.getFrame());
    if (!r.ok) { if (r.code !== 'NO_CHANGE') say(messageFor(r.code)); return false; }
    stopPlayback(true);
    changed();
    loadPlaylist(page.ed.bridge.getFrame());
    refresh();
    return true;
  }
  const textPanel = createTextPanel({
    $, onDraft: text => previewText(text === null ? null : { text }), onCommit: applyText,
    onChange: change => { command((s, f) => s.textEdit(change, f)); }, onDelete: () => { command((s, f) => s.textDelete(f)); },
    onGo: () => { const t = page.ed && page.ed.session.selectedText(); if (!page.ed || !t) return; if (!page.ed.bridge.halt()) { refuse('TOUCHING'); return; } stopPlayback(false); const f = page.ed.session.clampFrame(frameAtOrAfter(t.timelineStartUs, page.ed.session.frameRate)); page.ed.bridge.follow(f); showFrame(f); refresh(); }
  });
  const screenDrag = createScreenDrag({
    el: $('screenBox'),
    getTarget: () => { const s = page.ed && page.ed.session, t = s && s.selectedText(); return t && !page.switching && !page.exporting && $('screenBox').classList.contains('movable') ? { clip: t.clip, size: s.size } : null; },
    onStart: () => { commitText(); if (!page.ed || page.ed.strip.isTrimming() || page.ed.textStrip.isDragging() || page.ed.bgmStrip.isDragging() || !page.ed.bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
    onMove: (transform, id) => { if (page.ed) { const t = page.ed.session.selectedText(); if (t && t.id === id) previewText({ transform: { ...t.clip.transform, ...transform } }); } },
    onEnd: (transform, id) => { const t = page.ed && page.ed.session.selectedText(); if (!transform || !t || t.id !== id || !command((s, f) => s.textEdit({ transform }, f))) previewText(null); }
  });
  /** @param {any} [preset] 見本から足すとき（ui2/text-presets.js）。クリックの出来事は渡ってきても使わない */
  const onAddText = preset => { void exclusive(async () => {
    const e = page.ed;
    if (!e || !leaveText()) return;
    const info = await audioInfo();
    if (info !== undefined && command((s, f) => s.textAdd(f, info, typeof preset === 'function' ? preset : undefined))) textPanel.focus();
  }); };

  return { textPanel, screenDrag, onAddText };
}
