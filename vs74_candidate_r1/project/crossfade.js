// 前後の場面が動きながら混ざる切り替え（番号 4。仕様: docs/design/project-model-v1.3.md）の時刻の計算。純粋な関数。
// 保存の形: crossfadeInUs > 0 の場面は、前の場面の終わりより crossfadeInUs だけ早く始まる。
// 開いた形: 重なりの長さの累計だけ後ろへずらして、重ならない並びにしたもの。命令（長さ調整・削除・並べ替えなど）は開いた形で動かし、あとで重ね直す。
import { fitSceneFades, sortByStart } from './linked-audio.js';

/** 混ぜる長さの初期値（0.5 秒。実験的な初期値）。収まらなければ短くする。 */
export const CROSSFADE_US = 500000;

/** @param {any[]} list 始まりの順の [時刻, ずらす量] @param {number} s */
function offsetAt(list, s) {
  let d = 0;
  for (const [from, cum] of list) { if (from > s) break; d = cum; }
  return d;
}

/**
 * 保存の形 → 開いた形。links は「どの 2 つの場面の境目を、どれだけ混ぜるか」（後ろの場面の ID で引く）。
 * openTime は、場面についていく物の時刻を開いた形へ移す。重なりの中で始まる物は、後ろの場面に付く。
 * @param {readonly any[]} clips 主の映像トラックのクリップ
 */
export function openClips(clips) {
  const sorted = sortByStart(clips.slice());
  /** @type {Map<string, {prevId: string, us: number}>} */
  const links = new Map();
  /** @type {[number, number][]} */
  const marks = [];
  let cum = 0;
  const opened = sorted.map((c, i) => {
    const us = c.crossfadeInUs || 0;
    if (us > 0 && i > 0) links.set(c.id, { prevId: sorted[i - 1].id, us });
    cum += us;
    marks.push([c.timelineStartUs, cum]);
    const { crossfadeInUs: _x, ...rest } = c;
    return { ...rest, timelineStartUs: c.timelineStartUs + cum, timelineEndUs: c.timelineEndUs + cum };
  });
  return { clips: opened, links, openTime: (/** @type {number} */ s) => s + offsetAt(marks, s) };
}

/**
 * 開いた形 → 保存の形。混ぜ合わせは、同じ 2 つの場面が隙間なく隣り合っている所にだけ残す。
 * 場面に収まらなければ短くする: 混ぜる長さは前後の場面より短く、1 つの場面の始まり側と終わり側の効果の合計は場面の長さまで。
 * @param {readonly any[]} opened @param {Map<string, {prevId: string, us: number}>} links
 * @param {(us: number) => number} floorUs 長さを、コマの整数個へ切り下げる
 */
export function closeClips(opened, links, floorUs) {
  const clips = sortByStart(opened.map(c => ({ ...c })));
  const len = clips.map(c => c.timelineEndUs - c.timelineStartUs);
  const xf = clips.map((c, i) => {
    const l = links.get(c.id);
    if (!(l && i > 0 && l.prevId === clips[i - 1].id && clips[i - 1].timelineEndUs === c.timelineStartUs)) return 0;
    return Math.min(l.us, len[i] - 1, len[i - 1] - 1);
  });
  clips.forEach((c, i) => {
    const next = i + 1 < clips.length ? xf[i + 1] : 0;
    if (!(xf[i] > 0 || next > 0)) return;
    const fitted = fitSceneFades(xf[i] || c.fadeInUs || 0, next || c.fadeOutUs || 0, len[i]);
    if (xf[i] > 0) xf[i] = fitted.fadeInUs; else if (c.fadeInUs > 0) c.fadeInUs = fitted.fadeInUs;
    if (next > 0) xf[i + 1] = fitted.fadeOutUs; else if (c.fadeOutUs > 0) c.fadeOutUs = fitted.fadeOutUs;
  });
  /** @type {[number, number][]} */
  const marks = [];
  let cum = 0;
  clips.forEach((c, i) => {
    const l = links.get(c.id), us = xf[i] > 0 && l && xf[i] !== l.us ? floorUs(xf[i]) : xf[i];
    cum += us;
    marks.push([c.timelineStartUs, cum]);
    c.crossfadeInUs = us;
    c.timelineStartUs -= cum;
    c.timelineEndUs -= cum;
  });
  return { clips, closeTime: (/** @type {number} */ t) => t - offsetAt(marks, t) };
}
