// 素材を、タイムラインの指定の段・時刻に置く（ドラッグで置く）。純粋な関数。
// 指を離す前の見せ方（波形・写し）と、離したあとの確定が、同じ関数を使う。だから見えたとおりに置かれる。
import { COMMANDS, COMMANDS_V5, EditError, frameToUs } from '../edit-core/index.js';
import { mainVideoTrack } from '../playback/from-project.js';
import { OVERLAY_VIDEO_LIMIT } from '../playback/playlist.js';
import { laneMap } from '../project/lanes.js';
import { changeFades, NEW_BGM } from './bgm-plan.js';
import { frameAtOrAfter } from './frames.js';
import { newOverlayTransform } from './overlay-plan.js';
import { newTextTime } from './text-plan.js';

/** 主の段に写真を足したときの長さ（秒）。session.js の imageAdd と同じ。 */
const NEW_IMAGE_SEC = 5;
/** 段に重ねる動画の大きさと位置。ui2/overlay-video-panel.js と同じ（実験的な初期値）。 */
const OVERLAY_SCALE = 0.4, OVERLAY_OFFSET = 0.27;

/** @param {string} code */
const refuse = code => { throw new EditError(code, code); };
/** @param {any} p */
const seqOf = p => p.sequences.find((/** @type {any} */ q) => q.id === p.activeSequenceId);
/** @param {any} seq */
const allTracks = seq => [...seq.videoTracks, ...seq.audioTracks, ...(seq.textTracks || [])];
/** @param {any} project @param {string} id @returns {any} */
export const clipIn = (project, id) => allTracks(seqOf(project)).flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id);
/** @param {any} p */
const mainClips = p => mainVideoTrack(seqOf(p)).clips.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs);
/** @param {any} p */
const mainEndUs = p => mainClips(p).reduce((/** @type {number} */ n, /** @type {any} */ c) => Math.max(n, c.timelineEndUs), 0);

/**
 * 入れる場所（時刻）から、前に入れる場面を決める（近い方の境目）。null は末尾。隙間があるときは、並べ直さず末尾にする。
 * @param {any} project @param {number} atUs @returns {string|null}
 */
export function insertBefore(project, atUs) {
  const clips = mainClips(project);
  let end = 0;
  for (const c of clips) { if (c.timelineStartUs > end) return null; end = c.timelineEndUs; }
  const next = clips.find((/** @type {any} */ c) => atUs < (c.timelineStartUs + c.timelineEndUs) / 2);
  return next ? next.id : null;
}

/** その段の、[startUs, endUs) にかかるものがあるか。 @param {any} seq @param {number} lane @param {number} startUs @param {number} endUs */
function laneBusy(seq, lane, startUs, endUs) {
  return [...laneMap(seq)].some(([t, n]) => n === lane && t.clips.some((/** @type {any} */ c) => c.timelineStartUs < endUs && startUs < c.timelineEndUs));
}
/** 音をメインの段に落としたときの行き先: メインの下で、空いているいちばん近い段。無ければ新しい段。 @param {any} project @param {number} startUs @param {number} endUs */
function soundRow(project, startUs, endUs) {
  const seq = seqOf(project), map = laneMap(seq);
  const lanes = [...new Set(map.values())].filter(n => n < 0).sort((a, b) => b - a);
  const free = lanes.find(n => !laneBusy(seq, n, startUs, endUs) && ![...map].some(([t, m]) => m === n && t.locked));
  return free === undefined ? 'below' : free;
}
/** 同じ時刻に重なる動画が、上限に達しているか（ui2/overlay-video-panel.js と同じ数え方）。 @param {any} project @param {number} startUs @param {number} endUs */
function overlayFull(project, startUs, endUs) {
  const seq = seqOf(project), main = mainVideoTrack(seq);
  const videos = seq.videoTracks.filter((/** @type {any} */ t) => t !== main && t.enabled !== false).flatMap((/** @type {any} */ t) => t.clips.filter((/** @type {any} */ c) => c.kind === 'video'));
  const at = [startUs, ...videos.map((/** @type {any} */ c) => c.timelineStartUs).filter((/** @type {number} */ t) => t > startUs && t < endUs)];
  return at.some(t => videos.filter((/** @type {any} */ c) => c.timelineStartUs <= t && t < c.timelineEndUs).length >= OVERLAY_VIDEO_LIMIT);
}

/**
 * @typedef {{kind: 'video', input: any, durationUs: number}|{kind: 'image', asset: any}|{kind: 'audio', asset: any}} PlaceItem
 *   video の input は appendClip の入力に audioStreams を足したもの（clipId を除く）
 * @typedef {{row: 'main'|'above'|'below'|number, startUs: number}} PlacePlan main は前後の境目に入る。段の番号はその時刻から。above・below は段を足して置く
 */

/**
 * 置いたあとの編集データを返す（revision は 1 つだけ進む）。置けなければ EditError（OVERLAP・TRACK_LOCKED・OVERLAY_LIMIT など）。
 * @param {any} present @param {PlacePlan} plan @param {PlaceItem} item @param {{clipId: string, trackId: string, size: {width: number, height: number}, migration?: any}} o
 *   migration は、番号 1 の編集データを移すときに要る音の情報
 * @returns {{project: any, clipId: string, row: 'main'|number}}
 */
