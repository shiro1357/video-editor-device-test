// テンプレートのカードの絵を、端末の中で描く。画像のファイルは 1 枚も持たない（受け取る量が増えない）。
// 効果と切り替えは、再生・書き出しと同じ GPU の部品（app/gpu）で描くので、絵は実際の見え方になる。
// 欄を開いてから、1 コマに 1 枚ずつ描く。描き終わったら GPU の部品は片付ける。WebGL2 が無ければ、何も描かない。
import { createRenderer, effectTime } from '../gpu/index.js';

const W = 240, H = 136;

/** 見本の絵（空・太陽・山・水・舟）。自作。 @param {number} kind 0 は昼の湖、1 は夕方の街（切り替えの「後ろの絵」） */
function sample(kind) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const fill = (/** @type {string} */ color, /** @type {number[]} */ points) => {
    g.fillStyle = color; g.beginPath(); g.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) g.lineTo(points[i], points[i + 1]);
    g.closePath(); g.fill();
  };
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, kind ? '#3b2a63' : '#5fb6ea'); sky.addColorStop(1, kind ? '#ff9a62' : '#d8f2ff');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  g.fillStyle = kind ? '#ffe39a' : '#fff6c2'; g.beginPath(); g.arc(kind ? 62 : 184, 34, 17, 0, Math.PI * 2); g.fill();
  if (kind) {
    for (const [x, y, w] of [[8, 66, 30], [44, 48, 26], [76, 76, 34], [118, 40, 24], [148, 62, 36], [190, 52, 28], [222, 72, 24]]) {
      fill('#241c3a', [x, H, x, y, x + w, y, x + w, H]);
      g.fillStyle = '#ffd76a';
      for (let j = y + 8; j < 120; j += 14) for (let i = x + 5; i < x + w - 6; i += 10) g.fillRect(i, j, 4, 6);
    }
  } else {
    fill('#6d8fb8', [0, 92, 42, 50, 74, 80, 118, 38, 168, 90, 196, 66, 240, 94, 240, 100, 0, 100]);
    fill('#2f7a53', [0, 96, 55, 76, 110, 94, 170, 80, 240, 96, 240, 102, 0, 102]);
    g.fillStyle = '#2f8fc4'; g.fillRect(0, 98, W, H - 98);
    fill('#d94b32', [88, 108, 152, 108, 142, 120, 98, 120]);
    fill('#ffffff', [120, 72, 120, 105, 146, 105]);
  }
  return c;
}

/**
 * @typedef {{canvas: HTMLCanvasElement} & ({look: any} | {transition: string})} Job
 */
/** @type {Job[]} */
const queue = [];
let running = false;
/** @type {any} */ let kit = null;
let broken = false;

function open() {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  return { canvas, renderer: createRenderer(canvas), pictures: [sample(0), sample(1)] };
}
function close() {
  if (!kit) return;
  kit.renderer.dispose();
  kit.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  kit = null;
}
/** 1 枚描く。 @param {Job} job */
function draw(job) {
  const frame = { width: 960, height: 544 };
  const layer = (/** @type {number} */ i, /** @type {any} */ look) => ({ source: kit.pictures[i], look, fit: /** @type {'cover'} */ ('cover'), effectTime: look ? effectTime(look, 250000) : null });
  if ('look' in job) kit.renderer.render({ ...frame, items: [layer(0, job.look)] });
  else {
    const type = job.transition, progress = type.startsWith('fade') ? 0.3 : 0.5;
    kit.renderer.render({ ...frame, items: [{ transition: { type, progress, from: [layer(0)], to: [layer(1)] } }] });
  }
  const g = job.canvas.getContext('2d');
  g?.clearRect(0, 0, job.canvas.width, job.canvas.height);
  g?.drawImage(kit.canvas, 0, 0, job.canvas.width, job.canvas.height);
  job.canvas.dataset.drawn = '1';
}
function step() {
  const job = queue.shift();
  if (job && !broken) {
    try { if (!kit) kit = open(); draw(job); } catch (_) { broken = true; close(); } // 描けなければ、絵は空のまま（名前は出ている）
  }
  if (queue.length && !broken) requestAnimationFrame(step);
  else { running = false; queue.length = 0; close(); }
}

/** カードの絵の場所を作る。 */
export function thumbCanvas() {
  const c = document.createElement('canvas');
  c.width = W; c.height = H; c.className = 'tpl-canvas';
  c.setAttribute('aria-hidden', 'true');
  return c;
}
/** 描く順番に並べる。 @param {Job[]} jobs */
export function drawThumbs(jobs) {
  queue.push(...jobs);
  if (!running && queue.length) { running = true; requestAnimationFrame(step); }
}
