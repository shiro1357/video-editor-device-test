// 作った映像が、今の編集の絵と同じかを見分ける印（VS-100）。純粋な関数。
// 区間 [始まり, 終わり) の「絵」に関わる値だけを文字列にして、作ったときのものと比べる。音の値は入れない。
// - 区間に重ならない場面・重ねた物・文字は入れない（関係ない所の編集では変わらない）。
// - 動きも効果の時間差も無いふつうの場面は、「どの元のどの時刻が、区間のどこに見えるか」だけにする（区間の外で切っても変わらない）。
// - 動き・速さ・切り替えなど、場面の端の位置で絵が変わりうるものは、まるごと入れる。立ち絵は、いつも全部入れる。迷うものは「変わった」側に倒す。
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';

/** 絵の描き方・映像の作り方を変えたら上げる（前の版で作った映像を使わない）。 */
export const PRERENDER_SPEC = 'prerender/1';

/** 区間（編集のコマの番号）の時刻。 @param {any} playlist @param {{startFrame: number, endFrame: number}} range */
export function rangeUs(playlist, range) {
  return { startUs: frameToUs(range.startFrame, playlist.frameRate), endUs: Math.min(playlist.durationUs, frameToUs(range.endFrame, playlist.frameRate)) };
}

const NOT_PICTURE = ['clipId', 'sound', 'noSound'];
/** 端の位置が変わっても、中の絵が変わらない場面か。 @param {any} c */
const isPlain = c => !c.reversed && !c.speedCurve && !c.keyframes && !c.animation && !(c.cover && c.cover.keyframes) && !c.fadeInUs && !c.fadeOutUs && !c.crossfadeInUs && !c.transitionType
  && (c.sourceInUs === undefined || c.sourceOutUs - c.sourceInUs === c.timelineEndUs - c.timelineStartUs);

/** @param {any} c 場面か、重ねた物 @param {number} startUs @param {number} endUs */
function pictureOf(c, startUs, endUs) {
  const rest = Object.fromEntries(Object.entries(c).filter(([k]) => !NOT_PICTURE.includes(k)));
  if (!isPlain(c)) return rest;
  const { sourceInUs, sourceOutUs: _, timelineStartUs, timelineEndUs, ...keep } = rest;
  // 写真は、どの時刻でも同じ絵
  return { ...keep, plain: [Math.max(startUs, timelineStartUs), Math.min(endUs, timelineEndUs)], ...(sourceInUs === undefined || c.image ? {} : { offsetUs: sourceInUs - timelineStartUs }) };
}

/**
 * @param {any} playlist 検査を通った再生リスト（validatePlaylist の結果） @param {{startFrame: number, endFrame: number}} range
 * @returns {string|null} 区間が編集に収まらなければ null
 */
export function signatureOf(playlist, range) {
  if (!playlist || !(range.startFrame >= 0) || !(range.endFrame > range.startFrame) || frameToUs(range.endFrame - 1, playlist.frameRate) >= playlist.durationUs) return null;
  const { startUs, endUs } = rangeUs(playlist, range);
  const inside = (/** @type {any} */ c) => c.timelineStartUs < endUs && c.timelineEndUs > startUs;
  const pictures = (/** @type {any} */ list) => (list || []).filter(inside).map((/** @type {any} */ c) => pictureOf(c, startUs, endUs));
  const texts = (/** @type {any} */ tracks) => (tracks || []).map((/** @type {any} */ t) => ({ ...t, clips: t.clips.filter(inside) })).filter((/** @type {any} */ t) => t.clips.length);
  return JSON.stringify([PRERENDER_SPEC, range.startFrame, range.endFrame, endUs, playlist.frameRate.num, playlist.frameRate.den, playlist.width, playlist.height, playlist.fit || '', playlist.background || '',
    pictures(playlist.clips), pictures(playlist.overlays), texts(playlist.textTracks), texts(playlist.belowTextTracks), playlist.tachie || [], ...(playlist.compounds ? [playlist.compounds] : [])]);
}

/** その時刻に重なっている絵の数（場面と、重ねた物。文字と音は数えない。ボタンの「推奨」「必要」に使う）。 @param {any} playlist @param {number} frame */
export function layersAt(playlist, frame) {
  const us = frameToUs(frame, playlist.frameRate), at = (/** @type {any} */ c) => c.timelineStartUs <= us && us < c.timelineEndUs;
  return playlist.clips.filter(at).length + (playlist.overlays || []).filter(at).length;
}
/** ボタンの様子（承認した見本の決まり）: 作ってあれば done、4 つ以上重なれば need、3 つなら rec。 @param {number} layers @param {boolean} made @returns {'none'|'rec'|'need'|'done'} */
export const stateOf = (layers, made) => (made ? 'done' : layers >= 4 ? 'need' : layers >= 3 ? 'rec' : 'none');

/**
 * 「現在位置」を押したあとの始まりと終わり。どちらも、間を 1 秒はあける（編集が 1 秒より短ければ全体）。最後のコマに置いた終わりは、編集の終わりにする。
 * @param {{startFrame: number, endFrame: number}} range @param {'start'|'end'} edge @param {number} frame 再生位置 @param {number} frameCount @param {{num: number, den: number}} rate
 */
export function moveEdge(range, edge, frame, frameCount, rate) {
  const gap = Math.min(frameCount, Math.max(1, usToFrame(1000000, rate)));
  return edge === 'start' ? { startFrame: Math.max(0, Math.min(frame, range.endFrame - gap)), endFrame: Math.max(range.endFrame, gap) }
    : { startFrame: Math.min(range.startFrame, frameCount - gap), endFrame: Math.min(frameCount, Math.max(frame >= frameCount - 1 ? frameCount : frame, Math.min(range.startFrame, frameCount - gap) + gap)) };
}
/** 編集が短くなったときに、区間を収める。 @param {{startFrame: number, endFrame: number}} range @param {number} frameCount */
export function clampRange(range, frameCount) {
  const endFrame = Math.max(1, Math.min(range.endFrame, frameCount));
  return { startFrame: Math.max(0, Math.min(range.startFrame, endFrame - 1)), endFrame };
}
