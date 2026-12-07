// Small statistics helpers. Percentiles use linear interpolation between closest ranks.

export function percentile(sortedAsc, p) {
  const n = sortedAsc.length;
  if (n === 0) return null;
  if (n === 1) return sortedAsc[0];
  const idx = (p / 100) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

/** Summary with sample count. p95/p99 with few samples are descriptive only (flag `lowN`). */
export function summarize(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  const r = (x) => (x === null ? null : Math.round(x * 100) / 100);
  return {
    n: v.length,
    min: r(v.length ? v[0] : null),
    p50: r(percentile(v, 50)),
    p95: r(percentile(v, 95)),
    p99: r(percentile(v, 99)),
    max: r(v.length ? v[v.length - 1] : null),
    lowN: v.length < 100,
  };
}
