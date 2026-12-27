// 重ねた写真の帯（BGM の帯の下の 1 段。VS-47）。操作は文字の帯の部品（text-strip.js）をそのまま使う: タップで選ぶ・端で長さ・真ん中で位置。
// 同じ時間に重なる写真は、後の方を少し下げる（同じ所をもう一度タップすると、次を選ぶ）。
import { createTextStrip } from './text-strip.js';
import { voiceLanes } from './voice-strip.js';

/**
 * @param {{root: HTMLElement, send: (type: any, p: any) => void, getView: () => {pos: number, pxPerFrame: number}, session: any,
 *   onSelect: (id: string|null) => void, onDragStart: () => boolean, onPreview: (plan: any|null) => void,
 *   onDrag: (t: {clipId: string, part: 'start'|'end'|'body', frames: number}) => void}} o
 */
export function createPhotoStrip(o) {
  const { session } = o;
  /** @type {any} */ let cache = null;
  const getModel = () => {
    if (!cache || cache.of !== session.photos || cache.selectedId !== session.selectedPhotoId) {
      const lanes = voiceLanes(session.photos);
      const texts = session.photos.map((/** @type {any} */ b, /** @type {number} */ i) => ({ id: b.id, zOrder: lanes[i], timelineStartUs: b.timelineStartUs, timelineEndUs: b.timelineEndUs, clip: b.clip }));
      cache = { of: session.photos, texts, frameRate: session.frameRate, selectedId: session.selectedPhotoId };
    }
    return cache;
  };
  return createTextStrip({
    root: o.root, send: o.send, getView: o.getView, getModel, plan: session.planPhoto,
    words: { name: '重ねた写真', css: 'photo', empty: '重ねた写真は、ありません' },
    labelOf: t => '写真 ' + (session.photos.findIndex((/** @type {any} */ b) => b.id === t.id) + 1),
    onSelect: o.onSelect, onDragStart: o.onDragStart, onPreview: o.onPreview, onDrag: o.onDrag
  });
}
