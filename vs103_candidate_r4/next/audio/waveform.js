// ⑥波形の列のための間引き。1 列ごとに、最小・最大・RMS（左右をまとめて）。
// - 持つ記憶は、列の数で決まる（音の長さでは増えない）。
// - 列 i は、サンプルの [floor(i·全体/列), floor((i+1)·全体/列))。列が全体のサンプル数より多いときは、空の列ができ、その値は 0。
// - 最小は 0 以下、最大は 0 以上（どの列も、中心の線を含む）。
import { finite, need } from '../../audio/stream.js';

/** @param {{totalSamples: number, columns: number}} o */
export function createWaveform(o) {
  const { totalSamples: total, columns } = o;
  need(Number.isSafeInteger(total) && total > 0, 'totalSamples は正の整数');
  need(Number.isSafeInteger(columns) && columns > 0 && columns <= 4000000, 'columns は 1〜4000000 の整数');
  const min = new Float32Array(columns), max = new Float32Array(columns), squares = new Float64Array(columns), counts = new Float64Array(columns);
  const edge = (/** @type {number} */ i) => Math.floor(i * total / columns);
  let at = 0, column = 0, end = edge(1);
  return {
    push(/** @type {readonly Float32Array[]} */ input) {
      const n = input[0].length, C = input.length;
      for (let i = 0; i < n && at < total; i++, at++) {
        while (at >= end) { column++; end = edge(column + 1); }
        for (let c = 0; c < C; c++) {
          const v = finite(input[c][i]);
          if (v < min[column]) min[column] = v;
          if (v > max[column]) max[column] = v;
          squares[column] += v * v; counts[column]++;
        }
      }
    },
    /** 今までに入れた分。 */
    result: () => ({ columns, totalSamples: total, min, max, rms: Float32Array.from(squares, (s, i) => (counts[i] ? Math.sqrt(s / counts[i]) : 0)) })
  };
}

/** 拡大・縮小の元になる、決まった細かさの波形（1 列 = samplesPerColumn サンプル。最後の列は短いことがある）。1 時間・48 kHz・256 なら約 68 万列。 @param {{totalSamples: number, samplesPerColumn?: number}} o */
export function createPeakCache(o) {
  const spc = o.samplesPerColumn ?? 256;
  need(Number.isSafeInteger(spc) && spc > 0, 'samplesPerColumn は正の整数');
  const columns = Math.ceil(o.totalSamples / spc);
  // 列の境目を samplesPerColumn ごとにするため、全体を列の数の倍数とみなす
  const w = createWaveform({ totalSamples: columns * spc, columns });
  return { push: w.push, result: () => ({ ...w.result(), totalSamples: o.totalSamples, samplesPerColumn: spc }) };
}

/**
 * createPeakCache の結果から、[startSample, endSample) を count 列にする。1 列に重なる元の列をまとめる（細かさは元の列まで）。
 * @param {{min: Float32Array, max: Float32Array, rms: Float32Array, samplesPerColumn: number}} cache
 */
export function sliceColumns(cache, startSample, endSample, count) {
  need(startSample >= 0 && endSample > startSample && Number.isSafeInteger(count) && count > 0, 'sliceColumns の範囲が違う');
  const min = new Float32Array(count), max = new Float32Array(count), rms = new Float32Array(count);
  const step = (endSample - startSample) / count, spc = cache.samplesPerColumn;
  for (let i = 0; i < count; i++) {
    const a = Math.floor((startSample + i * step) / spc), b = Math.max(a + 1, Math.ceil((startSample + (i + 1) * step) / spc));
    let sum = 0, n = 0;
    for (let k = a; k < Math.min(b, cache.min.length); k++) {
      min[i] = Math.min(min[i], cache.min[k]); max[i] = Math.max(max[i], cache.max[k]); sum += cache.rms[k] ** 2; n++;
    }
    rms[i] = n ? Math.sqrt(sum / n) : 0;
  }
  return { min, max, rms };
}
