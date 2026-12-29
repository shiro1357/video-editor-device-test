// 速度カーブ（番号 8。VS-89）の編集。純粋な関数。仕様: docs/design/project-model-v1.8.md
// 命令は setSpeedCurve の 1 つ。ほかは、今の命令（分割・長さ調整）が、カーブのある場面で使う計算。
// 主の場面の命令は、逆再生の場面を裏返した「写し」で動く（edit-v2.js の shadowOf）ので、点も同じだけ裏返して渡す。
import { curveLength, curveProblem, curveSplit, mirrorCurve, sameCurve } from './speed-curve.js';
import { trimRanges } from './speed.js';

/** 速度カーブを使っているか（番号 8 になる）。 @param {any} project */
export const usesSpeedCurve = project => (project?.sequences || []).some((/** @type {any} */ s) => (s.videoTracks || []).some((/** @type {any} */ t) => (t.clips || []).some((/** @type {any} */ c) => c && 'speedCurve' in c)));

/** 場面の ID → 写しの向きの点（カーブのある場面だけ）。 @param {readonly any[]} clips @param {readonly any[]} assets @returns {Map<string, any>} */
export function curveClips(clips, assets) {
  /** @type {Map<string, any>} */
  const out = new Map();
  for (const c of clips) {
    if (!c.speedCurve) continue;
    const total = c.reversed ? assets.find(a => a.id === c.assetId).videoStreams.find((/** @type {any} */ v) => v.streamId === c.streamId).durationUs : 0;
    out.set(c.id, c.reversed ? mirrorCurve(c.speedCurve, total) : c.speedCurve);
  }
  return out;
}

/** 始まりが動いたとき、中身の上の時刻（cover の動き）をずらす量。カーブが無ければ、帯の上の量と同じ。 @param {any} was @param {any} now @param {number} deltaUs */
export const contentShift = (was, now, deltaUs) => (!now.speedCurve ? deltaUs : now.reversed ? was.sourceOutUs - now.sourceOutUs : now.sourceInUs - was.sourceInUs);

/** @typedef {(code: string, message: string, details?: Record<string, unknown>) => Error} Fail */
/** 写しの、主のクリップ。 @param {any} project */
const clipsOf = project => project.sequences[0].videoTracks[0].clips;
/** 命令の結果の形（呼ぶ側が読むのは、主のクリップだけ）。 @param {any[]} clips */
const resultOf = clips => ({ sequences: [{ videoTracks: [{ clips: clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs) }] }] });

/** 分割（edit-core の splitClip の結果 r の、境目の元の時刻を、カーブで求め直す）。 @param {any} project 写し @param {any} r @param {any} input @param {readonly any[]} curve @param {Fail} fail */
export function splitWithCurve(project, r, input, curve, fail) {
  const own = clipsOf(project).find((/** @type {any} */ c) => c.id === r.leftClipId);
  const mid = curveSplit({ ...own, speedCurve: curve }, input.atUs - own.timelineStartUs);
  if (mid <= own.sourceInUs || mid >= own.sourceOutUs) throw fail('ZERO_LENGTH', '分割すると元の動画の範囲の長さが 0 になる', { atUs: input.atUs, sourceBoundaryUs: mid });
  return { ...r, sourceBoundaryUs: mid, project: resultOf(clipsOf(r.project).map((/** @type {any} */ c) => (c.id === r.leftClipId ? { ...c, sourceOutUs: mid } : c.id === r.rightClipId ? { ...c, sourceInUs: mid } : c))) };
}

