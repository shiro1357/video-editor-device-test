// 重ねた写真（VS-47）の欄と、画面の上の指の操作、足す流れ。page.js から分けた。
// つまみ・指を動かしている間は見本を出すだけ。編集データに入れるのは、指を離したときに 1 回だけ（保存も「元に戻す」も 1 回）。
// page: 読むのは ed・rows・busy・switching・exporting。音の欄を閉じるために soundOpen を書く。
import { frameAtOrAfter } from './frames.js';
import { codeOf, messageFor } from './messages.js';
import { OVERLAY_PERCENT, percentOf, scaleOf } from './overlay-plan.js';
import { createScreenDrag } from './text-panel.js';

/** @param {any} page @param {any} deps 画面の道具（page.js の関数）と、取り込み・動画の音の情報の係 */
export function createPhotoWiring(page, { $, say, note, refresh, redraw, refuse, command, commitText, leaveText, stopPlayback, showFrame, showAgain, audioInfo, importMedia }) {
  /** 欄に出している写真と、大きさの計算に使う値 @type {{id: string, asset: any, size: any}|null} */ let now = null;
  /** つまみを動かしていて、まだ入れていない */ let dirty = false;
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };

  /** 見本を画面に出す（編集データは変えない）。null で元に戻す。 @param {{clipId: string, transform: any}|null} preview */
  function show(preview) {
    if (!page.ed || page.exporting) return;
    if (!page.ed.engine.setOverlayPreview(preview) && !page.ed.queue.isBusy()) showAgain();
  }
  /** 選んでいる写真の見本。 @param {string} id @param {any} change 変える項目 */
  function preview(id, change) {
    const b = page.ed && page.ed.session.selectedPhoto();
    if (!b || b.id !== id) return;
    const t = { ...b.clip.transform, ...change };
    show({ clipId: id, transform: { positionX: t.positionX, positionY: t.positionY, scaleX: t.scaleX, scaleY: t.scaleY, rotationDeg: t.rotationDeg } });
  }
  const scaleChange = () => { const k = scaleOf(Number($('photoSize').value), /** @type {any} */ (now).asset, /** @type {any} */ (now).size); return { scaleX: k, scaleY: k }; };
  function commit() {
    if (!dirty || !now) return;
    dirty = false;
    const change = scaleChange(), id = now.id;
    if (!page.ed || page.ed.session.selectedPhotoId !== id || !command((/** @type {any} */ s, /** @type {number} */ f) => s.photoEdit(change, f))) show(null);
    redraw(); // できなかったときに、つまみを編集データの値へ戻す
  }
  [$('photoSize').min, $('photoSize').max] = OVERLAY_PERCENT.map(String);
  $('photoSize').addEventListener('input', () => { if (!now) return; dirty = true; text($('photoSizeText'), $('photoSize').value + ' %'); preview(now.id, scaleChange()); });
  $('photoSize').addEventListener('change', () => { dirty = true; commit(); });
  $('photoDeleteBtn').addEventListener('click', () => { dirty = false; command((/** @type {any} */ s, /** @type {number} */ f) => s.photoDelete(f)); });
  $('photoCloseBtn').addEventListener('click', () => { if (page.ed) { commit(); page.ed.session.selectPhoto(null); redraw(); } });
  $('photoGoBtn').addEventListener('click', () => {
    const e = page.ed, b = e && e.session.selectedPhoto();
    if (!b) return;
    if (!e.bridge.halt()) { refuse('TOUCHING'); return; }
    stopPlayback(false);
    const f = e.session.clampFrame(frameAtOrAfter(b.timelineStartUs, e.session.frameRate));
    e.bridge.follow(f); showFrame(f); refresh();
  });

  const screenDrag = createScreenDrag({
    el: $('screenBox'),
    getTarget: () => { const s = page.ed && page.ed.session, b = s && s.selectedPhoto(); return b && !page.switching && !page.exporting && $('screenBox').classList.contains('movable') && !$('screenBox').querySelector('.tb-box:not([style*="none"])') ? { clip: b.clip, size: s.size } : null; },
    onStart: () => { commitText(); if (!page.ed || page.ed.strip.isTrimming() || page.ed.photoStrip.isDragging() || !page.ed.bridge.halt()) { refuse('TOUCHING'); return false; } stopPlayback(true); say(null); return true; },
    onMove: (transform, id) => preview(id, transform),
    onEnd: (transform, id) => { const b = page.ed && page.ed.session.selectedPhoto(); if (!transform || !b || b.id !== id || !command((/** @type {any} */ s, /** @type {number} */ f) => s.photoEdit(transform, f))) show(null); }
  });

  /** 「写真を重ねる」で選んだ写真を取り込み、今の時刻に重ねる。 @param {File} file */
  async function addPhoto(file) {
    if (!page.ed) { say(messageFor('IMAGE_NEEDS_EDIT')); return; }
    const before = page.ed;
    if (!leaveText()) return;
    note('写真を取り込んでいます…');
    const got = await importMedia(file, 'image');
    if (page.ed !== before) return;
    if (!got) { say($('importText').textContent); return; }
    const row = page.rows.find((/** @type {any} */ r) => r.id === got.entry.id);
    /** @type {any} */ let m;
    try { m = await before.materials.openImage({ id: got.entry.id, number: row ? row.number : 1 }); } catch (e) { if (page.ed === before) refuse(codeOf(e)); return; }
    const info = await audioInfo();
    if (page.ed !== before || info === undefined) return;
    page.soundOpen = false;
    command((/** @type {any} */ s, /** @type {number} */ f) => s.photoAdd(m.asset, f, info));
  }
  $('photoAddBtn').addEventListener('click', () => { if (!page.ed) refuse('IMAGE_NEEDS_EDIT'); else $('photoInput').click(); });

  /** 画面の表示に合わせて、欄を出し入れする。 @param {any} s 今の編集（無ければ null） @param {number} frame @returns {boolean} 選んでいる写真が、今の位置で画面に出ているか */
  function draw(s, frame) {
    const b = s ? s.selectedPhoto() : null;
    $('photoPanel').hidden = !b;
    if (!b) { now = null; dirty = false; return false; }
    if (now && now.id !== b.id) dirty = false; // 別の写真に、入れていない値を移さない
    now = { id: b.id, asset: b.asset, size: s.size };
    text($('photoName'), '写真 ' + (s.photos.indexOf(b) + 1));
    const locked = page.switching || page.exporting;
    if (!dirty) {
      const percent = percentOf(b.clip.transform.scaleX, b.asset, s.size), v = String(Math.max(OVERLAY_PERCENT[0], Math.min(OVERLAY_PERCENT[1], percent)));
      if ($('photoSize').value !== v) $('photoSize').value = v;
      text($('photoSizeText'), percent + ' %');
    }
    $('photoSize').disabled = $('photoDeleteBtn').disabled = locked;
    const head = Math.floor(frame * 1e6 * s.frameRate.den / s.frameRate.num + 0.5), shown = b.timelineStartUs <= head && head < b.timelineEndUs;
    $('photoAway').hidden = shown;
    return shown;
  }

  return { draw, commit, screenDrag, addPhoto };
}
