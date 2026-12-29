// 追いかけ（VS-83）の実行: 動画からコマを読み（明るさだけの小さな絵）、追いかけは Worker で動かす。
// VideoSample は変換したらすぐ閉じる。終わったら（失敗・中止でも）解読の入口と Worker を閉じる。自動でやり直さない。数値は実験的な初期値。
import { loadMediabunny, openSource } from '../playback/index.js';
import { TrackerError } from '../tracker/errors.js';

/** 追いかける絵の長い辺の上限（画素）。 */
export const TRACK_SIDE = 640;
/** 1 回にまとめて読むコマの数と、手元に持つ数。 */
const CHUNK = 32, KEEP = 96;

/** @param {Blob} file 元の動画 @param {number[]} sourceUs コマ番号 → 元の動画の中の時刻 @param {{width: number, height: number}} picture */
export async function openFrames(file, sourceUs, picture) {
  const k = Math.min(1, TRACK_SIDE / Math.max(picture.width, picture.height));
  const width = Math.max(16, Math.round(picture.width * k)), height = Math.max(16, Math.round(picture.height * k));
  const { input, video } = await openSource(await loadMediabunny(), file, { needSinks: true });
  const source = /** @type {any} */ (video), canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false, willReadFrequently: true }));
  /** @type {Map<number, any>} */ const cache = new Map();
  let previous = -1;
  async function load(/** @type {number} */ first, /** @type {number} */ last) {
    const times = [];
    for (let i = first; i <= last; i++) times.push((source.originUs + sourceUs[i]) / 1e6);
    let i = first;
    for await (const sample of source.sink.samplesAtTimestamps(times)) {
      if (!sample) throw new TrackerError('FRAME_FAILED', 'コマが読めない');
      try { sample.draw(g, 0, 0, width, height); } finally { sample.close(); }
      const rgba = g.getImageData(0, 0, width, height).data, data = new Uint8Array(width * height);
      for (let p = 0; p < data.length; p++) data[p] = (rgba[4 * p] * 77 + rgba[4 * p + 1] * 150 + rgba[4 * p + 2] * 29) >> 8;
      cache.delete(i);
      cache.set(i++, { data, width, height });
    }
    if (i !== last + 1) throw new TrackerError('FRAME_FAILED', 'コマが足りない');
    for (const key of cache.keys()) { if (cache.size <= KEEP) break; cache.delete(key); }
  }
  return {
    width, height,
    async get(/** @type {number} */ index) {
      if (!cache.has(index)) {
        const back = index < previous;
        await load(back ? Math.max(0, index - CHUNK + 1) : index, back ? index : Math.min(sourceUs.length - 1, index + CHUNK - 1));
      }
      previous = index;
      return cache.get(index);
    },
    dispose() { cache.clear(); canvas.width = canvas.height = 1; input.dispose(); }
  };
}

/**
 * Worker で追いかける。
 * @param {{frames: {get: (i: number) => Promise<any>}, frameCount: number, anchors: any[], signal: AbortSignal, onProgress: (done: number, total: number) => void}} o
 * @returns {Promise<any[]>}
 */
export function runTracker(o) {
  return new Promise((resolve, reject) => {
    if (o.signal.aborted) { reject(new TrackerError('ABORTED')); return; }
    const worker = new Worker(new URL('../tracker/worker.js', import.meta.url), { type: 'module' });
    let over = false;
    const end = (/** @type {() => void} */ settle) => { if (over) return; over = true; o.signal.removeEventListener('abort', abort); worker.terminate(); settle(); };
    const abort = () => end(() => reject(new TrackerError('ABORTED')));
    o.signal.addEventListener('abort', abort);
    worker.onerror = () => end(() => reject(new TrackerError('WORKER_FAILED', '追いかけの処理を始められない')));
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'need-frame') {
        o.frames.get(m.index).then(frame => { if (!over) worker.postMessage({ type: 'frame', index: m.index, frame }); },
          e => end(() => reject(new TrackerError('FRAME_FAILED', String(e && e.message)))));
      } else if (m.type === 'progress') o.onProgress(m.done, m.total);
      else if (m.type === 'done') end(() => resolve(m.results));
      else if (m.type === 'error') end(() => reject(new TrackerError(m.code, m.message)));
    };
    worker.postMessage({ type: 'start', frameCount: o.frameCount, anchors: o.anchors });
  });
}
