// WAV の見出しから、長さと形を読む。長さは整数のマイクロ秒。

/** @param {ArrayBuffer} buffer @returns {{durationUs: number, sampleRate: number, channelCount: number}|null} */
export function parseWav(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12) return null;
  const v = new DataView(buffer);
  const tag = (/** @type {number} */ at) => String.fromCharCode(...new Uint8Array(buffer, at, 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let sampleRate = 0, channelCount = 0, block = 0;
  for (let at = 12; at + 8 <= buffer.byteLength;) {
    const size = v.getUint32(at + 4, true);
    if (tag(at) === 'fmt ' && at + 24 <= buffer.byteLength) {
      channelCount = v.getUint16(at + 10, true); sampleRate = v.getUint32(at + 12, true); block = v.getUint16(at + 20, true);
    }
    if (tag(at) === 'data') {
      if (!sampleRate || !channelCount || !block) return null;
      const frames = Math.floor(Math.min(size, buffer.byteLength - at - 8) / block);
      return frames ? { durationUs: Math.round(frames * 1e6 / sampleRate), sampleRate, channelCount } : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}
