// 見せ方の欄（VS-40）: 選んでいる場面の大きさ・左右・上下・回転と、暗くなる切り替え（始まり・終わり）。欄の表示と、画面へのつなぎ。
// つまみを動かしている間は、数字だけを変える。編集データに入れるのは、指を離したとき（change）に 1 回だけ。だから、保存も「元に戻す」も 1 回。
// 数値（つまみの範囲）は、実験的な初期値。
import { frameAtOrAfter } from './frames.js';
import { frameToUs } from '../edit-core/index.js';

/** 大きさ（%）・位置（編集の画面の幅・高さに対する %）・回転（度）のつまみの範囲。 */
export const LOOK_RANGE = Object.freeze({ scale: Object.freeze([10, 400]), position: Object.freeze([-100, 100]), rotation: Object.freeze([-180, 180]) });
const SLIDERS = /** @type {const} */ (['lookScale', 'lookX', 'lookY', 'lookRot']);
const UNIT = { lookScale: ' %', lookX: ' %', lookY: ' %', lookRot: ' 度' };

/**
 * 「前の場面とだんだん混ぜる」を使える場面か: すぐ前に場面があり（隙間がない）、混ぜる時間が 1 コマ以上取れる（edit-v2 の setSceneLook と同じ決まり）。
 * @param {readonly any[]} clips 始まりの順 @param {any} clip @param {{num: number, den: number}} rate
 */
export function canCrossfade(clips, clip, rate) {
  const i = clips.indexOf(clip), prev = clips[i - 1], next = clips[i + 1];
  if (!prev || prev.timelineEndUs - (clip.crossfadeInUs || 0) !== clip.timelineStartUs) return false;
  const len = clip.timelineEndUs - clip.timelineStartUs, prevLen = prev.timelineEndUs - prev.timelineStartUs;
  const tail = (next && next.crossfadeInUs) || clip.fadeOutUs || 0, head = prev.crossfadeInUs || prev.fadeInUs || 0;
  return Math.min(len - tail, len - 1, prevLen - head, prevLen - 1) >= frameToUs(1, rate);
}

/**
 * @param {any} page 読むのは ed・busy・switching・exporting。音の欄を閉じるために soundOpen を書く
 * @param {any} deps 画面の道具（page.js の関数）と、動画の音の情報の係
 */
