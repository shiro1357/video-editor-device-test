// 1 つの場面の中で速さを変える「速度カーブ」（番号 8。VS-89）。純粋な関数。仕様: docs/design/project-model-v1.8.md
// clip.speedCurve は点の並び [{ sourceUs, percent }]。sourceUs は元の動画の時刻（整数マイクロ秒）、percent は速さ（整数。100 が 1 倍）。
// - 点と点の間は、速さが「帯の上の時間に対して」まっすぐ変わる。だから、点の間の帯の長さは 2 × 元の長さ ÷（両端の速さの和）で 1 つに決まる。
// - 最初の点より前・最後の点より後は、その点の速さのまま。分割・長さ調整では点を変えない（使う範囲だけが変わるので、残った絵の速さは変わらない）。
// - 逆再生でも、点は元の動画の同じ絵に付いている。
// 時刻の変換は、この部品だけが計算する。入力と結果は整数マイクロ秒で、途中は + − × ÷ と平方根だけ（どのブラウザーでも同じ値になる）。
// クリップの両端は、いつもちょうど sourceInUs・sourceOutUs になる。数値の範囲は、どれも「実験的な初期値」。

/** 速さ（%）の範囲と、点の数。 */
export const CURVE_LIMITS = Object.freeze({ minPercent: 10, maxPercent: 1000, minPoints: 2, maxPoints: 32 });

/** @typedef {{sourceUs: number, percent: number}} CurvePoint */

/** 点の並びが正しくなければ、その理由。正しければ null。 @param {unknown} points @returns {string|null} */
export function curveProblem(points) {
  const { minPercent, maxPercent, minPoints, maxPoints } = CURVE_LIMITS;
  if (!Array.isArray(points) || points.length < minPoints || points.length > maxPoints) return '点は ' + minPoints + '〜' + maxPoints + ' 個の配列';
  let last = -1;
  for (const p of points) {
    if (typeof p !== 'object' || p === null || Object.keys(p).sort().join() !== 'percent,sourceUs') return '点は {sourceUs, percent}';
    if (!Number.isSafeInteger(p.sourceUs) || p.sourceUs <= last) return 'sourceUs は 0 以上の整数マイクロ秒で、時刻の順（同じ時刻は置けない）';
    if (!Number.isSafeInteger(p.percent) || p.percent < minPercent || p.percent > maxPercent) return 'percent は ' + minPercent + '〜' + maxPercent + ' の整数';
    last = p.sourceUs;
  }
  return null;
}

/** 点ごとの、最初の点からの帯の上の時刻。凍った並び（編集データ・再生リスト）は覚えておく。 @type {WeakMap<readonly CurvePoint[], number[]>} */
const known = new WeakMap();
/** @param {readonly CurvePoint[]} points @returns {number[]} */
function knots(points) {
  const got = known.get(points);
  if (got) return got;
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + 200 * (points[i].sourceUs - points[i - 1].sourceUs) / (points[i].percent + points[i - 1].percent));
  if (Object.isFrozen(points) && points.every(Object.isFrozen)) known.set(points, at);
  return at;
}

/** 元の時刻 → 帯の上の時刻（最初の点が 0。小数）。 @param {readonly CurvePoint[]} points @param {number} sourceUs */
export function curveTime(points, sourceUs) {
  const at = knots(points), n = points.length - 1;
  if (sourceUs <= points[0].sourceUs) return (sourceUs - points[0].sourceUs) * 100 / points[0].percent;
  if (sourceUs >= points[n].sourceUs) return at[n] + (sourceUs - points[n].sourceUs) * 100 / points[n].percent;
  let i = 0;
  while (points[i + 1].sourceUs <= sourceUs) i++;
  const v = points[i].percent / 100, slope = (points[i + 1].percent / 100 - v) / (at[i + 1] - at[i]), x = sourceUs - points[i].sourceUs;
  return at[i] + 2 * x / (v + Math.sqrt(v * v + 2 * slope * x));
}

/** 帯の上の時刻（最初の点が 0）→ 元の時刻（小数）。 @param {readonly CurvePoint[]} points @param {number} time */
export function curveSource(points, time) {
  const at = knots(points), n = points.length - 1;
  if (time <= 0) return points[0].sourceUs + time * points[0].percent / 100;
  if (time >= at[n]) return points[n].sourceUs + (time - at[n]) * points[n].percent / 100;
  let i = 0;
  while (at[i + 1] <= time) i++;
  const v = points[i].percent / 100, slope = (points[i + 1].percent / 100 - v) / (at[i + 1] - at[i]), u = time - at[i];
  return points[i].sourceUs + v * u + slope * u * u / 2;
}

/** その絵での速さ（%。小数）。 @param {readonly CurvePoint[]} points @param {number} sourceUs */
export function curvePercent(points, sourceUs) {
  const n = points.length - 1;
  if (sourceUs <= points[0].sourceUs) return points[0].percent;
  if (sourceUs >= points[n].sourceUs) return points[n].percent;
  let i = 0;
  while (points[i + 1].sourceUs <= sourceUs) i++;
  const a = points[i], b = points[i + 1];
  // 帯の時間に対してまっすぐ変わる速さは、元の時刻に対しては 2 乗がまっすぐ変わる
  return Math.sqrt(a.percent * a.percent + (b.percent * b.percent - a.percent * a.percent) * (sourceUs - a.sourceUs) / (b.sourceUs - a.sourceUs));
}

