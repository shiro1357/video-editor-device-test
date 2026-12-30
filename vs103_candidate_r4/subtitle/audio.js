// 動画の音の一部を、聞き取り用の 16,000 Hz・モノラルにする。
import { loadMediabunny, openSource } from '../playback/index.js';

export const RATE = 16000;

/** まとめて平均して、間隔をそろえる。 @param {Float32Array} a @param {number} from 元の速さ */
export function resample(a, from) {
  if (from === RATE) return a;
  const out = new Float32Array(Math.floor(a.length * RATE / from)), step = from / RATE;
  for (let i = 0; i < out.length; i++) {
    const s = i * step, e = Math.min(a.length, s + Math.max(1, step));
    let sum = 0, n = 0;
    for (let k = Math.floor(s); k < e; k++) { sum += a[k]; n++; }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

/** @param {Blob} file @param {number} fromUs @param {number} toUs 元の動画の中の時刻 @returns {Promise<Float32Array|null>} 音が無ければ null */
export async function readSpeech(file, fromUs, toUs) {
  const { input, audio } = await openSource(await loadMediabunny(), file, { needSinks: true });
  try {
    if (!audio) return null;
    const source = /** @type {any} */ (audio), start = (source.originUs + fromUs) / 1e6, end = (source.originUs + toUs) / 1e6;
    /** @type {Float32Array|null} */ let data = null;
    let rate = 0;
    for await (const { buffer, timestamp } of source.sink.buffers(start, end)) {
      if (!data) { rate = buffer.sampleRate; data = new Float32Array(Math.ceil((end - start) * rate)); }
      const at = Math.round((timestamp - start) * rate), channels = buffer.numberOfChannels;
      for (let c = 0; c < channels; c++) {
        const from = buffer.getChannelData(c);
        for (let i = Math.max(0, -at); i < from.length && at + i < data.length; i++) data[at + i] += from[i] / channels;
      }
    }
    return data ? resample(data, rate) : null;
  } finally { input.dispose(); }
}