export function createLookWiring(page, { $, command, audioInfo, leaveText, stopPlayback, showFrame, refresh, redraw, refuse }) {
  let open = false;
  /** 欄に出している場面と、画面の大きさ @type {{id: string, size: {width: number, height: number}}|null} */ let now = null;
  /** 動かしている途中のつまみ（まだ入れていない） @type {string|null} */ let dirty = null;
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  const label = (/** @type {string} */ id, /** @type {number|string} */ v) => text($(id + 'Text'), v + /** @type {any} */ (UNIT)[id]);

  /** 命令を 1 回出す。番号 1 の編集は、先に動画の音の情報を読む。 @param {{transform?: any, reset?: boolean, fadeIn?: boolean, fadeOut?: boolean, crossfade?: boolean}} change */
  async function send(change) {
    const e = page.ed, at = now;
    if (!e || !at) return;
    const info = await audioInfo();
    if (page.ed !== e || info === undefined) return;
    command((/** @type {any} */ s, /** @type {number} */ f) => s.sceneLook({ clipId: at.id, ...change }, f, info));
    redraw(); // できなかったときに、つまみを編集データの値へ戻す
  }
  /** つまみの値 → 変える項目。 @param {string} id @param {number} v */
  function changeOf(id, v) {
    const size = /** @type {any} */ (now).size;
    if (id === 'lookScale') return { scaleX: v / 100, scaleY: v / 100 };
    if (id === 'lookX') return { positionX: Math.round(v * size.width / 100) };
    if (id === 'lookY') return { positionY: Math.round(v * size.height / 100) };
    return { rotationDeg: v };
  }
  function commit() {
    if (!dirty || !now) return;
    const id = dirty;
    dirty = null;
    void send({ transform: changeOf(id, Number($(id).value)) });
  }
  const limits = { lookScale: LOOK_RANGE.scale, lookX: LOOK_RANGE.position, lookY: LOOK_RANGE.position, lookRot: LOOK_RANGE.rotation };
  for (const id of SLIDERS) {
    [$(id).min, $(id).max] = limits[id].map(String);
    $(id).addEventListener('input', () => { if (dirty && dirty !== id) commit(); dirty = id; label(id, Number($(id).value)); });
    $(id).addEventListener('change', () => { dirty = id; commit(); });
  }
  $('lookFadeIn').addEventListener('change', () => { void send({ fadeIn: $('lookFadeIn').checked }); });
  $('lookFadeOut').addEventListener('change', () => { void send({ fadeOut: $('lookFadeOut').checked }); });
  $('lookCrossfade').addEventListener('change', () => { void send({ crossfade: $('lookCrossfade').checked }); });
  $('lookResetBtn').addEventListener('click', () => { dirty = null; void send({ reset: true }); });
  $('lookCloseBtn').addEventListener('click', () => { open = false; redraw(); });
  $('lookGoBtn').addEventListener('click', () => {
    const e = page.ed, c = e && e.session.selected();
    if (!c) return;
    if (!e.bridge.halt()) { refuse('TOUCHING'); return; }
    stopPlayback(false);
    const f = e.session.clampFrame(frameAtOrAfter(c.timelineStartUs, e.session.frameRate));
    e.bridge.follow(f); showFrame(f); refresh();
  });
  $('lookBtn').addEventListener('click', () => {
    if (!page.ed || !leaveText()) return;
    open = $('lookPanel').hidden;
    if (open) { page.soundOpen = false; page.speedOpen = false; }
    redraw();
  });

  /** 画面の表示に合わせて、欄を出し入れする。 @param {any} s 今の編集（無ければ null） @param {number} frame */
  function draw(s, frame) {
    const clip = s ? s.selected() : null;
    if (!s || page.soundOpen || page.speedOpen) open = false; // 音の欄・速さの欄を開いたら閉じる
    const show = (open || page.together) && !!clip;
    $('lookBtn').disabled = page.busy || !clip;
    $('lookBtn').setAttribute('aria-pressed', String(show));
    $('lookPanel').hidden = !show;
    if (!show) { now = null; dirty = null; return; }
    if (now && now.id !== clip.id) dirty = null; // 別の場面に、入れていない値を移さない
    now = { id: clip.id, size: s.size };
    text($('lookName'), '場面 ' + (s.clips.indexOf(clip) + 1) + ' の見せ方');
    const t = clip.transform, values = {
      lookScale: Math.round(t.scaleX * 100), lookX: Math.round(t.positionX / s.size.width * 100), lookY: Math.round(t.positionY / s.size.height * 100), lookRot: Math.round(t.rotationDeg)
    };
    const locked = page.switching || page.exporting;
    for (const id of SLIDERS) {
      if (dirty !== id) {
        const v = String(Math.max(limits[id][0], Math.min(limits[id][1], values[id])));
        if ($(id).value !== v) $(id).value = v;
        label(id, values[id]);
      }
      $(id).disabled = locked;
    }
    $('lookFadeIn').checked = clip.fadeInUs > 0; $('lookFadeOut').checked = clip.fadeOutUs > 0;
    $('lookFadeIn').disabled = $('lookFadeOut').disabled = locked;
    $('lookCrossfade').checked = clip.crossfadeInUs > 0;
    $('lookCrossfade').disabled = locked || !(clip.crossfadeInUs > 0 || canCrossfade(s.clips, clip, s.frameRate));
    $('lookResetBtn').disabled = locked;
    const head = Math.floor(frame * 1e6 * s.frameRate.den / s.frameRate.num + 0.5);
    $('lookAway').hidden = clip.timelineStartUs <= head && head < clip.timelineEndUs;
  }

  return { draw, commit };
}