export function placeInProject(present, plan, item, o) {
  const { clipId } = o, seq0 = seqOf(present), rate = seq0.frameRate;
  let project = present, migration = present.schemaVersion === 1 ? o.migration : undefined;
  /** 命令を 1 つ使う。番号 1 からの移行は、最初の 1 回だけ渡す。 @param {string} name @param {any} input */
  const use = (name, input) => {
    const r = /** @type {any} */ (COMMANDS_V5)[name](project, migration ? { ...input, migration } : input);
    project = r.project; migration = undefined;
    return r;
  };
  const done = (/** @type {'main'|number} */ row) => ({ project: { ...project, revision: present.revision + 1 }, clipId, row });
  const length = () => item.kind === 'video' ? item.durationUs : item.kind === 'audio' ? item.asset.durationUs : 0;

  let row = plan.row;
  if (row === 'main' && item.kind === 'audio') row = soundRow(present, plan.startUs, plan.startUs + length());

  if (row === 'main') {
    const before = insertBefore(present, plan.startUs);
    if (item.kind === 'video') {
      const v1 = present.schemaVersion === 1, table = /** @type {any} */ (v1 ? COMMANDS : COMMANDS_V5);
      const { audioStreams, ...plain } = item.input;
      const added = table.appendClip(present, { ...(v1 ? plain : item.input), clipId }).project;
      project = added;
      if (before !== null) {
        const order = mainClips(added).map((/** @type {any} */ c) => c.id).filter((/** @type {string} */ id) => id !== clipId);
        order.splice(order.indexOf(before), 0, clipId);
        project = table.reorderClips(added, { order }).project;
      }
    } else if (item.kind === 'image') {
      const next = mainClips(present).find((/** @type {any} */ c) => c.id === before);
      const at = next ? next.timelineStartUs : mainEndUs(present), first = frameAtOrAfter(at, rate);
      const durationUs = frameToUs(first + Math.max(1, Math.round(NEW_IMAGE_SEC * rate.num / rate.den)), rate) - at;
      use('addImageClip', { asset: item.asset, clipId, durationUs, ...(next ? { beforeClipId: next.id } : {}) });
    }
    return done('main');
  }

  const startUs = plan.startUs, endOfMain = mainEndUs(present);
  if (startUs < 0 || startUs >= endOfMain) refuse('OUTSIDE_MAIN');
  const image = item.kind === 'image' ? newTextTime(Math.round(startUs * rate.num / (rate.den * 1e6)), rate, endOfMain) : null;
  const audioOut = item.kind === 'audio' ? Math.min(item.asset.durationUs, endOfMain - startUs) : 0;
  const endUs = startUs + (image ? image.durationUs : item.kind === 'audio' ? audioOut : length());
  if (row === 'above' || row === 'below') row = use('addLane', { side: row }).lane;
  const lane = /** @type {number} */ (row), seq = seqOf(project);
  if ([...laneMap(seq)].some(([t, n]) => n === lane && t.locked)) refuse('TRACK_LOCKED');
  if (laneBusy(seq, lane, startUs, endUs)) refuse('OVERLAP');

  if (item.kind === 'video') {
    if (overlayFull(project, startUs, endUs)) refuse('OVERLAY_LIMIT');
    use('addOverlayVideo', { ...item.input, clipId, startUs, transform: { scaleX: OVERLAY_SCALE, scaleY: OVERLAY_SCALE, positionX: Math.round(o.size.width * OVERLAY_OFFSET), positionY: Math.round(o.size.height * OVERLAY_OFFSET) } });
  } else if (item.kind === 'image') {
    use('addOverlayImage', { asset: item.asset, clipId, startUs, durationUs: /** @type {any} */ (image).durationUs, transform: newOverlayTransform(item.asset, o.size) });
  } else {
    // 自分で段を選ぶと、同じトラックの別の音と重なることがある。行き先の段のトラックが使えなければ、新しいトラックに置いてから段を移す
    const had = [...laneMap(seqOf(project))].find(([t, n]) => n === lane && seqOf(project).audioTracks.includes(t) && t.followMode === 'fixed' && t.gain === 1 && !t.muted && t.enabled !== false);
    const trackId = had ? had[0].id : o.trackId;
    if (!had) use('addTrack', { kind: 'audio', followMode: 'fixed', name: 'BGM', trackId });
    use('addAudioClip', { asset: item.asset, clipId, startUs, trackId, sourceInUs: 0, sourceOutUs: audioOut, gain: NEW_BGM.gain, ...changeFades(NEW_BGM, { fadeOutUs: NEW_BGM.fadeOutUs }, audioOut) });
  }
  const own = allTracks(seqOf(project)).find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === clipId));
  if (laneMap(seqOf(project)).get(own) !== lane) use('moveToLane', { clipId, lane });
  // 途中で作って空になったトラックは残さない（空の段が増えて見える）
  const known = new Set(allTracks(seq0).map((/** @type {any} */ t) => t.id));
  const clean = JSON.parse(JSON.stringify(project)), s = seqOf(clean);
  for (const key of /** @type {const} */ (['videoTracks', 'audioTracks', 'textTracks'])) {
    if (!s[key]) continue;
    s[key] = s[key].filter((/** @type {any} */ t) => known.has(t.id) || t.clips.length > 0);
  }
  project = clean;
  return done(lane);
}
