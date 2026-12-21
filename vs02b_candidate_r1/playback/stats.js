// 記録の数のまとめ（純粋な関数）。
/**
 * 数の並びの中央値・95%・最大・最小（小さい順に並べて、最も近い順位で取る）。空なら null。
 * @param {readonly number[]} values
 */
export function summarize(values) {
  const v = values.filter(x => typeof x === 'number' && Number.isFinite(x)).slice().sort((a, b) => a - b);
  if (v.length === 0) return null;
  const at = (/** @type {number} */ q) => v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
  const r = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;
  return { count: v.length, median: r(at(0.5)), p95: r(at(0.95)), max: r(v[v.length - 1]), min: r(v[0]) };
}
