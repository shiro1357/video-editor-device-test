// ある時刻に出ている文字を選ぶ。純粋な関数。
import { OverlayError } from './errors.js';

/**
 * コマの始まりの時刻に出ている文字を、奥から手前の順に返す（始まり ≤ 時刻 < 終わり）。
 * 並びは、トラックの zOrder → 始まりの時刻 → 編集データの並び。無効（enabled: false）のトラックは出さない。
 * @param {readonly {zOrder: number, enabled: boolean, clips: readonly import('./validate-text.js').TextClip[]}[]} textTracks
 * @param {number} timeUs コマの始まりの時刻（整数マイクロ秒）
 * @returns {import('./validate-text.js').TextClip[]}
 */
export function visibleTexts(textTracks, timeUs) {
  if (!Number.isSafeInteger(timeUs) || timeUs < 0) throw new OverlayError('INPUT_INVALID', '時刻は 0 以上の整数マイクロ秒');
  if (!Array.isArray(textTracks)) throw new OverlayError('INPUT_INVALID', '文字のトラックの並びがない');
  for (const t of textTracks) {
    if (!t || !Number.isSafeInteger(t.zOrder) || typeof t.enabled !== 'boolean' || !Array.isArray(t.clips)) throw new OverlayError('INPUT_INVALID', '文字のトラックの形が違う');
    for (const c of t.clips) {
      if (!c || !Number.isSafeInteger(c.timelineStartUs) || !Number.isSafeInteger(c.timelineEndUs) || c.timelineEndUs <= c.timelineStartUs) throw new OverlayError('INPUT_INVALID', '文字の時刻が整数マイクロ秒の区間でない');
    }
  }
  return textTracks.filter(t => t.enabled).sort((a, b) => a.zOrder - b.zOrder).flatMap(t => t.clips
    .filter((/** @type {any} */ c) => c.timelineStartUs <= timeUs && timeUs < c.timelineEndUs)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs));
}
