// MD5（16 進）。ドライブが返す md5Checksum と比べて「自分の書いた中身か」を見分けるためだけに使う（安全のための用途ではない）。
// ブラウザーの crypto.subtle には MD5 が無いので、ここに書く。
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
const S = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];

/** @param {string|Uint8Array} input @returns {string} */
export function md5(input) {
  const src = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const bytes = new Uint8Array(((src.length + 8) >> 6 << 6) + 64), view = new DataView(bytes.buffer);
  bytes.set(src); bytes[src.length] = 0x80;
  view.setUint32(bytes.length - 8, (src.length * 8) >>> 0, true);
  view.setUint32(bytes.length - 4, Math.floor(src.length / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let at = 0; at < bytes.length; at += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(at + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      const r = i >> 4;
      const f = r === 0 ? (b & c) | (~b & d) : r === 1 ? (d & b) | (~d & c) : r === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = r === 0 ? i : r === 1 ? (5 * i + 1) % 16 : r === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const x = (a + f + K[i] + m[g]) | 0, s = S[r][i % 4];
      a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((v, i) => out.setInt32(i * 4, v, true));
  return [...new Uint8Array(out.buffer)].map(v => v.toString(16).padStart(2, '0')).join('');
}