/** 使う範囲から決まる、帯の長さ（整数マイクロ秒）。 @param {readonly CurvePoint[]} points @param {number} inUs @param {number} outUs */
export const curveLength = (points, inUs, outUs) => Math.round(curveTime(points, outUs) - curveTime(points, inUs));

/** 帯の長さと点の並びが合っているか。分割・長さ調整では、元の時刻を整数に丸めた分（遅い所ほど大きい）だけ違ってよい。 @param {any} clip */
export function curveFits(clip) {
  const slowest = Math.min(...clip.speedCurve.map((/** @type {CurvePoint} */ p) => p.percent));
  return Math.abs(clip.timelineEndUs - clip.timelineStartUs - curveLength(clip.speedCurve, clip.sourceInUs, clip.sourceOutUs)) <= 4 + 300 / slowest;
}

/** 元の時刻の向きを裏返した点（total − 時刻）。2 回で元に戻る。 @param {readonly CurvePoint[]} points @param {number} total */
export const mirrorCurve = (points, total) => points.map(p => ({ sourceUs: total - p.sourceUs, percent: p.percent })).reverse();

/** 同じ点の並びか（どちらも無いのも同じ）。 @param {any} a @param {any} b */
export const sameCurve = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((/** @type {CurvePoint} */ p, /** @type {number} */ i) => p.sourceUs === b[i].sourceUs && p.percent === b[i].percent));

/** 帯の左から見た点（逆再生では裏返す。元の範囲の中での向きをそろえる）。 @param {any} clip @returns {readonly CurvePoint[]} */
const facing = clip => (clip.reversed ? mirrorCurve(clip.speedCurve, clip.sourceInUs + clip.sourceOutUs) : clip.speedCurve);

/**
 * 帯の上の位置（クリップの始まりから）→ 元の時刻（小数。逆再生では、範囲の中で裏返した時刻 = speed.js の sourceUsAt と同じ決まり）。
 * 帯の長さは整数に丸めてあるので、その分だけ伸び縮みさせて、両端をちょうど合わせる。
 * @param {any} clip @param {number} u
 */
export function curveSourceAt(clip, u) {
  const length = clip.timelineEndUs - clip.timelineStartUs, { sourceInUs: a, sourceOutUs: b } = clip;
  if (u === 0) return a;
  if (u === length) return b;
  const points = facing(clip), from = curveTime(points, a), s = curveSource(points, from + u * (curveTime(points, b) - from) / length);
  return u > 0 && u < length ? Math.max(a, Math.min(b, s)) : s;
}

/** curveSourceAt の逆向き（小数）。 @param {any} clip @param {number} sourceUs */
export function curveOffsetAt(clip, sourceUs) {
  const length = clip.timelineEndUs - clip.timelineStartUs, { sourceInUs: a, sourceOutUs: b } = clip;
  if (sourceUs === a) return 0;
  if (sourceUs === b) return length;
  const points = facing(clip), from = curveTime(points, a);
  return (curveTime(points, sourceUs) - from) * length / (curveTime(points, b) - from);
}

/**
 * 端を動かして帯の長さを length にするときの、動く端の元の時刻（裏返さない向き。逆再生は、呼ぶ側が裏返して渡す）。
 * @param {readonly CurvePoint[]} points @param {number} fixedUs 動かない端の元の時刻 @param {'start'|'end'} edge 動く端 @param {number} length
 */
export const curveEdge = (points, fixedUs, edge, length) => Math.round(curveSource(points, curveTime(points, fixedUs) + (edge === 'end' ? length : -length))) + 0; // −0 を 0 に

/** 元の時刻 limitUs まで出せる、いちばん長い帯の長さ。 @param {readonly CurvePoint[]} points @param {number} fixedUs @param {'start'|'end'} edge @param {number} limitUs */
export function curveMaxLength(points, fixedUs, edge, limitUs) {
  const over = (/** @type {number} */ t) => { const s = curveEdge(points, fixedUs, edge, t); return edge === 'end' ? s > limitUs : s < limitUs; };
  let t = Math.max(0, Math.floor(Math.abs(curveTime(points, limitUs) - curveTime(points, fixedUs))));
  while (!over(t + 1)) t++;
  while (t > 0 && over(t)) t--;
  return t;
}

/**
 * 分割の境目の元の時刻（curveSourceAt と同じ向き）。何回分けても丸めのずれがたまらないように、今あるずれを左右に半分ずつ配る。
 * @param {any} clip @param {number} u 分ける位置（クリップの始まりから）
 */
export function curveSplit(clip, u) {
  const points = facing(clip), from = curveTime(points, clip.sourceInUs), total = curveTime(points, clip.sourceOutUs) - from;
  return Math.round(curveSource(points, from + u + (total - (clip.timelineEndUs - clip.timelineStartUs)) / 2));
}

/** 帯の終わりを、始まりから u の所で切ったときの元の範囲（動画の終わりからはみ出す重ねた動画。逆再生では、始まりの側が残らない）。 @param {any} clip @param {number} u */
export function curveCut(clip, u) {
  const { sourceInUs: a, sourceOutUs: b } = clip, s = Math.max(a + 1, Math.min(b, Math.round(curveSourceAt(clip, u))));
  return clip.reversed ? { sourceInUs: Math.min(b - 1, a + b - s), sourceOutUs: b } : { sourceInUs: a, sourceOutUs: s };
}
