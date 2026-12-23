// 出力のコマ k に、どのクリップの、元の動画のどの時刻の絵を見せるか。純粋な関数。
// 時刻は edit-core の frameToUs（整数の分数計算）だけで決め、足し算を繰り返さない。どのコマを見せるかは、編集画面と同じ seekUsForFrame と locate を使う。
// 出力の速さは編集の速さの整数分の 1 なので、出力のコマ k は編集のコマ k × divisor と同じ時刻になる。
import { frameToUs } from '../edit-core/index.js';
import { frameAtOrAfter, frameCountFor, seekUsForFrame } from '../editor/frames.js';
import { locate } from '../playback/frame-pick.js';
import { KEYFRAME_SEC } from './constants.js';
import { rateDivisor } from './job.js';

/** @param {import('./job.js').ExportJob} job */
export function createFramePlan(job) {
  const { playlist } = job, rate = job.output.frameRate, { clips, durationUs } = playlist;
  const divisor = /** @type {number} */ (rateDivisor(playlist.frameRate, rate));
  const spans = /** @type {any[]} */ (clips);
  const frameCount = frameCountFor(durationUs, rate);
  const gop = Math.max(1, Math.ceil(KEYFRAME_SEC * rate.num / rate.den));
  /** 出力のコマ k の場所。 @param {number} k */
  const placeOf = k => locate(playlist, seekUsForFrame(spans, k * divisor, playlist.frameRate, durationUs));
  /** クリップ i を最初に見せる出力のコマ（1 コマも見せないなら null）。 @param {number} i */
  function firstFrameOf(i) {
    const near = frameAtOrAfter(clips[i].timelineStartUs, rate);
    for (const k of [near - 1, near]) {
      if (k < 0 || k >= frameCount) continue;
      const p = placeOf(k);
      if (p.kind === 'clip' && p.clipIndex === i) return k;
    }
    return null;
  }
  const firstFrames = clips.map((_, i) => firstFrameOf(i)), starts = new Set(firstFrames.filter(k => k !== null));
  return {
    frameCount, divisor, gop, firstFrames,
    /** @param {number} k */
    at(k) {
      const tUs = frameToUs(k, rate);
      return { tUs, durationUs: frameToUs(k + 1, rate) - tUs, place: placeOf(k), keyFrame: k % gop === 0 || starts.has(k) };
    },
    /** 次に見せるクリップ（i より後ろで、1 コマ以上見せるもの）と、その最初の元の動画の時刻。 @param {number} i */
    nextOf(i) {
      for (let n = i + 1; n < clips.length; n++) {
        const k = firstFrames[n];
        if (k === null) continue;
        const p = placeOf(k);
        return { clipIndex: n, sourceUs: p.kind === 'clip' ? p.sourceUs : clips[n].sourceInUs, tUs: frameToUs(k, rate) };
      }
      return null;
    }
  };
}
