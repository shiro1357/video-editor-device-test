// 声・効果音の帯（BGM の帯の下の 1 段。VS-37）。操作は文字の帯の部品（text-strip.js）をそのまま使う: タップで選ぶ・端で長さ・真ん中で位置。
// 2 つが同じ時間に重なるときは、後の方を少し下げる（同じ所をもう一度タップすると、次を選ぶ）。
import { createTextStrip } from './text-strip.js';

/**
 * 重なりの段（0 か、前のものと重なる分だけ下）。 @param {readonly {timelineStartUs: number, timelineEndUs: number}[]} items 始まりの順 @returns {number[]}
 */
export function voiceLanes(items) {
  /** @type {number[]} */ const ends = [];
  return items.map(c => {
    let lane = ends.findIndex(e => e <= c.timelineStartUs);
    if (lane < 0) lane = ends.length;
    ends[lane] = c.timelineEndUs;
    return lane;
  });
}

/**
 * @param {{root: HTMLElement, send: (type: any, p: any) => void, getView: () => {pos: number, pxPerFrame: number}, session: any,
 *   onSelect: (id: string|null) => void, onDragStart: () => boolean, onPreview: (plan: any|null) => void,
 *   onDrag: (t: {clipId: string, part: 'start'|'end'|'body', frames: number}) => void}} o
 */
export function createVoiceStrip(o) {
  const { session } = o;
  /** @type {any} */ let cache = null;
  /** 帯に渡す値。見せるのは動画の終わりまで。変わらない間は同じ入れ物を返す */
  const getModel = () => {
    if (!cache || cache.of !== session.voices || cache.selectedId !== session.selectedVoiceId) {
      const shown = session.voices.filter((/** @type {any} */ b) => b.silent !== 'all'), lanes = voiceLanes(shown);
      const texts = shown.map((/** @type {any} */ b, /** @type {number} */ i) => ({ id: b.id, zOrder: lanes[i], timelineStartUs: b.timelineStartUs, timelineEndUs: Math.min(b.timelineEndUs, session.durationUs), clip: b.clip }));
      cache = { of: session.voices, texts, frameRate: session.frameRate, selectedId: session.selectedVoiceId };
    }
    return cache;
  };
  return createTextStrip({
    root: o.root, send: o.send, getView: o.getView, getModel, plan: session.planVoice,
    words: { name: '声・効果音', css: 'voice', empty: '声・効果音は、ありません' },
    labelOf: t => '声 ' + (session.voices.findIndex((/** @type {any} */ b) => b.id === t.id) + 1) + '・' + Math.round(t.clip.gain * 100) + ' %',
    onSelect: o.onSelect, onDragStart: o.onDragStart, onPreview: o.onPreview, onDrag: o.onDrag
  });
}
