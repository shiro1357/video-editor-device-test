// 書き出した動画を解読して測る。合否は決めない（数字だけ）。計算の部分は純粋な関数、読む部分は Mediabunny を外から渡す。
import { FLASH_AT, PATCHES, patchBox } from './materials.js';

/** 板ごとの差（読めた値 − 作った値）。 @param {{frame: number, rgb: number[][]}[]} frames コマごとの、板の順の平均値 */
export function colorResult(frames) {
  let max = 0, sum = 0, count = 0;
  const patches = PATCHES.map((p, i) => {
    const got = p.rgb.map((_, c) => frames.reduce((s, f) => s + f.rgb[i][c], 0) / frames.length);
    let worst = 0;
    for (const f of frames) for (let c = 0; c < 3; c++) { const d = Math.abs(f.rgb[i][c] - p.rgb[c]); worst = Math.max(worst, d); sum += d; count++; }
    max = Math.max(max, worst);
    return { name: p.name, made: [...p.rgb], read: got.map(v => Math.round(v * 10) / 10), maxDiff: Math.round(worst * 10) / 10 };
  });
  return { patches, maxDiff: Math.round(max * 10) / 10, meanDiff: Math.round(sum / count * 100) / 100, frames: frames.map(f => f.frame) };
}

/** 光の立ち上がり: 暗い → 明るいに変わったコマの時刻（秒）。 @param {readonly {t: number, y: number}[]} frames 明るさ 0〜255 */
export const flashTimes = frames => frames.filter((f, i) => f.y > 128 && i > 0 && frames[i - 1].y <= 128).map(f => f.t);

/** 音の立ち上がりを、来た順に探す。0.3 秒より長く静かだったあとの、最初の大きい値の時刻（秒）。 */
export function createBeepFinder(level = 0.35, quietSec = 0.3) {
  let last = -Infinity;
  /** @type {number[]} */ const found = [];
  return {
    /** @param {Float32Array} data @param {number} t 先頭の時刻（秒） @param {number} rate */
    push(data, t, rate) { for (let i = 0; i < data.length; i++) if (Math.abs(data[i]) >= level) { const at = t + i / rate; if (at - last > quietSec) found.push(at); last = at; } },
    found
  };
}
/** 作った時刻ごとに、いちばん近い光・音を組にする。差 = 音 − 光（正なら音が遅い）。 @param {number[]} flashes @param {number[]} beeps */
export function syncResult(flashes, beeps) {
  const near = (/** @type {number[]} */ a, /** @type {number} */ t) => { const v = a.filter(x => Math.abs(x - t) < 0.4).sort((x, y) => Math.abs(x - t) - Math.abs(y - t))[0]; return v === undefined ? null : v; };
  const ms = (/** @type {number|null} */ v) => (v === null ? null : Math.round(v * 100000) / 100);
  const pairs = FLASH_AT.map(t => { const f = near(flashes, t), b = near(beeps, t); return { madeMs: t * 1000, flashMs: ms(f), beepMs: ms(b), diffMs: f === null || b === null ? null : ms(b - f) }; });
  const d = /** @type {number[]} */ (pairs.map(p => p.diffMs).filter(v => v !== null)), r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
  return { flashes: flashes.length, beeps: beeps.length, pairs, minDiffMs: d.length ? Math.min(...d) : null, maxDiffMs: d.length ? Math.max(...d) : null, meanDiffMs: d.length ? r2(d.reduce((a, b) => a + b, 0) / d.length) : null };
}

/** 色の情報から、決めた項目だけ。 @param {any} c */
const colorInfo = c => (c ? { primaries: c.primaries ?? null, transfer: c.transfer ?? null, matrix: c.matrix ?? null, fullRange: c.fullRange ?? null } : null);

/** 動画を開いて使い、必ず閉じる。 @template T @param {any} mb @param {Blob} blob @param {(input: any) => Promise<T>} fn */
async function withInput(mb, blob, fn) {
  const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  try { return await fn(input); } finally { input.dispose(); }
}

/** A: 最初・真ん中・最後のコマの、板の真ん中（40×40 画素の平均）を読む。 @param {any} mb @param {Blob} blob */
export const measureColor = (mb, blob) => withInput(mb, blob, async input => {
  const track = await input.getPrimaryVideoTrack(), sink = new mb.VideoSampleSink(track), canvas = document.createElement('canvas');
  canvas.width = await track.getDisplayWidth(); canvas.height = await track.getDisplayHeight();
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true })), frames = [];
  let decoded = null, pixelFormat = null;
  for (const frame of [0, 45, 89]) {
    const s = await sink.getSample(frame / 30 + 0.005);
    if (!s) throw new Error('コマが無い');
    try { decoded = colorInfo(s.colorSpace); pixelFormat = s.format ?? null; s.draw(g, 0, 0, canvas.width, canvas.height); } finally { s.close(); }
    frames.push({
      frame, rgb: PATCHES.map((_, i) => {
        const b = patchBox(i), d = g.getImageData(Math.round(b.x + b.w / 2) - 20, Math.round(b.y + b.h / 2) - 20, 40, 40).data, sum = [0, 0, 0];
        for (let k = 0; k < d.length; k += 4) for (let c = 0; c < 3; c++) sum[c] += d[k + c];
        return sum.map(v => v / 1600);
      })
    });
  }
  return { ...colorResult(frames), colorInFile: colorInfo(await track.getColorSpace()), colorDecoded: decoded, pixelFormat };
});

/** B: 全部のコマの明るさと、全部の音を読んで、光と音の立ち上がりを比べる。 @param {any} mb @param {Blob} blob */
export const measureSync = (mb, blob) => withInput(mb, blob, async input => {
  const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack(), canvas = document.createElement('canvas');
  canvas.width = 16; canvas.height = 9;
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true })), frames = [];
  for await (const s of new mb.VideoSampleSink(vt).samples()) { try { s.draw(g, 0, 0, 16, 9); frames.push({ t: s.timestamp, y: g.getImageData(8, 3, 1, 1).data[1] }); } finally { s.close(); } }
  const finder = createBeepFinder();
  let first = null;
  for await (const { buffer, timestamp } of new mb.AudioBufferSink(at).buffers()) { if (first === null) first = timestamp; finder.push(buffer.getChannelData(0), timestamp, buffer.sampleRate); }
  return { ...syncResult(flashTimes(frames), finder.found), firstAudioMs: first === null ? null : Math.round(first * 100000) / 100 };
});
