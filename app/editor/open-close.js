// 編集画面の、開く・片付ける: タイムラインの枠を合わせる・画面を編集に入れ替える（部品を作る）・片付ける。page.js から分けた（VS-30）。
// page: ed と、開いている間だけの値（再生の様子・帯の途中の値・last・closed・standardPx）を読み書きする。
import { createAutosave } from '../edit-store/index.js';
import { frameToUs } from '../edit-core/index.js';
import { createTextLayer } from '../overlay/index.js';
import { createPlaybackEngine } from '../playback/index.js';
import { tachie } from '../tachie/shared.js';
import { createClipStrip } from './clip-strip.js';
import { frameForPlayback } from './frames.js';
import { codeOf, messageFor } from './messages.js';
import { createSeekQueue } from './seek-queue.js';
import { createEditorSession } from './session.js';
import { createTextStrip } from './text-strip.js';
import { createTimelineBridge } from './timeline-bridge.js';
import { createPhotoStrip } from './photo-strip.js';
import { createVoiceStrip } from './voice-strip.js';

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、保存・クラウドの係 */
export function createOpenClose(page, { $, setText, say, refresh, redraw, refuse, show, command, commitText, leaveText, stopPlayback, showFrame, startPlay, onEngineEvent, keepPlayLog, wrote, screenDrag, frameEl, newId, ripple, editStore, lastEdit, editing, cloud, cloudPanel, stripVisuals }) {
  /** @returns {any} */
  const timelineWindow = () => { try { const w = /** @type {any} */ (frameEl.contentWindow); return w && w.timelineApi ? w : null; } catch (_) { return null; } };
  const timelineReady = new Promise(resolve => {
    const ok = () => { const w = timelineWindow(); if (w) { if (page.standardPx === null) page.standardPx = w.timelineApi.getView().pxPerFrame; fitFrame(); resolve(undefined); } };
    frameEl.addEventListener('load', ok);
    if (frameEl.contentDocument && frameEl.contentDocument.readyState === 'complete') ok();
  });
  /** タイムラインの枠を、中身が切れない高さに合わせ、帯の左右をタイムラインの絵に合わせる。 */
  function fitFrame() {
    const d = frameEl.contentDocument;
    if (d && d.documentElement) { const h = Math.ceil(d.documentElement.offsetHeight); if (h > 100 && Math.abs(frameEl.clientHeight - h) > 1) frameEl.style.height = h + 'px'; }
    placeStrip();
  }
  let stripBox = '';
  function placeStrip() {
    if (!page.ed) return;
    const b = page.ed.bridge.canvasBox(), row = $('strip').parentElement.getBoundingClientRect();
    const k = (b.left - row.left) + '/' + b.width;
    if (k === stripBox || !(b.width > 0)) return;
    stripBox = k;
    for (const id of ['strip', 'textStrip', 'bgmStrip', 'voiceStrip', 'photoStrip']) { $(id).style.marginLeft = (b.left - row.left) + 'px'; $(id).style.width = b.width + 'px'; }
    page.ed.strip.setWidth(b.width); page.ed.textStrip.setWidth(b.width); page.ed.bgmStrip.setWidth(b.width); page.ed.voiceStrip.setWidth(b.width); page.ed.photoStrip.setWidth(b.width);
  }

  /**
   * 画面を、この編集に入れ替える（枠にはもう入っているか、saver.unsaved で渡す）。
   * @param {{project: any, materials: any, list: any[], rateNote: (list: any[]) => any, saver: any, view?: {frame: number, pxPerFrame: number}|null, viewSaved?: boolean, how?: string, cloud?: any}} o list: 使っている素材。viewSaved: view が端末に残してあったもの（なら、同じ値を書き直さない）。how・cloud: 開き方と、ドライブのどのファイルか（クラウド保存の係に渡す）
   */
  async function openEditor(o) {
    const { project, materials } = o;
    await timelineReady;
    const session = createEditorSession({ project, newClipId: () => 'clip-' + newId(), getRipple: ripple.get, sourceEndUsOf: materials.sourceEndUsOf });
    await closeEditor(false, project.projectId); // ここまでに失敗したら、今の編集はそのまま
    const texts = createTextLayer({ FontFace: window.FontFace, fonts: document.fonts, createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } });
    const engine = createPlaybackEngine({ canvas: $('screen'), openSource: async key => materials.fileOfAsset(key), options: { texts } });
    tachie.use(materials.fileOfAsset);
    tachie.onReady(() => { engine.repaint(); });
    engine.setListener(onEngineEvent);
    const queue = createSeekQueue({
      seek: async t => { await page.stopping; await engine.seek(t); },
      setPlaylist: async (pl, t) => { await page.stopping; await engine.setPlaylist(pl, { timelineUs: t }); },
      onError: e => { page.wantPlay = false; if (page.ed) page.ed.failCode = codeOf(e); say(messageFor(codeOf(e))); refresh(); },
      onIdle: () => { if (page.wantPlay && page.ed && !page.ed.queue.isBroken()) startPlay(); refresh(); }
    });
    const bridge = createTimelineBridge({
      win: timelineWindow(),
      onTouch: () => { stopPlayback(false); refresh(); },
      onUserFrame: f => { stopPlayback(false); showFrame(f); refresh(); },
      onSettled: f => { if (!page.playing) showFrame(f); refresh(); }
    });
    const strip = createClipStrip({
      root: $('strip'), send: bridge.send, getView: bridge.view,
      getModel: () => model(session),
      planTrim: session.planTrim,
      onTap: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); session.tap(id); if (id === null) /** @type {any} */ (window).__ui2Tracks?.setVideoSel(null); refresh(); },
      onTrimStart: () => { if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
      onTrimPreview: p => { page.trimPlan = p; refresh(); },
      onTrim: t => { command((s, frame) => s.trim(t, frame)); },
      visuals: stripVisuals.open({ fileOf: materials.fileOfAsset, getProject: () => session.project })
    });
    const textStrip = createTextStrip({
      root: $('textStrip'), send: bridge.send, getView: bridge.view, getModel: () => textModel(session), plan: session.planText,
      onSelect: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); session.selectText(id); refresh(); },
      onDragStart: () => { commitText(); if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
      onPreview: p => { page.textPlan = p; refresh(); },
      onDrag: t => { command((s, frame) => s.textDrag(t, frame)); }
    });
    const bgmStrip = createTextStrip({
      root: $('bgmStrip'), send: bridge.send, getView: bridge.view, getModel: () => bgmModel(session), plan: session.planBgm,
      words: { name: 'BGM', css: 'bgm', empty: 'BGM は、動画の終わりより後ろにあります' }, labelOf: t => 'BGM ' + (session.bgms.findIndex((/** @type {any} */ b) => b.id === t.id) + 1) + '・' + Math.round(t.clip.gain * 100) + ' %',
      onSelect: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); session.selectBgm(id); refresh(); },
      onDragStart: () => { commitText(); if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
      onPreview: p => { page.bgmPlan = p; refresh(); },
      onDrag: t => { command((s, frame) => s.bgmDrag(t, frame)); }
    });
    const voiceStrip = createVoiceStrip({
      root: $('voiceStrip'), send: bridge.send, getView: bridge.view, session,
      onSelect: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); page.soundOpen = false; session.selectVoice(id); redraw(); },
      onDragStart: () => { commitText(); if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
      onPreview: p => { page.voicePlan = p; refresh(); },
      onDrag: t => { command((s, frame) => s.voiceDrag(t, frame)); }
    });
    const photoStrip = createPhotoStrip({
      root: $('photoStrip'), send: bridge.send, getView: bridge.view, session,
      onSelect: id => { if (screenDrag.isDragging()) { refuse('TOUCHING'); return; } if (!leaveText()) return; say(null); page.soundOpen = false; session.selectPhoto(id); redraw(); },
      onDragStart: () => { commitText(); if (screenDrag.isDragging() || !bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
      onPreview: p => { page.photoPlan = p; refresh(); },
      onDrag: t => { command((s, f) => s.photoDrag(t, f)); }
    });
    const saver = createAutosave({
      store: editStore, projectId: project.projectId, view: (o.viewSaved && o.view) || null, ...o.saver,
      setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t), now: () => performance.now(),
      onStatus: s => { if (s.state === 'saved' || s.state === 'conflict') lastEdit.clear(); if (page.ed && page.ed.saver === saver) cloud.local({ project: page.ed.session.project, state: s.state, savedAt: s.savedAt, timelineUs: headUs() }); redraw(); },
      onWrite: r => { if (r.status === 'saved' && page.ed && page.ed.saver === saver) page.ed.moving = false; wrote(r); }
    });
    page.ed = { session, engine, queue, bridge, strip, textStrip, bgmStrip, voiceStrip, photoStrip, texts, fontFailed: false, raf: 0, list: o.list.slice(), materials, saver, rateNote: o.rateNote, failCode: null, mark: {}, moving: !!(o.saver && o.saver.unsaved) };
    void editing.hold();
    page.last = null; stripBox = '';
    setText($('resourceText'), '');
    placeStrip();
    if (o.view) bridge.setView(o.view.pxPerFrame);
    show(o.view ? session.clampFrame(o.view.frame) : 0);
    const st = saver.status();
    cloud.attach({ projectId: project.projectId, project, savedAt: st.savedAt, saved: st.state === 'saved', timelineUs: headUs(), how: o.how || '', cloud: o.cloud });
    cloudPanel.reset();
    const loop = () => {
      if (!page.ed) return;
      page.ed.raf = requestAnimationFrame(loop);
      if (page.playing) page.ed.bridge.follow(frameForPlayback(engine.getTimeUs(), session.frameRate, session.frameCount));
      else bridge.flush();
      // タイムラインが描いた後（同じ画面の更新の中）に帯を描く。iframe の順番待ちの後ろに入る
      timelineWindow().requestAnimationFrame(() => { strip.render(); textStrip.render(); bgmStrip.render(); voiceStrip.render(); photoStrip.render(); });
      noteView();
      refresh();
    };
    page.ed.raf = requestAnimationFrame(loop);
  }
  /** @type {any} */ let modelCache = null;
  /** 帯に渡す値。変わらない間は同じ入れ物を返す（描き直しを省くため）。 @param {any} s */
  function model(s) {
    if (!modelCache || modelCache.clips !== s.clips || modelCache.selectedId !== s.selectedId) modelCache = { clips: s.clips, frameRate: s.frameRate, selectedId: s.selectedId };
    return modelCache;
  }
  /** @type {any} */ let textCache = null;
  /** 文字の帯に渡す値。 @param {any} s */
  function textModel(s) {
    if (!textCache || textCache.texts !== s.texts || textCache.selectedId !== s.selectedTextId) textCache = { texts: s.texts, frameRate: s.frameRate, selectedId: s.selectedTextId };
    return textCache;
  }
  /** @type {any} */ let bgmCache = null;
  /** BGM の帯に渡す値。見せるのは動画の終わりまで（鳴る所だけ）。 @param {any} s */
  function bgmModel(s) {
    if (!bgmCache || bgmCache.of !== s.bgms || bgmCache.selectedId !== s.selectedBgmId) {
      const texts = s.bgms.filter((/** @type {any} */ b) => b.silent !== 'all').map((/** @type {any} */ b) => ({ id: b.id, zOrder: 0, timelineStartUs: b.timelineStartUs, timelineEndUs: Math.min(b.timelineEndUs, s.durationUs), clip: b.clip }));
      bgmCache = { of: s.bgms, texts, frameRate: s.frameRate, selectedId: s.selectedBgmId };
    }
    return bgmCache;
  }

  /** 再生ヘッドの位置（コマの始まりの時刻）。編集のファイルに入れるもの。 */
  const headUs = () => { const e = /** @type {any} */ (page.ed); return frameToUs(e.session.clampFrame(e.bridge.getFrame()), e.session.frameRate); };
  /** 画面の位置を、自動保存の係に知らせる（変わったときだけ書かれる）。 */
  const noteView = () => { if (page.ed) page.ed.saver.viewChanged(page.ed.bridge.getFrame(), page.ed.bridge.view().pxPerFrame); };

  /** 編集を終えて、全部片付ける。記録のもとは残す。まだ書いていない分は、先に呼び出し側が saver.flush() で書く。 @param {boolean} [leaving] ページが閉じるところ（書いている途中の保存を止めない） @param {string|null} [next] 次に開く編集 */
  async function closeEditor(leaving, next = null) {
    if (!page.ed) return;
    const e = page.ed;
    const base = recordBase();
    page.textRowShown = false;
    page.ed = null; page.wantPlay = false; page.playing = false; page.startingPlay = false; page.trimPlan = null; modelCache = null; page.textPlan = null; textCache = null; page.bgmPlan = null; bgmCache = null; page.previewing = false; page.voicePlan = null; page.photoPlan = null;
    cancelAnimationFrame(e.raf);
    if (!leaving) { e.saver.stop(); cloud.detach(next); lastEdit.clear(); page.closed = { mark: e.mark, token: e.saver.token() }; }
    e.queue.close();
    e.strip.dispose(); e.textStrip.dispose(); e.bgmStrip.dispose(); e.voiceStrip.dispose(); e.photoStrip.dispose(); e.bridge.dispose();
    const visualsGone = stripVisuals.close(), destroyed = e.engine.destroy(); // 再生中なら、destroy を呼んだその場で止まり、記録がそろう
    keepPlayLog(e, true);
    await destroyed; await visualsGone;
    tachie.close();
    e.texts.dispose();
    e.materials.clear();
    page.last = { ...base, queue: e.queue.stats(), stats: e.engine.getStats(), resourcesAfterClose: e.engine.getResources() };
    page.stopping = Promise.resolve();
  }

  const recordBase = () => {
    const e = /** @type {any} */ (page.ed);
    return {
      counts: e.session.counts(), textCount: e.session.texts.length, bgmCount: e.session.bgms.length, imageCount: e.session.clips.filter((/** @type {any} */ c) => c.kind === 'image').length, queue: e.queue.stats(), stats: e.engine.getStats(), resourcesAfterClose: null,
      frameRate: e.rateNote(e.list), materials: { count: new Set(e.list.map((/** @type {any} */ m) => m.storageRef)).size, unknownColor: new Set(e.list.filter((/** @type {any} */ m) => m.color === 'unknown').map((/** @type {any} */ m) => m.storageRef)).size }
    };
  };

  return { timelineWindow, timelineReady, fitFrame, openEditor, closeEditor, recordBase, headUs, noteView };
}
