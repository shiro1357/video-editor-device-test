// BGM の時間・音量の計算。純粋な関数（DOM に触らない）。数値はどれも「実験的な初期値」。
// BGM は 1 段だけで、重ねない。動画の終わりより後ろに出た分は、消さずに残す（鳴らないだけ）。帯に見せるのは、動画の終わりまで。
import { frameToUs, usToFrame } from '../edit-core/index.js';
import { fitFades } from '../project/index.js';
import { frameAtOrAfter } from './frames.js';

/** 足したときの音量・フェード。 */
export const NEW_BGM = Object.freeze({ gain: 0.25, fadeInUs: 1000000, fadeOutUs: 2000000 });
/** 音量（％）とフェード（秒）のつまみの範囲。 */
export const GAIN_PERCENT_MAX = 200;
export const FADE_SEC_MAX = 10;
/** これより短い空きには、足さない。 */
const MIN_ROOM_US = 1000000;

/** @typedef {{num: number, den: number}} Rate @typedef {{id: string, timelineStartUs: number, timelineEndUs: number, sourceInUs: number, sourceOutUs: number, sourceEndUs: number}} BgmSpan sourceEndUs: 元の音の長さ */

/** 時刻を格子の上で n コマ動かす。 @param {number} us @param {number} n @param {Rate} rate */
const step = (us, n, rate) => (n === 0 ? us : frameToUs(Math.max(0, (n > 0 ? usToFrame(us, rate) : frameAtOrAfter(us, rate)) + n), rate));

/**
 * 新しい BGM を置ける、いちばん前の空き。無ければ null。lenUs は、隣の BGM までの長さ（隣が無ければ Infinity）。
 * @param {readonly BgmSpan[]} items 始まりの順 @param {number} durationUs 動画の長さ
 */
export function roomForBgm(items, durationUs) {
  const least = Math.min(MIN_ROOM_US, durationUs);
  let at = 0;
  for (const x of [...items, null]) {
    const end = x ? x.timelineStartUs : Infinity;
    if (at < durationUs && Math.min(end, durationUs) - at >= least) return { startUs: at, lenUs: end - at };
    if (x) at = Math.max(at, x.timelineEndUs);
  }
  return null;
}

/** @param {readonly BgmSpan[]} items @param {BgmSpan} c */
const around = (items, c) => ({
  prev: items.reduce((m, x) => (x.id !== c.id && x.timelineEndUs <= c.timelineStartUs ? Math.max(m, x.timelineEndUs) : m), 0),
  next: items.reduce((m, x) => (x.id !== c.id && x.timelineStartUs >= c.timelineEndUs ? Math.min(m, x.timelineStartUs) : m), Infinity)
});

/**
 * 端を動かす。最短 1 コマ・時刻 0・動画の終わり・元の音の端・隣の BGM で止まる。
 * 動画の終わりより後ろに出ている BGM の終わりは、見えている端（動画の終わり）から動かす。
 * @param {{items: readonly BgmSpan[], clipId: string, edge: 'start'|'end', frames: number, rate: Rate, durationUs: number}} o
 * @returns {{startUs: number, endUs: number, deltaUs: number, limited: boolean}} endUs は見せる終わり
 */
export function planBgmTrim(o) {
  const c = /** @type {BgmSpan} */ (o.items.find(x => x.id === o.clipId)), { rate } = o, s = c.timelineStartUs, e = c.timelineEndUs, shown = Math.min(e, o.durationUs), { prev, next } = around(o.items, c);
  let from, want, lo, hi;
  if (o.edge === 'start') {
    from = s;
    lo = Math.min(s, Math.max(prev, s - c.sourceInUs));
    hi = Math.max(s, frameToUs(Math.max(0, frameAtOrAfter(shown, rate) - 1), rate));
  } else {
    from = shown;
    lo = Math.min(shown, frameToUs(usToFrame(s, rate) + 1, rate));
    hi = Math.max(shown, Math.min(next, e + (c.sourceEndUs - c.sourceOutUs), o.durationUs));
  }
  want = step(from, o.frames, rate);
  const at = Math.max(lo, Math.min(hi, want)), limited = at !== want || (o.frames < 0 && at === lo) || (o.frames > 0 && at === hi);
  // 見えている端が動かなければ、変えない（鳴らない部分を、知らないうちに切らない）
  const deltaUs = at === from ? 0 : at - (o.edge === 'start' ? s : e);
  return { startUs: o.edge === 'start' ? at : s, endUs: o.edge === 'end' ? at : shown, deltaUs, limited };
}

/** 全体を動かす（長さは変えない）。始まりは、時刻 0 から動画の最後のコマまで。隣の BGM は越えない。 @param {{items: readonly BgmSpan[], clipId: string, frames: number, rate: Rate, durationUs: number}} o */
export function planBgmMove(o) {
  const c = /** @type {BgmSpan} */ (o.items.find(x => x.id === o.clipId)), s = c.timelineStartUs, len = c.timelineEndUs - s, { prev, next } = around(o.items, c);
  const last = Math.max(s, Math.min(next - len, frameToUs(Math.max(0, frameAtOrAfter(o.durationUs, o.rate) - 1), o.rate)));
  const want = step(s, o.frames, o.rate), startUs = Math.max(Math.min(s, prev), Math.min(last, want));
  return { startUs, endUs: Math.min(startUs + len, o.durationUs), deltaUs: startUs - s, limited: startUs !== want };
}

/** フェードを片方変えたときの両方の値。長さに収まらなければ、変えていない方を短くする。 @param {{fadeInUs: number, fadeOutUs: number}} now @param {{fadeInUs?: number, fadeOutUs?: number}} change @param {number} lenUs */
export function changeFades(now, change, lenUs) {
  if (change.fadeOutUs !== undefined) return fitFades(now.fadeInUs, change.fadeOutUs, lenUs);
  const fadeInUs = Math.min(change.fadeInUs ?? now.fadeInUs, lenUs);
  return { fadeInUs, fadeOutUs: Math.min(now.fadeOutUs, lenUs - fadeInUs) };
}

/** BGM に、鳴らない部分があるか。'part': 終わりが動画の後ろ、'all': 全部が動画の後ろ。 @param {{timelineStartUs: number, timelineEndUs: number}} c @param {number} durationUs @returns {null|'part'|'all'} */
export const silentPart = (c, durationUs) => (c.timelineStartUs >= durationUs ? 'all' : c.timelineEndUs > durationUs ? 'part' : null);
