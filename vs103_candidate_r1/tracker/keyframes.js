// 追いかけた結果を、Project Model v1.4 のキーフレーム（position・scale・rotation。時刻は整数マイクロ秒）へ間引く。
// 点の間は直線（ease なし）なので、app/project/v5.js の sampleKeyframes でそのまま読める。
import { TrackerError } from './errors.js';

const MAX_POINTS = 1000;

/** 直線でつないだときのずれが tolerance 以下になるよう、残す点の番号を選ぶ。 */
function simplify(points, first, last, error, tolerance, keep) {
  keep.add(first).add(last);
  const stack = [[first, last]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = tolerance, at = -1;
    for (let i = a + 1; i < b; i++) {
      const s = (points[i].timeUs - points[a].timeUs) / (points[b].timeUs - points[a].timeUs);
      const e = error(points[i], points[a], points[b], s);
      if (e > worst) { worst = e; at = i; }
    }
    if (at >= 0) { keep.add(at); stack.push([a, at], [at, b]); }
  }
}

const lerp = (a, b, s) => a + (b - a) * s;

/**
 * @param {({found: boolean, box: any, angle: number|null, scale: number|null, index: number}|undefined)[]} results trackSequence の結果
 * @param {{
 *   timesUs: ArrayLike<number>,  コマ番号 → 時刻（整数マイクロ秒）
 *   originUs?: number,           クリップの始まりの時刻（点の timeUs はここからの値）
 *   map?: (x: number, y: number) => {x: number, y: number},  四角の中心（コマの画素）→ position の値
 *   tolerancePx?: number, toleranceScale?: number, toleranceDeg?: number,
 * }} options
 * 返り値: position・scale・rotation の点の配列と、見失っていた区間 lostRanges（[startUs, endUs)。endUs が null なら最後まで）。
 * 見失っている間は、最後に見つけた位置で止まる（ease: 'hold'）。
 */
export function toKeyframes(results, { timesUs, originUs = 0, map = (x, y) => ({ x, y }), tolerancePx = 1, toleranceScale = 0.01, toleranceDeg = 1 }) {
  const all = results.filter(Boolean);
  const time = (r) => {
    const t = timesUs[r.index] - originUs;
    if (!Number.isSafeInteger(t)) throw new TrackerError('TIME_INVALID', `コマ ${r.index} の時刻が整数マイクロ秒ではありません`);
    return t;
  };
  const found = [], lostRanges = [], spans = [];
  let lost = false, previous = -Infinity;
  for (const r of all) {
    const timeUs = time(r);
    if (timeUs <= previous) throw new TrackerError('TIME_INVALID', '時刻はコマの順に増える必要があります');
    previous = timeUs;
    if (!r.found) {
      if (!lost) lostRanges.push({ startUs: timeUs, endUs: null });
      lost = true;
      continue;
    }
    if (lost) lostRanges[lostRanges.length - 1].endUs = timeUs;
    if (lost || !found.length) spans.push([found.length, found.length]);
    else spans[spans.length - 1][1] = found.length;
    lost = false;
    const c = map(r.box.x + r.box.width / 2, r.box.y + r.box.height / 2);
    found.push({ timeUs, x: c.x, y: c.y, s: r.scale, a: r.angle });
  }

  // 1000 点に収まらなければ、許すずれを広げてやり直す。
  const reduce = (tolerance, error, pick) => {
    for (let t = tolerance, tries = 0; tries < 40; t *= 1.5, tries++) {
      const keep = new Set();
      for (const [a, b] of spans) simplify(found, a, b, error, t, keep);
      if (keep.size <= MAX_POINTS) {
        const ends = new Set(spans.slice(0, -1).map(([, b]) => b)); // 見失う直前の点
        return [...keep].sort((a, b) => a - b).map((i) => ({ timeUs: found[i].timeUs, ...pick(found[i]), ...(ends.has(i) ? { ease: 'hold' } : {}) }));
      }
    }
    throw new TrackerError('TOO_MANY_POINTS', '見失った区間が多すぎて、1000 点に収まりません');
  };
  // position の許すずれは、map のあとの単位で測る。
  const unit = Math.abs(map(1, 0).x - map(0, 0).x) || 1;
  return {
    position: reduce(tolerancePx * unit, (p, a, b, s) => Math.hypot(p.x - lerp(a.x, b.x, s), p.y - lerp(a.y, b.y, s)), (p) => ({ x: p.x, y: p.y })),
    scale: reduce(toleranceScale, (p, a, b, s) => Math.abs(p.s - lerp(a.s, b.s, s)), (p) => ({ x: p.s, y: p.s })),
    rotation: reduce(toleranceDeg, (p, a, b, s) => Math.abs(p.a - lerp(a.a, b.a, s)), (p) => ({ value: p.a })),
    lostRanges,
  };
}
