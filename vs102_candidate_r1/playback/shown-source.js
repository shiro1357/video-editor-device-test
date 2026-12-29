// 編集のコマで見せる、元の動画の時刻（VS-95）。純粋な関数。再生・書き出し・追いかけ・静止画が、同じ絵を選ぶための 1 か所。
// 逆再生は「前向きにしたときに、裏返した位置の編集のコマで見せる絵」にする。時刻をそのまま裏返すと、
// 場面の切れ目がコマの途中のときに 1 コマずれて、場面の外の（隣の）絵が出る。逆再生でない場面は、sourceUsAt のまま。
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';
import { playSourceUsAt, sourceUsAt, speedValue } from '../project/speed.js';
import { curvePercent } from '../project/speed-curve.js';

/** シークの時刻を、コマの始まりから少しだけ後ろにする量。マイクロ秒の丸め・元動画の時刻の刻みで、1 つ前のコマが選ばれるのを避ける（実験的な値）。 */
export const SEEK_INSET_US = 2000;
/**
 * 編集のコマを見せる時刻の、コマの始まりからのずらし。速さを変えた場面では、「元の動画の時刻で」同じ量だけ後ろになる。
 * @param {any} clip @param {number} sourceUs その場所の元の時刻（速度カーブは、その場所の速さで） @param {number} frameLengthUs
 */
export const seekInset = (clip, sourceUs, frameLengthUs) => Math.min(clip.sourceInUs === undefined ? SEEK_INSET_US : Math.ceil(SEEK_INSET_US / (clip.speedCurve ? curvePercent(clip.speedCurve, sourceUs) / 100 : speedValue(clip))), Math.floor(frameLengthUs / 4));

/** tUs 以後に始まる最初のコマ。 @param {number} tUs @param {{num: number, den: number}} rate */
const frameFrom = (tUs, rate) => { const k = usToFrame(tUs, rate); return frameToUs(k, rate) < tUs ? k + 1 : k; };

/** @param {any} clip @param {number} tUs @param {{num: number, den: number}} rate 編集のコマの速さ @returns {number} */
export function shownSourceUsAt(clip, tUs, rate) {
  if (!clip.reversed) return sourceUsAt(clip, tUs);
  // 場面の中で始まる編集のコマは first 〜 last。1 つも無いほど短ければ、時刻をそのまま裏返す
  const first = frameFrom(clip.timelineStartUs, rate), last = frameFrom(clip.timelineEndUs, rate) - 1;
  if (last < first) return playSourceUsAt(clip, tUs);
  const k = first + last - Math.max(first, Math.min(last, usToFrame(Math.max(0, tUs), rate)));
  const at = frameToUs(k, rate), forward = { ...clip, reversed: false };
  return sourceUsAt(forward, Math.min(at + seekInset(forward, sourceUsAt(forward, at), frameToUs(k + 1, rate) - at), clip.timelineEndUs - 1));
}
