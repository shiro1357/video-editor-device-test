// キーフレームの道具（VS-95）の計算。純粋な関数。画面の要素には触らない。
import { frameToUs, snapToFrame } from '../edit-core/frame-grid.js';

/**
 * 見えている点（クリップの中の時刻の点）を、最初と最後の間で等間隔にする。最初・最後の点と、隠れた点は動かさない。値と進み方はそのまま。
 * 時刻はいちばん近いコマに合わせる。コマに合わせると同じ時刻になる点があるときだけ、合わせない。
 * @param {readonly any[]} points @param {{timelineStartUs: number, timelineEndUs: number}} clip @param {{num: number, den: number}} rate
 * @returns {any[]|null} 並べ直した点の全部。見えている点が 3 つ未満なら null
 */
export function spreadPoints(points, clip, rate) {
  const seen = points.filter(p => p.timeUs >= 0 && p.timeUs < clip.timelineEndUs - clip.timelineStartUs), n = seen.length - 1;
  if (n < 2) return null;
  const a = seen[0].timeUs, b = seen[n].timeUs, even = seen.map((_, i) => (i === n ? b : Math.round(a + (b - a) * i / n)));
  const grid = even.map((t, i) => (i === 0 || i === n ? t : frameToUs(snapToFrame(clip.timelineStartUs + t, rate, 'nearest').frame, rate) - clip.timelineStartUs));
  const times = grid.every((t, i) => i === 0 || t > grid[i - 1]) ? grid : even;
  return points.map(p => { const i = seen.indexOf(p); return i < 0 ? p : { ...p, timeUs: times[i] }; });
}

/** 写した点を、時刻 timeUs に貼る入力（addKeyframe）。通り道は位置の点だけが持つ。 @param {string} clipId @param {{property: string, point: any}} copied @param {number} timeUs */
export function pasteInput(clipId, copied, timeUs) {
  const { timeUs: _t, ease, path, ...values } = copied.point;
  return { clipId, property: copied.property, timeUs, ...values, ease: ease ?? null, ...(copied.property === 'position' ? { path: path ?? null } : {}) };
}
