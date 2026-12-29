// 手ぶれ補正の計算（純粋な関数）。明るさだけの小さな絵から、コマの間の画面全体のずれを測り、なめらかにした動きとの差を返す。
// AI は使わない。平行なずれだけを扱う（回転・遠近のゆれは直せない）。数値は実験的な初期値。
/** @typedef {{data: Uint8Array, width: number, height: number}} Gray */

/** 縦横を半分にする。 @param {Gray} a @returns {Gray} */
export function half(a) {
  const width = a.width >> 1, height = a.height >> 1, data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = 2 * y * a.width + 2 * x;
    data[y * width + x] = (a.data[i] + a.data[i + 1] + a.data[i + a.width] + a.data[i + a.width + 1] + 2) >> 2;
  }
  return { data, width, height };
}

/** a の四角 (x0,y0,w,h) が、b のどこへ移ったか。cx・cy の周り ±r で、差がいちばん小さいずれ。 */
function search(/** @type {Gray} */ a, /** @type {Gray} */ b, /** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ r) {
  let best = Infinity, dx = cx, dy = cy;
  for (let oy = cy - r; oy <= cy + r; oy++) for (let ox = cx - r; ox <= cx + r; ox++) {
    if (x0 + ox < 0 || y0 + oy < 0 || x0 + ox + w > b.width || y0 + oy + h > b.height) continue;
    let sum = 0;
    for (let y = 0; y < h && sum <= best; y++) {
      const p = (y0 + y) * a.width + x0, q = (y0 + oy + y) * b.width + x0 + ox;
      for (let x = 0; x < w; x++) sum += Math.abs(a.data[p + x] - b.data[q + x]);
    }
    // 同じ差なら、動きの小さい方
    if (sum < best || (sum === best && ox * ox + oy * oy < dx * dx + dy * dy)) { best = sum; dx = ox; dy = oy; }
  }
  return { dx, dy };
}

const median = (/** @type {number[]} */ v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * 前の絵の中身が、次の絵で何画素ずれたか。画面を区切って測り、まん中の値を使う（動く物が一部にあっても引きずられにくい）。
 * 模様の無い区切りは数えない。どこにも模様が無ければ 0。
 * @param {Gray} prev @param {Gray} next @returns {{dx: number, dy: number}}
 */
export function estimateShift(prev, next) {
  const a = half(prev), b = half(next), margin = Math.max(4, Math.round(Math.min(a.width, a.height) / 10));
  const w = Math.floor((a.width - 2 * margin) / 4), h = Math.floor((a.height - 2 * margin) / 3);
  /** @type {number[]} */ const xs = [], ys = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
    const x0 = margin + i * w, y0 = margin + j * h;
    let low = 255, high = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = a.data[(y0 + y) * a.width + x0 + x]; if (v < low) low = v; if (v > high) high = v; }
    if (high - low < 24) continue;
    const c = search(a, b, x0, y0, w, h, 0, 0, margin);
    const f = search(prev, next, 2 * x0, 2 * y0, 2 * w, 2 * h, 2 * c.dx, 2 * c.dy, 1);
    xs.push(f.dx); ys.push(f.dy);
  }
  return xs.length ? { dx: median(xs), dy: median(ys) } : { dx: 0, dy: 0 };
}

/** 前後を重みつきで、まっすぐな線に当てはめてなめらかにする（まっすぐ流れる動きは、端でもそのまま残る）。 @param {number[]} v @param {number} sigma コマ数 */
export function smooth(v, sigma) {
  const r = Math.max(1, Math.ceil(2.5 * sigma));
  return v.map((value, i) => {
    let n = 0, t = 0, tt = 0, y = 0, ty = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(v.length - 1, i + r); j++) {
      const k = j - i, g = Math.exp(-(k * k) / (2 * sigma * sigma));
      n += g; t += g * k; tt += g * k * k; y += g * v[j]; ty += g * k * v[j];
    }
    const d = n * tt - t * t;
    return d > 1e-9 ? (y * tt - ty * t) / d : value;
  });
}

/**
 * コマごとのずれ → 各コマで、絵をどれだけ動かすか（幅・高さに対する割合）。動かす量は ±limit まで。
 * @param {{dx: number, dy: number}[]} shifts shifts[i] は i−1 コマ目 → i コマ目（[0] は 0）
 * @param {{width: number, height: number, sigma: number, limit: number}} o
 * @returns {{x: number, y: number}[]}
 */
export function corrections(shifts, o) {
  const path = (/** @type {'dx'|'dy'} */ key) => { let s = 0; return shifts.map((d, i) => (s += i ? d[key] : 0)); };
  const one = (/** @type {number[]} */ p, /** @type {number} */ size) => { const q = smooth(p, o.sigma); return p.map((v, i) => Math.max(-o.limit, Math.min(o.limit, (q[i] - v) / size))); };
  const x = one(path('dx'), o.width), y = one(path('dy'), o.height);
  return x.map((v, i) => ({ x: v, y: y[i] }));
}
