// GIF（GIF89a）の作成。純粋な関数（DOM に触らない）。外部ライブラリは使わない。
// 色は、コマごとに中央値分割（median cut）で 255 色まで選ぶ。256 番目は透明の色。透明は「ある・ない」だけ（半透明は、不透明か透明のどちらか）。
const COLORS = 255, CLEAR = 255, MIN_CODE = 8;

/** 15 bit（5 bit ずつ）の色の番号。 */
const bucket = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

/**
 * RGBA の 1 コマを、色の表と番号の並びにする。alpha が 128 未満の画素は、透明の番号。
 * @param {Uint8ClampedArray|Uint8Array} rgba @returns {{palette: Uint8Array, indices: Uint8Array, transparent: boolean}}
 */
export function quantize(rgba) {
  const n = rgba.length / 4, count = new Uint32Array(32768), sum = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)];
  let transparent = false;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (rgba[p + 3] < 128) { transparent = true; continue; }
    const k = bucket(rgba[p], rgba[p + 1], rgba[p + 2]);
    count[k]++; sum[0][k] += rgba[p]; sum[1][k] += rgba[p + 1]; sum[2][k] += rgba[p + 2];
  }
  const used = [];
  for (let k = 0; k < 32768; k++) if (count[k]) used.push(k);
  const channel = (/** @type {number} */ k, /** @type {number} */ c) => (k >> (10 - 5 * c)) & 31;
  /** いちばん広がりの大きい箱を、画素の数の真ん中で分けていく */
  const boxes = used.length ? [used] : [];
  const spread = (/** @type {number[]} */ box) => {
    let best = 0, width = -1, pixels = 0;
    for (let c = 0; c < 3; c++) {
      let lo = 31, hi = 0;
      for (const k of box) { const v = channel(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo > width) { width = hi - lo; best = c; }
    }
    for (const k of box) pixels += count[k];
    return { channel: best, score: box.length > 1 ? (width + 1) * pixels : -1 };
  };
  const scored = boxes.map(spread);
  while (boxes.length < COLORS) {
    let at = -1;
    for (let i = 0; i < boxes.length; i++) if (scored[i].score > 0 && (at < 0 || scored[i].score > scored[at].score)) at = i;
    if (at < 0) break;
    const c = scored[at].channel, box = boxes[at].sort((a, b) => channel(a, c) - channel(b, c));
    let total = 0;
    for (const k of box) total += count[k];
    let half = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) { half += count[box[i]]; cut = i + 1; if (half * 2 >= total) break; }
    const rest = box.slice(cut);
    boxes[at] = box.slice(0, cut); boxes.push(rest);
    scored[at] = spread(boxes[at]); scored.push(spread(rest));
  }
  const palette = new Uint8Array(768), lookup = new Uint8Array(32768);
  boxes.forEach((box, index) => {
    let pixels = 0; const total = [0, 0, 0];
    for (const k of box) { pixels += count[k]; for (let c = 0; c < 3; c++) total[c] += sum[c][k]; lookup[k] = index; }
    for (let c = 0; c < 3; c++) palette[index * 3 + c] = Math.round(total[c] / pixels);
  });
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const p = i * 4; indices[i] = rgba[p + 3] < 128 ? CLEAR : lookup[bucket(rgba[p], rgba[p + 1], rgba[p + 2])]; }
  return { palette, indices, transparent };
}

/** GIF の LZW 圧縮（255 バイトごとのかたまりにして返す）。 @param {Uint8Array} indices */
export function lzw(indices) {
  const out = [MIN_CODE], block = [];
  let bits = 0, held = 0, size = MIN_CODE + 1, next;
  const clear = 1 << MIN_CODE, end = clear + 1;
  /** @type {Map<number, number>} */ let table = new Map();
  const flush = () => { if (block.length) { out.push(block.length, ...block); block.length = 0; } };
  const emit = (/** @type {number} */ code) => {
    held |= code << bits; bits += size;
    while (bits >= 8) { block.push(held & 255); held >>>= 8; bits -= 8; if (block.length === 255) flush(); }
  };
  const reset = () => { table = new Map(); size = MIN_CODE + 1; next = end + 1; };
  reset(); emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const c = indices[i], key = prefix * 256 + c, found = table.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); reset(); } else {
      // 次の番号が今の桁に入らなくなったら、桁を増やす（読む側は 1 つ遅れて表を作るので、入れる前の番号で決める）
      if (next === 1 << size) size++;
      table.set(key, next++);
    }
    prefix = c;
  }
  emit(prefix); emit(end);
  if (bits) block.push(held & 255);
  flush();
  out.push(0);
  return Uint8Array.from(out);
}

const word = (/** @type {number} */ v) => [v & 255, (v >> 8) & 255];

/**
 * コマを 1 枚ずつ足して、最後に 1 つの Blob にする。くり返し再生する GIF。
 * @param {{width: number, height: number, fps: number}} o
 */
export function createGifWriter(o) {
  /** @type {Uint8Array[]} */
  const parts = [Uint8Array.from([...'GIF89a'].map(c => c.charCodeAt(0)).concat(word(o.width), word(o.height), [0x70, 0, 0])),
    Uint8Array.from([0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map(c => c.charCodeAt(0)), 3, 1, 0, 0, 0])];
  let frames = 0;
  return {
    /** @param {Uint8ClampedArray|Uint8Array} rgba 幅×高さ×4 */
    add(rgba) {
      if (rgba.length !== o.width * o.height * 4) throw new RangeError('コマの大きさが違う');
      const { palette, indices, transparent } = quantize(rgba);
      // 表示時間は 1/100 秒の整数。全体の長さがずれないように、通しで丸める
      const delay = Math.round((frames + 1) * 100 / o.fps) - Math.round(frames * 100 / o.fps);
      frames++;
      parts.push(Uint8Array.from([0x21, 0xf9, 4, transparent ? 0x09 : 0x04, ...word(delay), transparent ? CLEAR : 0, 0,
        0x2c, 0, 0, 0, 0, ...word(o.width), ...word(o.height), 0x87]), palette, lzw(indices));
    },
    get frames() { return frames; },
    /** @returns {Blob} */
    finish() { return new Blob([.../** @type {any[]} */ (parts), Uint8Array.from([0x3b])], { type: 'image/gif' }); }
  };
}

/**
 * 黒の背景と白の背景で描いた同じコマから、透明の度合いを作る。black の RGBA を書き換えて返す。
 * @param {Uint8ClampedArray} black 黒の背景で描いた RGBA @param {Uint8Array} whiteGreen 白の背景で描いた絵の緑だけ（画素ごと 1 バイト）
 */
export function unmatte(black, whiteGreen) {
  for (let i = 0; i < whiteGreen.length; i++) {
    const p = i * 4, a = Math.max(0, Math.min(255, 255 - (whiteGreen[i] - black[p + 1])));
    black[p + 3] = a;
    if (a > 0 && a < 255) for (let c = 0; c < 3; c++) black[p + c] = black[p + c] * 255 / a;
  }
  return black;
}
