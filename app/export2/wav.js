// WAV（16 ビットの整数 PCM）の組み立て。純粋な関数。
export const WAV_HEADER_BYTES = 44;
/** WAV の長さは 32 ビットで書く。これを超える音は作れない。 */
export const WAV_MAX_BYTES = 0xFFFFFFFF;

/** @param {number} samples チャンネルあたり @param {number} channels */
export const wavBytes = (samples, channels) => WAV_HEADER_BYTES + samples * channels * 2;

/** @param {number} samples @param {number} channels @param {number} sampleRate */
export function wavHeader(samples, channels, sampleRate) {
  const data = samples * channels * 2, out = new Uint8Array(WAV_HEADER_BYTES), v = new DataView(out.buffer);
  const tag = (/** @type {number} */ at, /** @type {string} */ s) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + data, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * channels * 2, true); v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, data, true);
  return out;
}

/** −1〜1 の実数（チャンネルごと）→ 交互に並べた 16 ビット（下の桁が先）。 @param {readonly Float32Array[]} channels */
export function pcm16(channels) {
  const n = channels[0].length, c = channels.length, out = new Uint8Array(n * c * 2), v = new DataView(out.buffer);
  for (let i = 0, at = 0; i < n; i++) for (let k = 0; k < c; k++, at += 2) {
    const x = Math.max(-1, Math.min(1, channels[k][i]));
    v.setInt16(at, Math.round(x < 0 ? x * 32768 : x * 32767), true);
  }
  return out;
}
