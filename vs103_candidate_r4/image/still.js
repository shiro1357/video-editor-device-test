// 写真を、画面の大きさまで縮めた 1 枚の絵にする・描く・持つ。再生と書き出しが、同じ関数で描く。
// - 解読は createImageBitmap（画面の外へは何も送らない）。向きは、印を消した写しを解読してから、ここで 1 回だけ当てる。
// - 透ける PNG は透けたまま持つ（VS-94）。場面として描くときは drawStill が黒の上に、重ねるときは下の絵の上に描く。元の大きさのままの絵は、作り終えたら閉じる。
// - 同時に持つ枚数に上限がある（createStillCache）。
import { ImageError, MAX_IMAGE_BYTES, readImageHeader, withoutOrientation } from './header.js';

/** 同時に持つ絵の枚数の上限（混ざる時間の前の場面と、今の場面と、次の 2 枚。3 枚だと、短い写真を混ぜると読み直しをくり返して絵が止まる）。実験的な初期値。 */
export const MAX_STILLS = 4;
/** 同時に解読する写真の上限（解読は 1 枚につきファイル全体を読むので、重ねるとメモリーが足りなくなりうる。超える分は順番を待つ）。実験的な初期値。 */
export const MAX_STILL_DECODES = 2;

/** @typedef {{canvas: any, width: number, height: number, close: () => void}} Still */

let open = 0;
/** 今、開いたままの絵の数（試験で、残っていないことを確かめる）。 */
export const openStills = () => open;

/** ファイルの先頭を読んで、使えるかを確かめる。 @param {Blob} file */
export async function inspectImage(file) {
  if (file.size > MAX_IMAGE_BYTES) throw new ImageError('IMAGE_TOO_LARGE', 'ファイルが大きすぎる');
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { header: readImageHeader(bytes), bytes };
}

/** 向き（1〜8）を当てる行列。w・h は、回す前の描く大きさ。 @param {number} o @param {number} w @param {number} h @returns {[number, number, number, number, number, number]} */
export function orientationMatrix(o, w, h) {
  return [[1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h],
    [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w]].map(m => /** @type {[number, number, number, number, number, number]} */ (m))[o - 1];
}

/** 向きを当てたあとの大きさを、box に収まるまで縮める（拡大しない）。 @param {{width: number, height: number, orientation: number}} h @param {{width: number, height: number}} box */
export function stillSize(h, box) {
  const turned = h.orientation >= 5, w = turned ? h.height : h.width, t = turned ? h.width : h.height;
  const k = Math.min(1, box.width / w, box.height / t);
  const width = Math.max(1, Math.round(w * k)), height = Math.max(1, Math.round(t * k));
  return { width, height, drawWidth: turned ? height : width, drawHeight: turned ? width : height, shrunk: k < 1 };
}

/**
 * 写真を解読して、box（画面の大きさ）に収まる絵にする。
 * @param {Blob} file @param {{width: number, height: number}} box
 * @param {{createImageBitmap?: (b: Blob, o?: any) => Promise<any>, createCanvas?: () => any}} [env] 試験で差し替える
 * @returns {Promise<Still>}
 */
export async function decodeStill(file, box, env = {}) {
  const decode = env.createImageBitmap || ((/** @type {Blob} */ b, /** @type {any} */ o) => createImageBitmap(b, o));
  const createCanvas = env.createCanvas || (() => document.createElement('canvas'));
  const { header, bytes } = await inspectImage(file);
  const size = stillSize(header, box);
  const source = new Blob([/** @type {any} */ (withoutOrientation(bytes, header))], { type: header.type === 'png' ? 'image/png' : 'image/jpeg' });
  /** @type {any} */ let bitmap;
  try { bitmap = await decode(source, size.shrunk ? { resizeWidth: size.drawWidth, resizeHeight: size.drawHeight, resizeQuality: 'high' } : undefined); } catch (_) { throw new ImageError('IMAGE_BROKEN', '写真を解読できない'); }
  try {
    const canvas = createCanvas();
    canvas.width = size.width; canvas.height = size.height;
    const g = canvas.getContext('2d', { alpha: header.hasAlpha });
    if (!g) throw new ImageError('IMAGE_DECODE_FAILED', '絵を作れない');
    if (!header.hasAlpha) { g.fillStyle = '#000'; g.fillRect(0, 0, size.width, size.height); }
    g.imageSmoothingQuality = 'high';
    g.setTransform(...orientationMatrix(header.orientation, size.drawWidth, size.drawHeight));
    g.drawImage(bitmap, 0, 0, size.drawWidth, size.drawHeight);
    g.setTransform(1, 0, 0, 1, 0, 0);
    open++;
    let closed = false;
    return { canvas, width: size.width, height: size.height, close() { if (closed) return; closed = true; open--; canvas.width = 1; canvas.height = 1; } };
  } finally { if (bitmap.close) bitmap.close(); }
}

