// ⑤音量メーターの値。画面は作らない。
import { checkFormat, frames, inRange } from '../../audio/stream.js';
import { gainToDb } from '../../audio/gain.js';

/**
 * かたまり 1 つの、チャンネルごとの大きさ。
 * @param {readonly Float32Array[]} input @param {number} [from] @param {number} [to]
 * @returns {{peak: number, rms: number, peakDb: number, rmsDb: number, clipped: number}[]} clipped: ±1 を超えたサンプル数
 */
export function measureLevels(input, from = 0, to = input[0].length) {
  return input.map(d => {
    let peak = 0, sum = 0, clipped = 0;
    const a = Math.max(0, from), b = Math.min(d.length, to);
    for (let i = a; i < b; i++) {
      const v = d[i] - d[i] === 0 ? Math.abs(d[i]) : 0;
      if (v > peak) peak = v;
      if (v > 1) clipped++;
      sum += v * v;
    }
    const rms = b > a ? Math.sqrt(sum / (b - a)) : 0;
    return { peak, rms, peakDb: gainToDb(peak), rmsDb: gainToDb(rms), clipped };
  });
}

/**
 * 針の動き（ピークの保持と下がり方）。画面を描き直すたびに、その間に鳴った音を push する。既定は「実験的な初期値」。
 * @param {{sampleRate: number, channels: number, holdMs?: number, decayDbPerSec?: number, floorDb?: number}} o
 */
export function createMeter(o) {
  checkFormat(o.sampleRate, o.channels);
  const hold = inRange(o.holdMs ?? 1500, 'holdMs', 0, 10000) / 1000, decay = inRange(o.decayDbPerSec ?? 20, 'decayDbPerSec', 1, 1000);
  const floor = inRange(o.floorDb ?? -60, 'floorDb', -120, -1);
  const state = Array.from({ length: o.channels }, () => ({ levelDb: floor, holdDb: floor, age: 0, clipped: false }));
  return {
    /** @returns {{levelDb: number, rmsDb: number, holdDb: number, clipped: boolean}[]} levelDb: ピーク（下がり方つき） */
    push(/** @type {readonly Float32Array[]} */ input) {
      const sec = frames(input, o.channels) / o.sampleRate;
      return measureLevels(input).map((m, c) => {
        const s = state[c], peak = Math.max(floor, m.peakDb);
        s.levelDb = Math.max(floor, peak, s.levelDb - decay * sec);
        s.age += sec;
        if (peak >= s.holdDb) { s.holdDb = peak; s.age = 0; }
        else if (s.age > hold) s.holdDb = Math.max(s.levelDb, s.holdDb - decay * Math.min(sec, s.age - hold));
        if (m.clipped) s.clipped = true;
        return { levelDb: s.levelDb, rmsDb: Math.max(floor, m.rmsDb), holdDb: s.holdDb, clipped: s.clipped };
      });
    },
    reset() { for (const s of state) Object.assign(s, { levelDb: floor, holdDb: floor, age: 0, clipped: false }); }
  };
}
