// テンプレート照合。手本の四角を格子の点（テンプレート）にして、姿勢 {cx, cy, s, a}（中心・大きさの倍率・回転）で
// 絵から読み直して比べる。比べる前に平均と散らばりをそろえるので、明るさ・濃さの変化に強い。
import { sampler } from './image.js';

/** @typedef {{cx: number, cy: number, s: number, a: number}} Pose */
/** @typedef {{gw: number, gh: number, width: number, height: number, values: Float32Array, window: Float32Array}} Template */

/** 格子の点の位置（姿勢を当てる前、中心からのずれ）と、中ほどを重く見る重み。 */
function makeTemplate(gw, gh, width, height, values) {
  const window = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const u = 2 * (i + 0.5) / gw - 1, v = 2 * (j + 0.5) / gh - 1;
      window[j * gw + i] = 1 - 0.35 * (u * u + v * v); // 角は背景が入りやすいので軽くする
    }
  }
  return { gw, gh, width, height, values, window };
}

/** 姿勢の位置の絵を、格子の点の数だけ読む。 */
export function samplePatch(pyramid, level, t, pose) {
  const read = sampler(pyramid, level), out = new Float32Array(t.gw * t.gh);
  const cos = Math.cos(pose.a) * pose.s, sin = Math.sin(pose.a) * pose.s;
  for (let j = 0, n = 0; j < t.gh; j++) {
    const v = ((j + 0.5) / t.gh - 0.5) * t.height;
    for (let i = 0; i < t.gw; i++, n++) {
      const u = ((i + 0.5) / t.gw - 0.5) * t.width;
      out[n] = read(pose.cx + cos * u - sin * v, pose.cy + sin * u + cos * v);
    }
  }
  return out;
}

export const createTemplate = (pyramid, level, gw, gh, width, height, pose) => {
  const t = makeTemplate(gw, gh, width, height, new Float32Array(gw * gh));
  t.values = samplePatch(pyramid, level, t, pose);
  return t;
};

/** 格子を半分の細かさにする（2×2 の平均）。 */
export function halve(t) {
  const gw = t.gw >> 1, gh = t.gh >> 1, values = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const k = 2 * j * t.gw + 2 * i;
      values[j * gw + i] = (t.values[k] + t.values[k + 1] + t.values[k + t.gw] + t.values[k + t.gw + 1]) / 4;
    }
  }
  return makeTemplate(gw, gh, t.width, t.height, values);
}

/** 重み付きの平均と標準偏差。 */
export function stats(values, weights) {
  let sw = 0, s = 0, ss = 0;
  for (let i = 0; i < values.length; i++) {
    const w = weights[i], v = values[i];
    sw += w; s += w * v; ss += w * v * v;
  }
  const mean = s / sw;
  return { mean, sd: Math.sqrt(Math.max(0, ss / sw - mean * mean)) };
}

/** 重み付きの正規化相互相関（-1〜1）。どちらかがのっぺらぼうなら 0。 */
export function zncc(a, b, weights) {
  let sw = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < a.length; i++) {
    const w = weights[i], x = a[i], y = b[i];
    sw += w; sa += w * x; sb += w * y; saa += w * x * x; sbb += w * y * y; sab += w * x * y;
  }
  const va = saa - sa * sa / sw, vb = sbb - sb * sb / sw;
  return va > sw && vb > sw ? (sab - sa * sb / sw) / Math.sqrt(va * vb) : 0; // 標準偏差 1 以下は、のっぺらぼうと見なす
}

/**
 * 確かさと、見えている割合。ふだんは全体の一致（global）がそのまま確かさ。
 * 一部が隠れると全体は大きく下がるので、4×4 の区画のうち良い方の 35% がほぼ完全に一致（平均 0.9 以上）するときは、隠れただけと見なす。
 * 偶然の一致は、良い区画でもここまで高くならない（小さい区画は偶然でも 0.6〜0.8 になるので、低い基準は使わない）。
 * visible は、手本とよく合っている（0.8 以上の）区画の割合。
 */