/**
 * 画面に描く: 背景の色（既定は黒）で塗る → 比率を保って中央に収める。再生と書き出しが、この関数で描く。
 * @param {any} g 2D の描画先 @param {{width: number, height: number}} canvas @param {Still} still @param {string} [background]
 */
export function drawStill(g, canvas, still, background = '#000') {
  g.fillStyle = background; g.fillRect(0, 0, canvas.width, canvas.height);
  const k = Math.min(canvas.width / still.width, canvas.height / still.height), w = still.width * k, h = still.height * k;
  g.drawImage(still.canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
}

/**
 * 絵の置き場。max 枚を超えたら、使われていないものから閉じる。解読は、同時に decodes 個まで（あとは頼んだ順に待つ）。
 * @param {{max?: number, decodes?: number, onDecoded?: (ms: number) => void, now?: () => number}} [o]
 */
export function createStillCache(o = {}) {
  const max = o.max || MAX_STILLS, limit = o.decodes || MAX_STILL_DECODES, now = o.now || (() => performance.now());
  let decoding = 0;
  /** 順番を待っている解読 @type {(() => void)[]} */
  const waiting = [];
  /** 解読を始める（空きがある時に呼ぶ）。 @param {() => Promise<Still>} load @returns {Promise<Still>} */
  function begin(load) {
    decoding++;
    /** @type {Promise<Still>} */ let p;
    try { p = load(); } catch (e) { p = Promise.reject(e); }
    return p.finally(() => { decoding--; while (decoding < limit && waiting.length) /** @type {() => void} */ (waiting.shift())(); });
  }
  /** 使った順（後ろが新しい） @type {Map<string, {still: Still|null, promise: Promise<Still>}>} */
  const items = new Map();
  /** 上限で閉じないもの（今、重ねて使っている写真） @type {Set<string>} */
  let held = new Set();
  /** @param {string} key @param {any} item */
  const touch = (key, item) => { items.delete(key); items.set(key, item); };
  /** @param {string} key */
  function drop(key) { const item = items.get(key); if (!item) return; items.delete(key); if (item.still) item.still.close(); }
  function trim() {
    const loose = [...items.keys()].filter(k => !held.has(k));
    for (let i = 0; i < loose.length - max; i++) drop(loose[i]);
  }
  return {
    /**
     * これらは、上限で閉じない（同じ写真の解読を 1 回にするため。D-091）。前に持っていて今は要らないものは、keep が false なら閉じる。
     * @param {Set<string>} keys @param {(key: string) => boolean} [keep]
     */
    hold(keys, keep = () => false) {
      const before = held;
      held = keys;
      for (const k of before) if (!keys.has(k) && !keep(k)) drop(k);
      trim();
    },
    /** 出来ている絵。無ければ null（待たない）。 @param {string} key */
    peek(key) { const item = items.get(key); if (!item || !item.still) return null; touch(key, item); return item.still; },
    /**
     * 絵を用意する。作っている途中で閉じられた（drop・上限）ものは、できしだい閉じて、もう一度作り直さない（呼ぶ側には、閉じた絵を渡さず失敗にする）。
     * @param {string} key @param {() => Promise<Still>} load @returns {Promise<Still>}
     */
    ensure(key, load) {
      const had = items.get(key);
      if (had) { touch(key, had); return had.promise; }
      let t0 = now();
      const item = /** @type {{still: Still|null, promise: Promise<Still>}} */ ({ still: null, promise: /** @type {any} */ (null) });
      items.set(key, item);
      trim();
      // 順番を待つ間に要らなくなった写真は、解読しない
      const decoded = decoding < limit ? begin(load) : new Promise((resolve, reject) => {
        waiting.push(() => {
          if (items.get(key) !== item) { reject(new ImageError('IMAGE_DROPPED', '使わなくなった絵')); return; }
          t0 = now();
          begin(load).then(resolve, reject);
        });
      });
      item.promise = /** @type {Promise<Still>} */ (decoded).then(still => {
        if (items.get(key) !== item) { still.close(); throw new ImageError('IMAGE_DROPPED', '使わなくなった絵'); }
        item.still = still;
        if (o.onDecoded) o.onDecoded(Math.round(now() - t0));
        return still;
      }, e => { if (items.get(key) === item) items.delete(key); throw e; });
      item.promise.catch(() => {});
      return item.promise;
    },
    drop,
    /** その素材の絵（大きさ違いを含む）を閉じる。 @param {string} prefix */
    dropPrefix(prefix) { for (const k of [...items.keys()]) if (k.startsWith(prefix)) drop(k); },
    clear() { held = new Set(); for (const k of [...items.keys()]) drop(k); },
    held: () => items.size
  };
}
