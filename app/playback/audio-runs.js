// 続いているクリップ（分割しただけの所）を、音の取り出しの 1 続きにまとめる。純粋な関数。
// 1 続きは、1 つの取り出し（解読器 1 つ）で読む。鳴る音は、分割する前と 1 サンプルも違わない（クリップの端での切り直しが無くなるだけ）。
// 使うのは再生だけ。書き出し（app/export/audio-mix.js）は、クリップごとのまま。
import { levelOf, mixOf } from './audio-level.js';
import { isSpeedChanged, sameNoise } from '../project/index.js';

/** b が a のすぐ続きか（同じ素材で、元の時刻も、帯の時刻もつながる）。 @param {any} a @param {any} b */
const follows = (a, b) => !a.stretch && !b.stretch && !a.muted && !b.muted && !isSpeedChanged(a) && !isSpeedChanged(b) && a.sourceKey === b.sourceKey && a.sourceOutUs === b.sourceInUs && a.timelineEndUs === b.timelineStartUs && sameNoise(a.noiseReduction, b.noiseReduction);
/** つなぎ目で音量・左右が変わらないか（BGM）。 @param {any} a @param {any} b */
const sameLevel = (a, b) => a.gain === b.gain && a.channel === b.channel && a.pan === b.pan && !a.fadeOutUs && !b.fadeInUs;
/** 場面ごとの音の設定が同じで、フェードが無いか（動画の音）。 @param {any} a @param {any} b */
const sameSound = (a, b) => [a, b].every(c => !c.sound || (!c.sound.fadeInUs && !c.sound.fadeOutUs)) &&
  ['gain', 'channel', 'pan'].every(k => (a.sound ? a.sound[k] : undefined) === (b.sound ? b.sound[k] : undefined));

/**
 * 列（audioLanes の 1 つ）のクリップを、続いている所でまとめる。
 * @param {ReturnType<typeof import('./audio-level.js').audioLanes>[number]} lane
 * @returns {{playlist: import('./playlist.js').Playlist, levelFor: (i: number, R: number) => (((n: number) => number)|null), mixFor: (i: number) => ({from: number[], k: number[]}|null), groupOf: number[]}}
 *   playlist: まとめたあとの並び（クリップの members は、元のクリップの数）。groupOf: 元のクリップの番号 → まとめたあとの番号
 */
export function mergeLane(lane) {
  const { clips } = lane.playlist;
  /** @type {any[]} */ const out = [];
  /** @type {number[]} */ const first = [], groupOf = [];
  clips.forEach((c, i) => {
    const a = out[out.length - 1];
    if (a && follows(a, c) && (lane.original ? !(a.audioInUs || a.audioOutUs || /** @type {any} */ (c).audioInUs || /** @type {any} */ (c).audioOutUs) && sameSound(a, c) : sameLevel(a, c))) {
      a.sourceOutUs = c.sourceOutUs; a.timelineEndUs = c.timelineEndUs; a.members++;
      if (!lane.original) a.fadeOutUs = /** @type {any} */ (c).fadeOutUs;
    } else { out.push({ ...c, members: 1 }); first.push(i); }
    groupOf.push(out.length - 1);
  });
  return {
    playlist: { ...lane.playlist, clips: out }, groupOf,
    levelFor: (i, R) => (lane.original ? lane.levelFor(first[i], R) : levelOf(out[i], out[i], R)),
    mixFor: i => (lane.original ? lane.mixFor(first[i]) : mixOf(out[i]))
  };
}

/**
 * つなぎ目の記録を、元のクリップの番号に戻す。まとめた所の中は、続けて鳴らしていれば隙間 0・重なり 0。
 * @param {ReturnType<typeof import('./schedule.js').createAudioScheduler>} scheduler まとめたあとの並びの計算機 @param {readonly number[]} groupOf @param {readonly number[]} starts 元のクリップの始まり（出力のサンプル番号）
 */
export function clipJunctions(scheduler, groupOf, starts) {
  const list = scheduler.junctions();
  return groupOf.slice(1).map((g, k) => {
    const index = k + 1;
    if (groupOf[k] !== g) return { ...list[g - 1], index };
    const u = scheduler.usedOf(g), on = !!u && u.first < starts[index] && starts[index] < u.last;
    return { index, intendedGapSamples: 0, gapSamples: on ? 0 : null, overlapSamples: on ? 0 : null };
  });
}
