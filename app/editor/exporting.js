// 編集画面の、動画の書き出し: 編集と再生を止める・保存する・解読器を手放す・元に戻す。page.js から分けた（VS-30）。画面は export-panel.js、中身は app/export。
// page: 読み書きするのは exporting。読むのは ed・stopping・testing。
import { exportMessage, mediaSourceOpener } from '../export/index.js';
import { anyProjectToPlaylist } from '../playback/index.js';
import { createExportPanel, usesUnknownColor } from './export-panel.js';
import { messageFor } from './messages.js';

/** 書き出しの部品を作る。返すのは書き出しの欄（export-panel.js）。 @param {any} page @param {any} deps 画面の道具（page.js の関数）と、置き場・記録の係 */
export function createExporting(page, { $, setText, say, refresh, refuse, exclusive, commitText, dragging, stopPlayback, noteView, loadPlaylist, showFrame, cloud, stripVisuals, exportStore, exportLog }) {
  /** 解読器を手放すときに、全部のクリップを後ろへずらす量。先頭が長い隙間になり、読み手もコマも要らなくなる（次のクリップの準備も始まらない長さ）。 */
  const PARK_US = 10000000;
  const playlistOf = (/** @type {any} */ e) => anyProjectToPlaylist(e.session.project, { sourceKeyOf: a => a.id });
  /** 編集・再生を止めて fn（書き出し）を動かし、終わったら同じ位置に戻す。始められなければ fn は呼ばない（理由は画面の上の文）。 @param {(ctx: {fileOf: (key: string) => Blob, saved: boolean}) => Promise<void>} fn */
  function exportVideo(fn) {
    return exclusive(async () => {
      if (!page.ed) return;
      commitText();
      if (dragging() || !page.ed.bridge.halt()) { refuse('TOUCHING'); return; }
      stopPlayback(true);
      say(null);
      const e = page.ed;
      // 文字のある編集は、文字の形を読めなければ始めない（前に書き出した動画も消さない）
      page.exporting = true; refresh(); // 待っている間に、再生・編集を始めさせない
      if (e.session.texts.length && !(await e.texts.load().catch(() => ({ ok: false }))).ok) { page.exporting = false; e.fontFailed = true; setText($('exportStatus'), exportMessage('TEXT_FONT_FAILED')); say(messageFor('TEXT_FONT_FAILED')); return; }
      cloud.hold(true); // 書き出しの間は送らない
      try {
        noteView();
        const saved = await e.saver.flush(); // 保存できなくても書き出しは続ける（保存の失敗は上に出ている）
        await stripVisuals.hold('export');
        await page.stopping; await e.queue.idle();
        // 再生用の解読器を手放す: 先頭が隙間の再生リストに替えて、その先頭へ（元の動画は開いたまま）
        const { textTracks: _, audio: __, overlays: ___, ...pl } = playlistOf(e);
        e.queue.setPlaylist({ ...pl, durationUs: pl.durationUs + PARK_US, clips: pl.clips.map((/** @type {any} */ c) => ({ ...c, timelineStartUs: c.timelineStartUs + PARK_US, timelineEndUs: c.timelineEndUs + PARK_US })) }, 0);
        await e.queue.idle();
        e.engine.releaseStills();
        await fn({ fileOf: e.materials.fileOfAsset, saved });
      } finally {
        page.exporting = false;
        cloud.hold(false);
        if (page.ed === e) { loadPlaylist(e.bridge.getFrame()); await e.queue.idle(); }
        stripVisuals.release('export');
      }
    });
  }
  const getPlan = () => (page.ed && page.ed.session.clips.length ? { playlist: playlistOf(page.ed), project: page.ed.session.project, unknownColor: usesUnknownColor(page.ed.session.project, page.ed.session.clips) } : null);
  const getTesting = () => page.testing, getTexts = () => (page.ed ? page.ed.texts : undefined);
  const exportPanel = createExportPanel({ $, store: exportStore, log: exportLog, run: exportVideo, createOpener: mediaSourceOpener, getTesting, getTexts, getPlan });

  // screen: 新しい画面の書き出し（VS-70）の窓口。止め方・戻し方・置き場・記録は、今の書き出しと同じものを使う
  /** 書き出し画面のプレビュー: 再生位置をそのコマへ。 @param {number} frame */
  const seek = frame => { if (page.ed && !page.exporting && page.ed.bridge.follow(frame)) showFrame(frame); };
  return { ...exportPanel, screen: { seek, run: exportVideo, getPlan, getTesting, getTexts, createOpener: mediaSourceOpener, store: exportStore, log: exportLog } };
}