export function assess(t, patch) {
  const global = zncc(t.values, patch, t.window), blocks = [];
  const a = [], b = [], w = [];
  for (let by = 0; by < 4; by++) {
    for (let bx = 0; bx < 4; bx++) {
      a.length = b.length = w.length = 0;
      for (let j = Math.floor(by * t.gh / 4); j < Math.floor((by + 1) * t.gh / 4); j++) {
        for (let i = Math.floor(bx * t.gw / 4); i < Math.floor((bx + 1) * t.gw / 4); i++) {
          const n = j * t.gw + i;
          a.push(t.values[n]); b.push(patch[n]); w.push(1);
        }
      }
      if (a.length >= 4 && stats(a, w).sd > 4) blocks.push(zncc(a, b, w)); // 模様の無い区画は数えない
    }
  }
  if (blocks.length < 3) return { score: global, visible: global > 0.5 ? 1 : 0 };
  blocks.sort((x, y) => y - x);
  const top = blocks.slice(0, Math.ceil(blocks.length * 0.35));
  const best = top.reduce((s, v) => s + v, 0) / top.length;
  return { score: best >= 0.9 ? Math.max(global, best * 0.85) : global, visible: blocks.filter((v) => v >= 0.8).length / blocks.length };
}

/**
 * 粗い探索。中心を step（元の画素）きざみで radius まで動かし、大きさを少し変えながら、良い場所を上から keep 個返す。
 * 予想の位置から遠いほど、ほんの少しだけ点を引く（よく似た別の物に飛び移らないように）。
 */
export function coarseSearch(pyramid, level, t, predicted, { radius, step, scales, keep }) {
  const read = sampler(pyramid, level), n = t.gw * t.gh, found = [];
  const patch = new Float32Array(n), du = new Float32Array(n), dv = new Float32Array(n);
  const count = Math.ceil(radius / step);
  for (const factor of scales) {
    const s = predicted.s * factor, cos = Math.cos(predicted.a) * s, sin = Math.sin(predicted.a) * s;
    for (let j = 0, k = 0; j < t.gh; j++) {
      const v = ((j + 0.5) / t.gh - 0.5) * t.height;
      for (let i = 0; i < t.gw; i++, k++) {
        const u = ((i + 0.5) / t.gw - 0.5) * t.width;
        du[k] = cos * u - sin * v; dv[k] = sin * u + cos * v;
      }
    }
    for (let yi = -count; yi <= count; yi++) {
      for (let xi = -count; xi <= count; xi++) {
        const cx = predicted.cx + xi * step, cy = predicted.cy + yi * step;
        for (let k = 0; k < n; k++) patch[k] = read(cx + du[k], cy + dv[k]);
        const score = zncc(t.values, patch, t.window);
        const rank = score - 0.06 * Math.min(1, Math.hypot(xi, yi) / count);
        if (found.length < 64 || rank > found[found.length - 1].rank) {
          let at = found.length;
          while (at > 0 && found[at - 1].rank < rank) at--;
          found.splice(at, 0, { cx, cy, s, a: predicted.a, score, rank });
          if (found.length > 64) found.pop();
        }
      }
    }
  }
  const apart = Math.min(t.width, t.height) * predicted.s * 0.35, picked = [];
  for (const c of found) {
    if (picked.every((p) => Math.hypot(p.cx - c.cx, p.cy - c.cy) > apart)) picked.push(c);
    if (picked.length === keep) break;
  }
  return picked;
}

