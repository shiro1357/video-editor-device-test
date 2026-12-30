// ブラウザーの部品とのつなぎ（canvas・createImageBitmap・時計・休み）。canvas は外から渡す作り方で作る（文書には入れない）。

/**
 * @typedef {{image: any, width: number, height: number, close: () => void}} Picture
 * @typedef {{
 *   capture: (sample: any, width: number, height: number, wantBytes: boolean) => Promise<{picture: Picture, bytes: Promise<{bytes: ArrayBuffer, mime: string}|null>}>,
 *   decode: (bytes: ArrayBuffer, mime: string) => Promise<Picture>,
 *   rest: () => Promise<any>, yieldNow: () => Promise<any>, now: () => number
 * }} VisualHost
 */

/** @param {ImageBitmap} image @returns {Picture} */
const pictureOf = image => ({ image, width: image.width, height: image.height, close: () => image.close() });

/** @param {{createCanvas: () => HTMLCanvasElement, restMs?: number}} o @returns {VisualHost} */
export function createBrowserHost(o) {
  /** @type {HTMLCanvasElement|null} */ let canvas = null;
  return {
    async capture(sample, width, height, wantBytes) {
      const c = canvas || (canvas = o.createCanvas());
      c.width = width; c.height = height;
      const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { alpha: false }));
      g.imageSmoothingQuality = 'high';
      sample.draw(g, 0, 0, width, height); // 編集画面と同じ描き方（回転と画素の形は、ここで 1 回だけ当たる）
      /** @type {Promise<{bytes: ArrayBuffer, mime: string}|null>} */
      const bytes = !wantBytes ? Promise.resolve(null) : new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.8))
        .then(async b => (b ? { bytes: await /** @type {Blob} */ (b).arrayBuffer(), mime: /** @type {Blob} */ (b).type } : null)).catch(() => null);
      return { picture: pictureOf(await createImageBitmap(c)), bytes };
    },
    decode: async (bytes, mime) => pictureOf(await createImageBitmap(new Blob([bytes], { type: mime }))),
    rest: () => new Promise(r => { setTimeout(r, o.restMs ?? 4); }),
    yieldNow: () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(undefined); }; c.port2.postMessage(0); }),
    now: () => performance.now()
  };
}
