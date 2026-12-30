// GIF の書き出しと、透明を残す画像（PNG）の作成。絵は、動画の書き出しと同じ道筋（app/export/run-export.js）で描く。
// 透明は、背景が「透明」の編集を、黒の背景と白の背景の 2 回描いて、差から作る（動画を描く部品は変えない）。
// 大きさ・コマの速さ・長さの上限は、実験的な初期値。
import { runExport } from '../export/run-export.js';
import { ExportError } from '../export/errors.js';
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';
import { createGifWriter, unmatte } from './gif-encode.js';
import { planExport } from './settings.js';

/** 解像度の欄の「長い辺」（画素）。 */
export const GIF_SIDES = Object.freeze({ small: 320, medium: 480, large: 640 });
export const GIF_RATES = Object.freeze([10, 15, 24]);
/** 作れる上限: コマの数と、全部のコマの画素の合計（メモリーの中で作るため）。 */
export const GIF_MAX_FRAMES = 450, GIF_MAX_PIXELS = 100_000_000;

/** GIF の大きさ（偶数）。編集の画面の形のまま、長い辺を side にする（編集より大きくはしない）。 @param {{width: number, height: number}} playlist @param {number} side */
export function gifSize(playlist, side) {
  const long = Math.max(playlist.width, playlist.height), k = Math.min(1, side / long);
  const even = (/** @type {number} */ v) => Math.max(64, 2 * Math.round(v * k / 2));
  return { width: even(playlist.width), height: even(playlist.height) };
}

/** 透明を残すか（背景が「透明」の編集だけ）。 @param {any} playlist */
export const keepsAlpha = playlist => playlist.background === 'transparent';

/**
 * 始める前の確かめ。コマの番号（書き出しの依頼のコマ）も返す。
 * @param {any} playlist @param {{side: number, fps: number, range?: {startFrame: number, endFrame: number}|null}} s
 * @returns {{ok: true, job: any, picks: number[], width: number, height: number, fps: number}|{ok: false, code: string}}
 */
export function planGif(playlist, s) {
  if (!GIF_RATES.includes(s.fps) || !Object.values(GIF_SIDES).includes(s.side)) return { ok: false, code: 'JOB_INVALID' };
  const size = gifSize(playlist, s.side);
  const planned = planExport(playlist, { size: 'custom', ...size, range: s.range });
  if (!planned.ok) return planned;
  const job = planned.job, rate = job.output.frameRate, us = job.playlist.durationUs;
  const start = job.range ? frameToUs(job.range.startFrame, job.playlist.frameRate) : 0;
  const end = job.range ? Math.min(us, frameToUs(job.range.endFrame, job.playlist.frameRate)) : us;
  const count = Math.max(1, Math.round((end - start) * s.fps / 1e6));
  if (count > GIF_MAX_FRAMES || count * size.width * size.height > GIF_MAX_PIXELS) return { ok: false, code: 'GIF_TOO_LONG' };
  const last = usToFrame(Math.max(0, end - start - 1), rate);
  const picks = Array.from({ length: count }, (_, i) => Math.min(last, usToFrame(Math.round(i * 1e6 / s.fps), rate)));
  return { ok: true, job, picks, ...size, fps: s.fps };
}

/** 依頼の背景だけを差し替える。 @param {any} job @param {string} color */
const matte = (job, color) => ({ ...job, playlist: { ...job.playlist, background: color } });

/**
 * 依頼の中の、決めたコマを順に描いて take に渡す。
 * @param {{job: any, picks: number[], openSource: any, canvas: any, texts?: any, signal?: AbortSignal, wasHidden?: () => boolean}} o
 * @param {(ctx: any, width: number, height: number, i: number) => void} take
 */
async function drawFrames(o, job, take) {
  const small = o.canvas.ownerDocument.createElement('canvas');
  let i = 0;
  try {
    const r = await runExport(/** @type {any} */ ({
      job, openSource: o.openSource, canvas: o.canvas, texts: o.texts, store: null,
      signal: o.signal || new AbortController().signal, wasHidden: o.wasHidden || (() => false),
      frames: o.picks,
      onPicture: (/** @type {any} */ shot) => {
        small.width = shot.width; small.height = shot.height;
        const g = small.getContext('2d', { willReadFrequently: true });
        g.drawImage(shot, 0, 0);
        take(g, small.width, small.height, i++);
      },
      picture: () => true
    }));
    if (!r.ok) throw new ExportError(r.code, r.cause || r.code);
  } finally { small.width = small.height = 1; }
}

/**
 * GIF を作る。
 * @param {{playlist: any, side: number, fps: number, range?: any, openSource: any, canvas: any, texts?: any, signal?: AbortSignal, wasHidden?: () => boolean, onProgress?: (done: number, total: number) => void}} o
 * @returns {Promise<{ok: true, blob: Blob, width: number, height: number, frames: number, alpha: boolean}|{ok: false, code: string}>}
 */
export async function runGifExport(o) {
  const plan = planGif(o.playlist, o);
  if (!plan.ok) return plan;
  const { job, picks, width, height, fps } = plan, alpha = keepsAlpha(job.playlist);
  const writer = createGifWriter({ width, height, fps });
  const total = picks.length * (alpha ? 2 : 1);
  let done = 0;
  const step = () => o.onProgress?.(++done, total);
  try {
    /** 透明を作るときの、白の背景で描いた絵の緑 @type {Uint8Array[]} */
    const white = [];
    const base = { ...o, picks };
    if (alpha) await drawFrames(base, matte(job, '#ffffff'), (g, w, h) => {
      const d = g.getImageData(0, 0, w, h).data, green = new Uint8Array(w * h);
      for (let k = 0; k < green.length; k++) green[k] = d[k * 4 + 1];
      white.push(green); step();
    });
    await drawFrames(base, alpha ? matte(job, '#000000') : job, (g, w, h, i) => {
      const d = g.getImageData(0, 0, w, h).data;
      writer.add(alpha ? unmatte(d, white[i]) : d);
      step();
    });
  } catch (e) { return { ok: false, code: e instanceof ExportError ? e.code : 'FAILED' }; }
  return { ok: true, blob: writer.finish(), width, height, frames: writer.frames, alpha };
}

/**
 * 今のコマを、透明を残した PNG にする（背景が「透明」の編集で使う）。
 * @param {{job: any, openSource: any, canvas: any, texts?: any, signal?: AbortSignal, wasHidden?: () => boolean}} o job は 1 コマ分の依頼
 * @returns {Promise<Blob>}
 */
export async function alphaPicture(o) {
  const base = { ...o, picks: [0] };
  /** @type {Uint8Array|null} */ let green = null;
  /** @type {any} */ let out = null;
  await drawFrames(base, matte(o.job, '#ffffff'), (g, w, h) => {
    const d = g.getImageData(0, 0, w, h).data;
    green = new Uint8Array(w * h);
    for (let k = 0; k < green.length; k++) green[k] = d[k * 4 + 1];
  });
  await drawFrames(base, matte(o.job, '#000000'), (g, w, h) => {
    const image = g.getImageData(0, 0, w, h);
    unmatte(image.data, /** @type {Uint8Array} */ (green));
    out = g.canvas.ownerDocument.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').putImageData(image, 0, 0);
  });
  const blob = await new Promise(r => out.toBlob(r, 'image/png'));
  if (!blob) throw new ExportError('IMAGE_FAILED', '画像を作れない');
  return /** @type {Blob} */ (blob);
}