/** 4×4 の連立一次方程式（対称・正の定まった行列）。解けなければ null。 */
function solve(m, v, n) {
  for (let c = 0; c < n; c++) {
    if (!(Math.abs(m[c][c]) > 1e-9)) return null;
    for (let r = c + 1; r < n; r++) {
      const f = m[r][c] / m[c][c];
      for (let k = c; k < n; k++) m[r][k] -= f * m[c][k];
      v[r] -= f * v[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    for (let k = r + 1; k < n; k++) v[r] -= m[r][k] * v[k];
    v[r] /= m[r][r];
  }
  return v;
}

/**
 * 小数の画素まで詰める（Gauss-Newton 法）。位置 2 つに、必要なら大きさと回転を足して、手本との差が小さくなる方へ動かす。
 * 差が特に大きい点（隠れた所など）は、重みを下げる。一番よく合った姿勢を返す。
 */
export function refine(pyramid, level, t, start, { scale = true, rotation = true, iterations = 12 } = {}) {
  const read = sampler(pyramid, level), n = t.gw * t.gh, h = 2 ** level;
  const params = [0, 1, ...(scale ? [2] : []), ...(rotation ? [3] : [])];
  const ref = stats(t.values, t.window);
  let pose = { cx: start.cx, cy: start.cy, s: start.s, a: start.a }, best = pose, bestCost = Infinity;
  if (!(ref.sd > 1)) return best;
  const value = new Float32Array(n), jac = new Float64Array(n * 4), residual = new Float32Array(n), weight = new Float32Array(t.window);
  for (let it = 0; it < iterations; it++) {
    const cos = Math.cos(pose.a) * pose.s, sin = Math.sin(pose.a) * pose.s;
    for (let j = 0, k = 0; j < t.gh; j++) {
      const v = ((j + 0.5) / t.gh - 0.5) * t.height;
      for (let i = 0; i < t.gw; i++, k++) {
        const u = ((i + 0.5) / t.gw - 0.5) * t.width;
        const rx = cos * u - sin * v, ry = sin * u + cos * v, X = pose.cx + rx, Y = pose.cy + ry;
        value[k] = read(X, Y);
        const gx = (read(X + h, Y) - read(X - h, Y)) / (2 * h), gy = (read(X, Y + h) - read(X, Y - h)) / (2 * h);
        jac[4 * k] = gx; jac[4 * k + 1] = gy;
        jac[4 * k + 2] = gx * rx + gy * ry; // 大きさ（倍率の対数）
        jac[4 * k + 3] = -gx * ry + gy * rx; // 回転
      }
    }
    const cur = stats(value, weight);
    if (!(cur.sd > 1)) break;
    let cost = 0, total = 0;
    for (let k = 0; k < n; k++) {
      residual[k] = (value[k] - cur.mean) / cur.sd - (t.values[k] - ref.mean) / ref.sd;
      const r = Math.abs(residual[k]);
      cost += t.window[k] * (r < 1 ? r * r / 2 : r - 0.5);
      total += t.window[k];
    }
    cost /= total;
    if (cost < bestCost) { bestCost = cost; best = pose; }
    for (let k = 0; k < n; k++) {
      const r = Math.abs(residual[k]);
      weight[k] = t.window[k] * (r < 0.5 ? 1 : r < 2.5 ? 0.5 / r : 0.02);
    }
    // 明るさの平均をそろえた分を、傾きからも引く。
    const mean = [0, 0, 0, 0];
    let sw = 0;
    for (let k = 0; k < n; k++) {
      sw += weight[k];
      for (let p = 0; p < 4; p++) mean[p] += weight[k] * jac[4 * k + p];
    }
    const m = params.map(() => params.map(() => 0)), g = params.map(() => 0);
    for (let k = 0; k < n; k++) {
      for (let a = 0; a < params.length; a++) {
        const ja = (jac[4 * k + params[a]] - mean[params[a]] / sw) / cur.sd;
        g[a] -= weight[k] * ja * residual[k];
        for (let b = a; b < params.length; b++) m[a][b] += weight[k] * ja * (jac[4 * k + params[b]] - mean[params[b]] / sw) / cur.sd;
      }
    }
    for (let a = 0; a < params.length; a++) {
      for (let b = 0; b < a; b++) m[a][b] = m[b][a];
      m[a][a] *= 1.001;
    }
    const d = solve(m, g, params.length);
    if (!d) break;
    const delta = [0, 0, 0, 0];
    params.forEach((p, i) => { delta[p] = d[i]; });
    const move = Math.hypot(delta[0], delta[1]), limit = 2 * h, k = move > limit ? limit / move : 1;
    pose = {
      cx: pose.cx + delta[0] * k, cy: pose.cy + delta[1] * k,
      s: pose.s * Math.exp(Math.max(-0.05, Math.min(0.05, delta[2]))),
      a: pose.a + Math.max(-0.05, Math.min(0.05, delta[3])),
    };
    if (move < 0.01 * h && Math.abs(delta[2]) < 0.0005 && Math.abs(delta[3]) < 0.0005) {
      best = pose;
      break;
    }
  }
  return best;
}
