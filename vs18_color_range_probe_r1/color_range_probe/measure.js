// 出来た動画を自分で解読して読む: 色の差、解読した中の値（明るさ）が限定かフルか。
import { FPS, FRAMES, HEIGHT, WIDTH } from './core.js';
import { colorInfo } from './make.js';
import { POINT_SIZE, POINTS } from './picture.js';

const r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;
/** 黒と白の明るさの値から、限定（16〜235）かフル（0〜255）か。どちらとも言えなければ unknown。 @param {number} black @param {number} white */
export function valueRange(black, white) {
  const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= 3;
  return near(black, 16) && near(white, 235) ? 'limited' : near(black, 0) && near(white, 255) ? 'full' : 'unknown';
}
/**
 * 印（colr と SPS）の範囲と、解読した中の値の突き合わせ。
 * match: 合っている / mismatch: 合っていない / marks-differ: 2 つの印が食い違う / decoder-converted: 解読器が範囲を変えて返したので、ファイルの中身は分からない / unknown
 * @param {any} marks @param {string} range @param {boolean|null} [decodedFullRange] 解読器が返したコマの範囲
 */
export function marksVsValues(marks, range, decodedFullRange = null) {
  const said = [marks.colr, marks.sps].filter(m => m && typeof m.fullRange === 'boolean').map(m => m.fullRange);
  if (new Set(said).size > 1) return 'marks-differ';
  if (!said.length || range === 'unknown') return 'unknown';
  if (typeof decodedFullRange === 'boolean' && decodedFullRange !== said[0]) return 'decoder-converted';
  return said[0] === (range === 'full') ? 'match' : 'mismatch';
}
/** 場所ごとの差。 @param {number[][][]} frames コマごとの、POINTS の順の [R,G,B] */
export function colorResult(frames) {
  let max = 0, sum = 0, n = 0;
  const points = POINTS.map((p, i) => {
    let worst = 0;
    for (const f of frames) for (let c = 0; c < 3; c++) { const d = Math.abs(f[i][c] - p.rgb[c]); worst = Math.max(worst, d); sum += d; n++; }
    max = Math.max(max, worst);
    return { at: p.name, made: [...p.rgb], read: [0, 1, 2].map(c => r1(frames.reduce((s, f) => s + f[i][c], 0) / frames.length)), maxDiff: r1(worst) };
  });
  return { maxDiff: r1(max), meanDiff: Math.round(sum / n * 100) / 100, points };
}
/** 明るさの面の、場所ごとの平均。 @param {Uint8Array} y @param {number} stride */
export const readLuma = (y, stride) => POINTS.map(p => {
  let s = 0; const h = POINT_SIZE / 2;
  for (let j = -h; j < h; j++) for (let i = -h; i < h; i++) s += y[(p.y + j) * stride + p.x + i];
  return s / (POINT_SIZE * POINT_SIZE);
});

/** @param {{mb: any, blob: Blob, canvas: any, waiter: any}} o */
export async function measureVideo(o) {
  const input = new o.mb.Input({ source: new o.mb.BlobSource(o.blob), formats: o.mb.ALL_FORMATS });
  /** @type {any} */ let samples = null;
  try {
    const track = await o.waiter.within(input.getPrimaryVideoTrack());
    const g = o.canvas.getContext('2d', { alpha: false }), half = POINT_SIZE / 2, rgb = [];
    /** @type {number[]|null} */ let luma = null;
    let color = null, format = null, lumaError = null;
    samples = new o.mb.VideoSampleSink(track).samplesAtTimestamps([0, FRAMES / 2, FRAMES - 1].map(k => (k + 0.25) / FPS));
    for (;;) {
      const next = samples.next();
      /** @type {any} */ let step;
      try { step = await o.waiter.within(next); } catch (e) { next.then((/** @type {any} */ r) => { if (r.value) r.value.close(); }, () => {}); throw e; } // あとから来たコマも閉じる
      if (step.done) break;
      const s = step.value;
      if (!s) throw Object.assign(new Error('解読したコマが無い'), { code: 'NO_FRAME' });
      try {
        s.draw(g, 0, 0, WIDTH, HEIGHT);
        rgb.push(POINTS.map(p => { const d = g.getImageData(p.x - half, p.y - half, POINT_SIZE, POINT_SIZE).data, t = [0, 0, 0]; for (let k = 0; k < d.length; k += 4) for (let c = 0; c < 3; c++) t[c] += d[k + c]; return t.map(v => v / (d.length / 4)); }));
        if (rgb.length === 1) {
          const f = s.toVideoFrame();
          try {
            color = colorInfo(f.colorSpace); format = f.format ?? null;
            if (format === 'NV12' || format === 'I420') {
              const rect = { x: f.visibleRect.x, y: f.visibleRect.y, width: WIDTH, height: HEIGHT }, bytes = new Uint8Array(f.allocationSize({ rect }));
              const [plane] = await o.waiter.within(f.copyTo(bytes, { rect }));
              luma = readLuma(bytes.subarray(plane.offset), plane.stride);
            }
          } catch (e) { if (['CANCELLED', 'TIMEOUT'].includes(/** @type {any} */ (e).code)) throw e; lumaError = String(/** @type {any} */ (e).message).slice(0, 200); } finally { f.close(); }
        }
      } finally { s.close(); }
    }
    if (rgb.length !== 3) throw Object.assign(new Error('解読したコマが足りない'), { code: 'NO_FRAME' });
    const range = luma ? valueRange(luma[0], luma[1]) : 'unknown';
    return { ...colorResult(rgb), color, format, range, luma: luma && Object.fromEntries(POINTS.map((p, i) => [p.name, r1(/** @type {number[]} */ (luma)[i])])), lumaError };
  } finally {
    if (samples) Promise.resolve(samples.return()).catch(() => {});
    input.dispose();
  }
}
