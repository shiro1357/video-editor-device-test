// ストリーム対応の SHA-256（FIPS 180-4）。update(bytes) を何度でも呼べて、digest() で 'sha256:<小文字64桁>' を返す。
// Web Crypto の digest は一括でしか計算できず、動画を丸ごとメモリーに載せることになるため、自前で実装している。
// 外部ライブラリは使わない。正しさは tests/step-c/media-store/sha256.test.mjs で、既知の値と Node の crypto との照合で確かめる。

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

/** @returns {{update: (bytes: Uint8Array) => void, digest: () => string, bytesHashed: () => number}} */
export function createSha256() {
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const tail = new Uint8Array(64); // 64 バイトに満たない端数
  let tailLen = 0;
  let total = 0; // 入れたバイト数（2^53 未満）
  /** @type {string|null} */
  let result = null;

  /** @param {Uint8Array} b @param {number} off */
  function block(b, off) {
    for (let i = 0; i < 16; i++) { const j = off + i * 4; W[i] = (b[j] << 24) | (b[j + 1] << 16) | (b[j + 2] << 8) | b[j + 3]; }
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15], y = W[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = H[0] | 0, bb = H[1] | 0, c = H[2] | 0, d = H[3] | 0, e = H[4] | 0, f = H[5] | 0, g = H[6] | 0, h = H[7] | 0;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & bb) ^ (a & c) ^ (bb & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + bb) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }

  return {
    /** @param {Uint8Array} bytes */
    update(bytes) {
      if (result !== null) throw new Error('digest() のあとは update() できない');
      if (!(bytes instanceof Uint8Array)) throw new TypeError('Uint8Array を渡す');
      let i = 0;
      const n = bytes.length;
      total += n;
      if (tailLen > 0) { // 前回の端数を埋める
        const take = Math.min(64 - tailLen, n);
        tail.set(bytes.subarray(0, take), tailLen);
        tailLen += take; i = take;
        if (tailLen < 64) return;
        block(tail, 0); tailLen = 0;
      }
      for (; i + 64 <= n; i += 64) block(bytes, i); // 入力から直接（コピーしない）
      if (i < n) { tail.set(bytes.subarray(i), 0); tailLen = n - i; }
    },
    digest() {
      if (result !== null) return result;
      const bitsHi = Math.floor(total / 0x20000000);
      const bitsLo = ((total % 0x20000000) * 8) >>> 0;
      const padLen = (tailLen < 56 ? 56 : 120) - tailLen;
      const pad = new Uint8Array(padLen + 8);
      pad[0] = 0x80;
      const dv = new DataView(pad.buffer);
      dv.setUint32(padLen, bitsHi); dv.setUint32(padLen + 4, bitsLo);
      const keep = total; // 詰め物は長さに数えない
      this.update(pad);
      total = keep;
      let hex = '';
      for (let i = 0; i < 8; i++) hex += (H[i] >>> 0).toString(16).padStart(8, '0');
      result = 'sha256:' + hex;
      return result;
    },
    bytesHashed: () => total
  };
}
