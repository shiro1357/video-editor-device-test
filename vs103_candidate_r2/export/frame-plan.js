// 出力のコマ k に、どのクリップの、元の動画のどの時刻の絵を見せるか。純粋な関数。
// 時刻は edit-core の frameToUs（整数の分数計算）だけで決め、足し算を繰り返さない。どのコマを見せるかは、編集画面と同じ seekUsForFrame と locate を使う。
// 出力のコマ k には、その始まりの時刻に見えている編集のコマ（usToFrame(frameToUs(k, 出力), 編集)）をそのまま使う。混ぜて作らない。
// 出力の速さが編集の速さの整数分の 1 なら、編集のコマ k × 整数 と同じになる。
import { frameToUs, usToFrame } from '../edit-core/index.js';
import { frameAtOrAfter, frameCountFor, seekUsForFrame } from '../editor/frames.js';
import { locate } from '../playback/frame-pick.js';
import { KEYFRAME_SEC } from './constants.js';
import { spanOf } from './job.js';

/** @param {import('./job.js').ExportJob} job */
export function createFramePlan(job) {
  const { playlist } = job, rate = job.output.frameRate, { clips } = playlist;
  // 範囲（VS-60）があれば、出力のコマ 0 は範囲の始まりの編集のコマ。編集の時刻は、コマの番号で足す（マイクロ秒を足して丸めをずらさない）
  const { startFrame, durationUs, ranged } = spanOf(job);
  const spans = /** @type {any[]} */ (clips);
  // コマ数は「始まりが全体の長さより前のコマ」の数。ただし、クリップの長さをマイクロ秒に丸めた分（1 本につき 1 マイクロ秒まで）が
  // 積もっただけの最後のコマは作らない（元の動画に無い、同じ絵の 1 コマが最後に増える。D-069）
  // 範囲のときは、区間の両端の丸めの差が 1 マイクロ秒多く出る（1 クリップでも）。そのぶんを足して比べる
  const full = frameCountFor(durationUs, rate), rounding = ranged ? durationUs - frameToUs(full - 1, rate) - 1 : durationUs - frameToUs(full - 1, rate);
  const frameCount = full > 1 && rounding < clips.length ? full - 1 : full;
  const gop = Math.max(1, Math.ceil(KEYFRAME_SEC * rate.num / rate.den));
  /** 出力のコマ k の始まりに見えている、編集のコマ。 @param {number} k */
  const editFrameOf = k => startFrame + usToFrame(frameToUs(k, rate), playlist.frameRate);
  /** 出力のコマ k の場所。 @param {number} k */
  const placeOf = k => locate(playlist, seekUsForFrame(spans, editFrameOf(k), playlist.frameRate, playlist.durationUs));
  /** クリップ i を最初に見せる出力のコマ（1 コマも見せないなら null）。 @param {number} i */
  function firstFrameOf(i) {
    // クリップの始まり以後の最初の編集のコマを、最初に見せる出力のコマ
    const k = frameAtOrAfter(frameToUs(Math.max(0, frameAtOrAfter(clips[i].timelineStartUs, playlist.frameRate) - startFrame), playlist.frameRate), rate);
    if (k >= frameCount) return null;
    const p = placeOf(k);
    return p.kind === 'clip' && p.clipIndex === i ? k : null;
  }
  const firstFrames = clips.map((_, i) => firstFrameOf(i)), starts = new Set(firstFrames.filter(k => k !== null));
  return {
    frameCount, editFrameOf, gop, firstFrames,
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
