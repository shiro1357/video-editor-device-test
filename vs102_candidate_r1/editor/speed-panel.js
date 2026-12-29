// 速さの欄（VS-45）: 選んでいる動画の場面の速さ（ボタンは 0.5・1・2・4 倍。新しい画面は ui2/speed-rate.js が自由な値を足す）。欄の表示と、画面へのつなぎ。写真の場面には出さない。
// 開いているかは page.speedOpen（音の欄・見せ方の欄と、どれか 1 つだけ出す）。
import { speedOf, speedValue } from '../project/speed.js';
import { speedAudible } from '../playback/speed-audio.js';

/** 「2 倍」。 @param {number} value */
export const speedText = value => Math.round(value * 1000) / 1000 + ' 倍';
/** 1 倍でない場面で出す、音についての文。 @param {number} value 速さ（倍） */
export const speedSoundText = value => (speedAudible(value) ? '音は、声の高さを保って鳴ります' : '8 倍より速いので、この場面の音は鳴りません');

/**
 * @param {any} page 読むのは ed・busy・switching・exporting。欄を開くために speedOpen・soundOpen を書く
 * @param {any} deps 画面の道具（page.js の関数）と、動画の音の情報の係
 */
export function createSpeedWiring(page, { $, command, audioInfo, leaveText, redraw }) {
  const buttons = /** @type {const} */ ([['speed05', 0.5], ['speed1', 1], ['speed2', 2], ['speed4', 4]]);
  /** 欄に出している場面 @type {string|null} */ let shownId = null;
  const text = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };

  /** @param {number} speed */
  async function send(speed) {
    const e = page.ed, id = shownId;
    if (!e || !id) return;
    const clip = e.session.selected();
    if (!clip || clip.id !== id || speedOf(clip)?.value === speed) return;
    const info = await audioInfo(); // 番号 1 の編集は、先に動画の音の情報を読む
    if (page.ed !== e || info === undefined) return;
    command((/** @type {any} */ s, /** @type {number} */ f) => s.sceneSpeed({ clipId: id, speed }, f, info));
    redraw();
  }
  for (const [id, speed] of buttons) $(id).addEventListener('click', () => { void send(speed); });
  $('speedCloseBtn').addEventListener('click', () => { page.speedOpen = false; redraw(); });
  $('speedBtn').addEventListener('click', () => {
    if (!page.ed || !leaveText()) return;
    page.speedOpen = $('speedPanel').hidden;
    if (page.speedOpen) page.soundOpen = false;
    redraw();
  });

  /** 画面の表示に合わせて、欄を出し入れする。 @param {any} s 今の編集（無ければ null） */
  function draw(s) {
    const clip = s ? s.selected() : null, video = !!clip && clip.kind === 'video';
    if (!s || page.soundOpen) page.speedOpen = false; // 音の欄を開いたら閉じる
    const show = !!(page.speedOpen || page.together) && video;
    $('speedBtn').disabled = page.busy || !video;
    $('speedBtn').setAttribute('aria-pressed', String(show));
    $('speedPanel').hidden = !show;
    if (!show) { shownId = null; return; }
    shownId = clip.id;
    const value = speedValue(clip);
    text($('speedName'), '場面 ' + (s.clips.indexOf(clip) + 1) + ' の速さ: ' + (clip.speedCurve ? '平均 ' : '') + speedText(value));
    for (const [id, speed] of buttons) {
      $(id).setAttribute('aria-pressed', String(speed === value && !clip.speedCurve));
      $(id).disabled = page.switching || page.exporting;
    }
    $('speedSilent').hidden = value === 1 && !clip.speedCurve;
    text($('speedSilent'), speedSoundText(value));
  }

  return { draw };
}
