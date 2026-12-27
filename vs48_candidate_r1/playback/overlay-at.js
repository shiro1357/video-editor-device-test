// 重ねた写真（playlist.overlays。D-091）の、時刻ごとの選び方と、絵の大きさ・持つ期間。純粋な関数。再生（video-engine.js）と書き出し（app/export/run-export.js）が同じこれを使う。
// 出る時刻は、文字と同じく、編集のコマの始まりの時刻で決める（始まり ≤ 時刻 < 終わり）。
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';

/** @typedef {readonly import('./playlist.js').Overlay[]} Overlays */
/** @type {Overlays} */
export const NO_OVERLAYS = Object.freeze([]);

/** 時刻 tUs（編集のコマの始まり）に出ている写真（奥 → 手前）。 @param {Overlays|undefined} list @param {number} tUs @returns {Overlays} */
export const overlaysAtUs = (list, tUs) => (list && list.length ? list.filter(o => o.timelineStartUs <= tUs && tUs < o.timelineEndUs) : NO_OVERLAYS);

/** 時刻 tUs を含むコマに出ている写真。 @param {Overlays|undefined} list @param {number} tUs @param {{num: number, den: number}} frameRate */
export const overlaysAtTime = (list, tUs, frameRate) => (list && list.length ? overlaysAtUs(list, frameToUs(usToFrame(tUs, frameRate), frameRate)) : NO_OVERLAYS);

/**
 * 解読した絵を持っておく写真（sourceKey）。同じ写真の解読は 1 回にするため、最初に出る所（の leadUs 前）から、最後に消える所まで持つ。
 * @param {Overlays|undefined} list @param {number} tUs @param {number} leadUs @returns {Set<string>}
 */
export function neededOverlayKeys(list, tUs, leadUs) {
  /** @type {Map<string, {from: number, to: number}>} */ const spans = new Map();
  for (const o of list || []) {
    const s = spans.get(o.sourceKey);
    spans.set(o.sourceKey, { from: Math.min(s ? s.from : Infinity, o.timelineStartUs), to: Math.max(s ? s.to : 0, o.timelineEndUs) });
  }
  return new Set([...spans].filter(([, s]) => s.from - leadUs <= tUs && tUs < s.to).map(([k]) => k));
}

/**
 * 写真を解読するときの箱。写真の場面にも使う写真は、場面と同じ大きさ（解読を 1 回にする）。
 * 重ねるだけの写真は、いちばん大きく出す所が画面の半分に収まるなら、半分にする（メモリーを減らす）。
 * @param {import('./playlist.js').Playlist} playlist @param {string} sourceKey @param {{width: number, height: number}} full
 */
export function stillBox(playlist, sourceKey, full) {
  if (playlist.clips.some(c => c.image && c.sourceKey === sourceKey)) return full;
  const scales = (playlist.overlays || []).filter(o => o.sourceKey === sourceKey).map(o => Math.max(o.transform.scaleX, o.transform.scaleY));
  return scales.length && Math.max(...scales) <= 0.5 ? { width: Math.ceil(full.width / 2), height: Math.ceil(full.height / 2) } : full;
}
