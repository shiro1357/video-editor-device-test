// ②の 2: コンプレッサーとリミッター。左右は同じ倍率にする（音の位置が動かないように）。数値の既定は「実験的な初期値」。
import { checkFormat, finite, frames, inRange, sampleProcessor, silence } from './stream.js';
import { dbToGain, gainToDb } from './gain.js';

/** 時定数 → 1 サンプルごとの係数。 @param {number} ms @param {number} sampleRate */
const coefficient = (ms, sampleRate) => (ms <= 0 ? 0 : Math.exp(-1 / (ms * sampleRate / 1000)));

/** @param {{sampleRate: number, channels: number, thresholdDb?: number, ratio?: number, kneeDb?: number, attackMs?: number, releaseMs?: number, makeupDb?: number}} o */
export function createCompressor(o) {
  checkFormat(o.sampleRate, o.channels);
  const threshold = inRange(o.thresholdDb ?? -18, 'thresholdDb', -80, 0), ratio = inRange(o.ratio ?? 4, 'ratio', 1, 100);
  const knee = inRange(o.kneeDb ?? 6, 'kneeDb', 0, 40), makeup = inRange(o.makeupDb ?? 0, 'makeupDb', -24, 24);
  const attackMs = inRange(o.attackMs ?? 10, 'attackMs', 0, 1000), releaseMs = inRange(o.releaseMs ?? 150, 'releaseMs', 1, 5000);
  const attack = coefficient(attackMs, o.sampleRate), release = coefficient(releaseMs, o.sampleRate);
  let reduction = 0; // 下げている量（dB、0 以上）
  return sampleProcessor(o.channels, (input, out, n) => {
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (let c = 0; c < o.channels; c++) peak = Math.max(peak, Math.abs(finite(input[c][i])));
      const over = peak > 0 ? gainToDb(peak) - threshold : -Infinity;
      const excess = 2 * over >= knee ? over : 2 * over <= -knee ? 0 : (over + knee / 2) ** 2 / (2 * knee);
      const want = excess * (1 - 1 / ratio), a = want > reduction ? attack : release;
      reduction = want + (reduction - want) * a;
      const g = dbToGain(makeup - reduction);
      for (let c = 0; c < o.channels; c++) out[c][i] = finite(input[c][i]) * g;
    }
  }, { prerollSamples: Math.round((attackMs + releaseMs) * o.sampleRate / 1000) });
}

/**
 * リミッター: 出力の絶対値を ceilingDb より上にしない。先読み（lookaheadMs）の分だけ、手前からなめらかに下げる。
 * 出力は入力と同じ位置・同じ長さ（先読みの分は、process では後から出て、flush で残りが出る）。
 * @param {{sampleRate: number, channels: number, ceilingDb?: number, lookaheadMs?: number, releaseMs?: number}} o
 */
export function createLimiter(o) {
  checkFormat(o.sampleRate, o.channels);
  const ceiling = dbToGain(inRange(o.ceilingDb ?? -1, 'ceilingDb', -40, 0));
  const releaseMs = inRange(o.releaseMs ?? 80, 'releaseMs', 1, 5000), release = coefficient(releaseMs, o.sampleRate);
  const L = Math.round(inRange(o.lookaheadMs ?? 5, 'lookaheadMs', 0, 100) * o.sampleRate / 1000), W = L + 1;
  const delay = silence(o.channels, W), box = new Float64Array(W).fill(1);
  // 直近 W 個の「必要な倍率」の最小を出す待ち行列（値は小さい順に増える）
  const qv = new Float64Array(W), qi = new Float64Array(W);
  let head = 0, size = 0, pos = 0, boxSum = W, gain = 1, given = 0;
  /** 1 サンプル入れる。出せるようになったら true（out の j 番へ）。 @param {readonly Float32Array[]|null} input @param {number} i @param {Float32Array[]} out @param {number} j */
  function push(input, i, out, j) {
    const w = pos % W;
    let peak = 0;
    for (let c = 0; c < o.channels; c++) { const v = input ? finite(input[c][i]) : 0; delay[c][w] = v; peak = Math.max(peak, Math.abs(v)); }
    const need = peak > ceiling ? ceiling / peak : 1;
    if (size && qi[head] <= pos - W) { head = (head + 1) % W; size--; }
    while (size && qv[(head + size - 1) % W] >= need) size--;
    qv[(head + size) % W] = need; qi[(head + size) % W] = pos; size++;
    boxSum += qv[head] - box[w];
    box[w] = qv[head];
    pos++;
    if (w === L) { boxSum = 0; for (let k = 0; k < W; k++) boxSum += box[k]; } // 足し引きの誤差を積み重ねない
    if (pos <= L) return false;
    const smooth = boxSum / W, back = 1 - (1 - gain) * release;
    gain = Math.min(smooth, back);
    const r = pos % W; // L サンプル前の音
    for (let c = 0; c < o.channels; c++) out[c][j] = Math.max(-ceiling, Math.min(ceiling, delay[c][r] * gain));
    return true;
  }
  return {
    channels: o.channels, tailSamples: 0, prerollSamples: L + Math.round(releaseMs * o.sampleRate / 1000),
    process(/** @type {readonly Float32Array[]} */ input) {
      const n = frames(input, o.channels), out = silence(o.channels, Math.max(0, n - Math.max(0, L - given)));
      let j = 0;
      for (let i = 0; i < n; i++) if (push(input, i, out, j)) j++;
      given += n;
      return out;
    },
    flush() {
      const out = silence(o.channels, Math.min(L, given));
      for (let j = 0; j < out[0].length;) if (push(null, 0, out, j)) j++;
      given = 0;
      return out;
    }
  };
}
