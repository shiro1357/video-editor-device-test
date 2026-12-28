// フォントのファイルの種類（先頭の 4 バイト）と、中の名前を読む。純粋な関数。拡張子や MIME では判断しない。
// 名前は TTF・OTF・WOFF だけ読む。WOFF2 は全体が Brotli で圧縮されていて、ブラウザーに確実に戻す手段が無いので読まない（呼ぶ側はファイル名を使う）。

/** @param {Uint8Array} bytes @returns {'ttf'|'otf'|'woff'|'woff2'|null} ttc（複数の字体をまとめたもの）などは null */
export function sniffFont(bytes) {
  if (bytes.length < 12) return null;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === '\x00\x01\x00\x00' || tag === 'true') return 'ttf';
  if (tag === 'OTTO') return 'otf';
  if (tag === 'wOFF') return 'woff';
  if (tag === 'wOF2') return 'woff2';
  return null;
}

/** WOFF の圧縮（zlib の形）を戻す。 @param {Uint8Array} data */
async function inflate(data) {
  const stream = new Blob([/** @type {BlobPart} */ (data)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** name テーブルの中身を返す。無ければ null。 @param {Uint8Array} bytes @param {'ttf'|'otf'|'woff'} format */
async function nameTable(bytes, format) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const woff = format === 'woff';
  const count = v.getUint16(woff ? 12 : 4);
  for (let i = 0; i < count; i++) {
    const at = woff ? 44 + i * 20 : 12 + i * 16;
    if (v.getUint32(at) !== 0x6e616d65) continue; // 'name'
    const offset = v.getUint32(at + (woff ? 4 : 8));
    const length = v.getUint32(at + (woff ? 8 : 12));
    const original = woff ? v.getUint32(at + 12) : length;
    if (offset + length > bytes.length || original > 1 << 20) return null;
    const data = bytes.subarray(offset, offset + length);
    return length < original ? inflate(data) : data;
  }
  return null;
}

/**
 * フォントが持つ表示用の名前（全体の名前 → 家族の名前の順。英語を先に選ぶ）。読めなければ null。
 * @param {Uint8Array} bytes @returns {Promise<string|null>}
 */
export async function readFontName(bytes) {
  const format = sniffFont(bytes);
  if (!format || format === 'woff2') return null;
  try {
    const t = await nameTable(bytes, format);
    if (!t) return null;
    const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
    const count = v.getUint16(2), base = v.getUint16(4);
    /** @type {{rank: number, text: string}[]} */
    const found = [];
    for (let i = 0; i < count; i++) {
      const at = 6 + i * 12;
      const platform = v.getUint16(at), language = v.getUint16(at + 4), id = v.getUint16(at + 6);
      if ((id !== 4 && id !== 1) || (platform !== 0 && platform !== 3)) continue; // Unicode と Windows の UTF-16 だけ
      const length = v.getUint16(at + 8), offset = base + v.getUint16(at + 10);
      if (offset + length > t.length) continue;
      const text = new TextDecoder('utf-16be').decode(t.subarray(offset, offset + length)).replace(/\p{Cc}/gu, '').trim();
      if (text) found.push({ rank: (id === 4 ? 0 : 2) + (language === 0x409 ? 0 : 1), text });
    }
    found.sort((a, b) => a.rank - b.rank);
    return found.length ? found[0].text : null;
  } catch (_) {
    return null; // 壊れた表は「名前が読めない」とする（読み込めるかは FontFace が決める）
  }
}
