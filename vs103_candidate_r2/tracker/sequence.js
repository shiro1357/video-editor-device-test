// コマの列を通して追う。指定し直し（anchors）・前後の両向き・中止に対応する。
// コマは getFrame(index) で 1 枚ずつもらうので、全部を一度に持たなくてよい。少し進むたびに手を止めるので、画面も止まらない。
import { TrackerError } from './errors.js';
import { createTracker } from './tracker.js';

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

const overlap = (a, b) => {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return w * h / (a.width * a.height + b.width * b.height - w * h);
};

/** 両側から追った結果を 1 つにする。weight は後ろ向きの重み（0〜1）。 */
function merge(forward, backward, weight) {
  if (!forward?.found) return backward?.found ? backward : forward ?? backward;
  if (!backward?.found) return forward;
  if (overlap(forward.box, backward.box) < 0.5) return weight > 0.5 ? backward : forward; // 食い違ったら、指定したコマに近い方
  const mix = (a, b) => a + (b - a) * weight;
  return {
    ...forward,
    box: { x: mix(forward.box.x, backward.box.x), y: mix(forward.box.y, backward.box.y), width: mix(forward.box.width, backward.box.width), height: mix(forward.box.height, backward.box.height) },
    angle: mix(forward.angle, backward.angle),
    scale: mix(forward.scale, backward.scale),
    confidence: mix(forward.confidence, backward.confidence),
  };
}

/**
 * @param {{
 *   frameCount: number,
 *   getFrame: (index: number) => import('./image.js').Frame | Promise<import('./image.js').Frame>,
 *   anchors: {index: number, box: {x: number, y: number, width: number, height: number}}[],
 *   from?: number, to?: number,
 *   options?: object, signal?: AbortSignal, sliceMs?: number,
 *   onProgress?: (done: number, total: number) => void,
 * }} job
 * from〜to（両端を含む。省略は全部）の結果を、コマの順の配列で返す。scale は、最初の anchor の四角に対する倍率。
 */
export async function trackSequence({ frameCount, getFrame, anchors, from = 0, to = frameCount - 1, options, signal, sliceMs = 30, onProgress }) {
  const inRange = (i) => Number.isInteger(i) && i >= 0 && i < frameCount;
  if (!Number.isInteger(frameCount) || frameCount < 1 || !inRange(from) || !inRange(to) || from > to) throw new TrackerError('RANGE_INVALID');
  const marks = [...(anchors ?? [])].sort((a, b) => a.index - b.index);
  if (!marks.length || marks.some((m, i) => !inRange(m.index) || m.index < from || m.index > to || m.index === marks[i - 1]?.index)) {
    throw new TrackerError('ANCHOR_INVALID');
  }
  const checkAbort = () => { if (signal?.aborted) throw new TrackerError('ABORTED'); };

  // 走る道のりを先に並べる（進み具合を出すため）。
  const runs = [];
  if (marks[0].index > from) runs.push({ mark: 0, end: from });
  marks.forEach((m, i) => {
    const next = marks[i + 1];
    runs.push({ mark: i, end: next ? next.index - 1 : to, forward: true });
    if (next && next.index - m.index > 1) runs.push({ mark: i + 1, end: m.index + 1 });
  });
  const total = runs.reduce((n, r) => n + Math.abs(r.end - marks[r.mark].index), 0);

  const results = new Array(to - from + 1);
  let done = 0, last = Date.now();
  for (const run of runs) {
    checkAbort();
    const { index, box } = marks[run.mark];
    const tracker = createTracker(await getFrame(index), box, options);
    const base = Math.sqrt(box.width * box.height / (marks[0].box.width * marks[0].box.height));
    const scaled = (r, i) => ({ ...r, index: i, scale: r.found ? r.scale * base : null });
    results[index - from] = scaled(tracker.initial(), index);
    const direction = run.end >= index ? 1 : -1;
    for (let i = index + direction; (run.end - i) * direction >= 0; i += direction) {
      const frame = await getFrame(i);
      checkAbort();
      let r = scaled(tracker.step(frame), i);
      const previous = results[i - from];
      if (previous) r = merge(previous, r, (i - marks[run.mark - 1].index) / (index - marks[run.mark - 1].index));
      results[i - from] = r;
      onProgress?.(++done, total);
      if (Date.now() - last >= sliceMs) {
        await pause();
        checkAbort();
        last = Date.now();
      }
    }
  }
  return results;
}
