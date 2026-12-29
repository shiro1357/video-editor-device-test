// ④無音の区間を探す。区間は半開区間 [startSample, endSample)。
// - 短い窓（windowMs）ごとの大きさ（左右の大きい方の RMS）が thresholdDb より小さい所が、minSilenceMs 以上続いたら無音。
// - 前後の余白（padMs）: 音のある所の前後をこの長さだけ残すように、無音の区間を両側から縮める。音の最初・最後に接する側は縮めない。
// - 持つ記憶は、見つけた区間の一覧だけ（音の長さでは増えない）。
// 数値の既定は「実験的な初期値」。
import { checkFormat, finite, frames, inRange } from './stream.js';
import { dbToGain } from './gain.js';

/** @param {{sampleRate: number, channels: number, thresholdDb?: number, minSilenceMs?: number, padMs?: number, windowMs?: number}} o */
export function createSilenceDetector(o) {
  checkFormat(o.sampleRate, o.channels);
  const threshold = dbToGain(inRange(o.thresholdDb ?? -40, 'thresholdDb', -100, 0)) ** 2;
  const samples = (/** @type {number} */ ms) => Math.round(ms * o.sampleRate / 1000);
  const W = Math.max(1, samples(inRange(o.windowMs ?? 10, 'windowMs', 1, 200)));
  const min = samples(inRange(o.minSilenceMs ?? 500, 'minSilenceMs', 0, 60000)), pad = samples(inRange(o.padMs ?? 100, 'padMs', 0, 10000));
  const sums = new Float64Array(o.channels);
  /** @type {{startSample: number, endSample: number}[]} */
  const found = [];
  let inWindow = 0, total = 0, quietFrom = -1;

  /** @param {number} end 無音の終わり @param {boolean} atEnd 音の最後に接している */
  function close(end, atEnd) {
    if (quietFrom >= 0 && end - quietFrom >= min) {
      const a = quietFrom + (quietFrom === 0 ? 0 : pad), b = end - (atEnd ? 0 : pad);
      if (b > a) found.push({ startSample: a, endSample: b });
    }
    quietFrom = -1;
  }
  function window() {
    const loud = sums.some(s => s / inWindow >= threshold), start = total - inWindow;
    if (loud) close(start, false); else if (quietFrom < 0) quietFrom = start;
    sums.fill(0); inWindow = 0;
  }
  return {
    push(/** @type {readonly Float32Array[]} */ input) {
      const n = frames(input, o.channels);
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < o.channels; c++) { const v = finite(input[c][i]); sums[c] += v * v; }
        inWindow++; total++;
        if (inWindow === W) window();
      }
    },
    /** 最後まで入れたら呼ぶ。 */
    finish() {
      if (inWindow) window();
      close(total, true);
      return found.slice();
    }
  };
}

/** 全部の音から一度に探す。 @param {readonly Float32Array[]} input @param {Omit<Parameters<typeof createSilenceDetector>[0], 'channels'>} o */
export function findSilence(input, o) {
  const d = createSilenceDetector({ ...o, channels: input.length });
  d.push(input);
  return d.finish();
}

/** サンプルの区間を整数マイクロ秒の半開区間にする（無音の内側に丸める）。 @param {{startSample: number, endSample: number}} r @param {number} sampleRate */
export function silenceRangeUs(r, sampleRate) {
  return { startUs: Math.ceil(r.startSample * 1e6 / sampleRate), endUs: Math.floor(r.endSample * 1e6 / sampleRate) };
}