/** 長さ調整（決まりと断り方は edit-core の trimClipEdge と同じ）。 @param {any} project 写し @param {any} input @param {readonly any[]} curve @param {{fail: Fail, requireInt: (v: unknown, name: string) => number}} o */
export function trimWithCurve(project, input, curve, { fail, requireInt }) {
  const policy = input.gapPolicy ?? 'ripple';
  if (policy !== 'ripple' && policy !== 'keep') throw fail('INPUT_INVALID', "gapPolicy は 'ripple' か 'keep'");
  if (input.edge !== 'start' && input.edge !== 'end') throw fail('INPUT_INVALID', "edge は 'start' か 'end'");
  const d = requireInt(input.deltaUs, 'deltaUs');
  if (d === 0) throw fail('NO_CHANGE', 'deltaUs が 0（変化なし）');
  const own = clipsOf(project).find((/** @type {any} */ c) => c.id === input.clipId);
  const { timelineStartUs, timelineEndUs, sourceInUs, sourceOutUs } = trimRanges({ ...own, speedCurve: curve }, input.edge, d, policy);
  if (timelineEndUs <= timelineStartUs || sourceOutUs <= sourceInUs) throw fail('ZERO_LENGTH', '長さが 0 以下になる', { timelineStartUs, timelineEndUs });
  const total = project.assets.find((/** @type {any} */ a) => a.id === own.assetId).videoStreams.find((/** @type {any} */ v) => v.streamId === own.streamId).durationUs;
  if (sourceInUs < 0 || sourceOutUs > total) throw fail('SOURCE_OUT_OF_RANGE', '元の動画の範囲 [0, ' + total + '] の外に出る', { sourceInUs, sourceOutUs });
  if (timelineStartUs < 0) throw fail('NEGATIVE_TIME', 'タイムラインの時刻が 0 未満になる', { timelineStartUs });
  if (!Number.isSafeInteger(timelineEndUs)) throw fail('INPUT_INVALID', '時刻が安全な整数の範囲を超える');
  const shift = policy === 'ripple' ? timelineEndUs - timelineStartUs - (own.timelineEndUs - own.timelineStartUs) : 0;
  const clips = clipsOf(project).map((/** @type {any} */ c) => (c.id === own.id ? { ...c, timelineStartUs, timelineEndUs, sourceInUs, sourceOutUs }
    : c.timelineStartUs >= own.timelineEndUs ? { ...c, timelineStartUs: c.timelineStartUs + shift, timelineEndUs: c.timelineEndUs + shift } : c));
  if (clips.some((/** @type {any} */ c) => c.id !== own.id && c.timelineStartUs < timelineEndUs && timelineStartUs < c.timelineEndUs)) throw fail('OVERLAP', '隣の場面に重なる');
  return { project: resultOf(clips), clipId: own.id, timelineStartUs, timelineEndUs, sourceInUs, sourceOutUs };
}

/** @param {any} kit createEditV5 の部品と、findAny・resizeItem */
export function createCurveCommands(kit) {
  const { fail, open, requireKeys, findAny, resizeScene, resizeItem, v2, setItemSpeed } = kit;
  /**
   * 速度カーブを付ける・変える（場面と、重ねた動画）。元の範囲は変えず、帯の長さは点の並びから決まる。points: null は、カーブを外して 1 倍に戻す。
   * 重ねた動画は、始まりを動かさず、ほかのものも動かさない（gapPolicy は使わない）。
   * @param {any} project @param {{clipId: string, points: {sourceUs: number, percent: number}[]|null, gapPolicy?: 'ripple'|'keep', migration?: any}} input
   */
  function setSpeedCurve(project, input) {
    requireKeys(input, ['clipId', 'points', 'gapPolicy', 'migration']);
    const policy = input.gapPolicy ?? 'ripple';
    if (policy !== 'ripple' && policy !== 'keep') throw fail('INPUT_INVALID', "gapPolicy は 'ripple' か 'keep'");
    const { draft, seq, main, excess } = open(project, input.migration);
    const { kind, track, clip } = findAny(seq, input.clipId);
    if (clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', '速さを変えられるのは、動画だけ');
    if (input.points === null) {
      if (!clip.speedCurve) throw fail('NO_CHANGE', '速度カーブは無い');
      return kind === 'main' ? v2.setClipSpeed(project, { clipId: clip.id, speed: 1, gapPolicy: policy }) : setItemSpeed(project, { clipId: clip.id, speed: 1 });
    }
    const problem = curveProblem(input.points);
    if (problem) throw fail('INPUT_INVALID', '速度カーブの' + problem);
    if (sameCurve(clip.speedCurve, input.points)) throw fail('NO_CHANGE', '今と同じ');
    const curve = input.points.map(p => ({ sourceUs: p.sourceUs, percent: p.percent }));
    const length = Math.max(1, curveLength(curve, clip.sourceInUs, clip.sourceOutUs));
    return kind === 'main' ? resizeScene({ draft, seq, main, excess, clip, length, curve, policy }) : resizeItem({ draft, seq, track, clip, length, curve });
  }
  return { setSpeedCurve };
}
