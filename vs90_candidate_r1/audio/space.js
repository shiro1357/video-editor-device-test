// ②の 3: エコー（くり返し）とリバーブ（響き）。出力の長さは入力と同じ。flush({tail: true}) で響きの残りも出せる。
// リバーブの作りは、公開されている Freeverb の方式（並列のくし形 8 本＋直列の全域通過 4 本）を、この場で書いたもの。数値は「実験的な初期値」。
import { checkFormat, finite, inRange, sampleProcessor } from './stream.js';

/** @param {{sampleRate: number, channels: number, delayMs?: number, feedback?: number, mix?: number}} o */
export function createEcho(o) {
  checkFormat(o.sampleRate, o.channels);
  const delayMs = inRange(o.delayMs ?? 250, 'delayMs', 1, 2000), feedback = inRange(o.feedback ?? 0.4, 'feedback', 0, 0.95), mix = inRange(o.mix ?? 0.5, 'mix', 0, 1);
  const D = Math.max(1, Math.round(delayMs * o.sampleRate / 1000));
  const lines = Array.from({ length: o.channels }, () => new Float32Array(D));
  let at = 0;
  // 響きが −60 dB になるまでの回数（10 秒まで）
  const repeats = feedback > 0 ? Math.ceil(Math.log(0.001) / Math.log(feedback)) + 1 : 1;
  const tailSamples = mix ? Math.min(D * repeats, o.sampleRate * 10) : 0;
  return sampleProcessor(o.channels, (input, out, n) => {
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < o.channels; c++) {
        const x = finite(input[c][i]), y = lines[c][at];
        lines[c][at] = x + y * feedback;
        out[c][i] = x + y * mix;
      }
      if (++at === D) at = 0;
    }
  }, { tailSamples, prerollSamples: tailSamples });
}

// 44.1 kHz での長さ（サンプル）。右は STEREO_SPREAD だけ長くする
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], ALLPASSES = [556, 441, 341, 225], STEREO_SPREAD = 23;

/** @param {{sampleRate: number, channels: number, roomSize?: number, damping?: number, wet?: number, dry?: number}} o roomSize・damping・wet・dry は 0〜1 */
export function createReverb(o) {
  checkFormat(o.sampleRate, o.channels);
  const roomSize = inRange(o.roomSize ?? 0.5, 'roomSize', 0, 1), damping = inRange(o.damping ?? 0.5, 'damping', 0, 1) * 0.4;
  const wet = inRange(o.wet ?? 0.3, 'wet', 0, 1), dry = inRange(o.dry ?? 1, 'dry', 0, 1);
  const feedback = 0.7 + 0.28 * roomSize, scale = o.sampleRate / 44100;
  const line = (/** @type {number} */ n, /** @type {number} */ c) => ({ buffer: new Float64Array(Math.max(1, Math.round((n + c * STEREO_SPREAD) * scale))), at: 0, store: 0 });
  const sides = Array.from({ length: o.channels }, (_, c) => ({ combs: COMBS.map(n => line(n, c)), allpasses: ALLPASSES.map(n => line(n, c)) }));
  // 一番長いくし形が −60 dB になるまで（10 秒まで）
  const longest = Math.max(...sides[0].combs.map(l => l.buffer.length));
  const tailSamples = wet ? Math.min(Math.ceil(longest * Math.log(0.001) / Math.log(feedback)), o.sampleRate * 10) : 0;
  return sampleProcessor(o.channels, (input, out, n) => {
    for (let i = 0; i < n; i++) {
      let send = 0;
      for (let c = 0; c < o.channels; c++) send += finite(input[c][i]);
      send *= 0.03 / o.channels;
      for (let c = 0; c < o.channels; c++) {
        const { combs, allpasses } = sides[c];
        let sum = 0;
        for (const l of combs) {
          const y = l.buffer[l.at];
          l.store = y * (1 - damping) + l.store * damping;
          l.buffer[l.at] = send + l.store * feedback;
          if (++l.at === l.buffer.length) l.at = 0;
          sum += y;
        }
        for (const l of allpasses) {
          const y = l.buffer[l.at];
          l.buffer[l.at] = sum + y * 0.5;
          if (++l.at === l.buffer.length) l.at = 0;
          sum = y - sum;
        }
        out[c][i] = finite(input[c][i]) * dry + sum * wet * 3;
      }
    }
  }, { tailSamples, prerollSamples: tailSamples });
}
