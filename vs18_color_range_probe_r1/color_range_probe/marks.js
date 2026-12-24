// 出来た MP4 に書かれた「色の印」を、2 か所（入れ物の colr と、映像の SPS）から別々に読む。番号は H.273 のまま。

/** @param {DataView} v @param {number} from @param {number} to */
function* boxes(v, from, to) {
  for (let p = from; p + 8 <= to;) {
    let size = v.getUint32(p), head = 8;
    if (size === 1) { if (p + 16 > to) return; size = v.getUint32(p + 8) * 4294967296 + v.getUint32(p + 12); head = 16; }
    if (size === 0) size = to - p;
    if (size < head || p + size > to) return;
    yield { type: String.fromCharCode(v.getUint8(p + 4), v.getUint8(p + 5), v.getUint8(p + 6), v.getUint8(p + 7)), from: p + head, to: p + size };
    p += size;
  }
}
/** SPS の色の記述。書かれていなければ null。 @param {Uint8Array} nal 先頭の 1 バイト（種類）から */
export function readSps(nal) {
  /** @type {number[]} */ const b = [];
  for (let i = 1, zeros = 0; i < nal.length; i++) { if (zeros >= 2 && nal[i] === 3) { zeros = 0; continue; } b.push(nal[i]); zeros = nal[i] === 0 ? zeros + 1 : 0; }
  let at = 0;
  const bit = () => { if (at >= b.length * 8) throw new Error('SPS が途中で終わっている'); const x = b[at >> 3] >> (7 - (at & 7)) & 1; at++; return x; };
  const u = (/** @type {number} */ n) => { let x = 0; while (n--) x = x * 2 + bit(); return x; };
  const ue = () => { let n = 0; while (!bit()) if (++n > 31) throw new Error('SPS を読めない'); return 2 ** n - 1 + u(n); };
  const se = () => { const k = ue(); return k % 2 ? (k + 1) / 2 : -k / 2; };
  const profile = u(8); u(16); ue();
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
    const chroma = ue(); if (chroma === 3) bit();
    ue(); ue(); bit();
    if (bit()) for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) if (bit()) for (let j = 0, last = 8, next = 8; j < (i < 6 ? 16 : 64); j++) { if (next) next = (last + se() + 256) % 256; if (next) last = next; }
  }
  ue(); const poc = ue();
  if (poc === 0) ue(); else if (poc === 1) { bit(); se(); se(); for (let n = ue(); n > 0; n--) se(); }
  ue(); bit(); ue(); ue(); if (!bit()) bit(); bit();
  if (bit()) { ue(); ue(); ue(); ue(); }
  if (!bit()) return null;
  if (bit() && u(8) === 255) u(32);
  if (bit()) bit();
  if (!bit()) return null;
  u(3); const fullRange = bit() === 1;
  return bit() ? { primaries: u(8), transfer: u(8), matrix: u(8), fullRange } : { primaries: null, transfer: null, matrix: null, fullRange };
}
/** @param {ArrayBuffer} buffer MP4 全体 @returns {{colr: any, sps: any}} 書かれていないものは null。SPS を読めないときは {error} */
export function readMarks(buffer) {
  const v = new DataView(buffer), find = (/** @type {number} */ from, /** @type {number} */ to, /** @type {string} */ type) => { for (const b of boxes(v, from, to)) if (b.type === type) return b; return null; };
  let at = { from: 0, to: v.byteLength };
  for (const t of ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd']) { const b = find(at.from, at.to, t); if (!b) throw new Error('MP4 に ' + t + ' が無い'); at = b; }
  const entry = find(at.from + 8, at.to, 'avc1');
  if (!entry) throw new Error('H.264 の記述が無い');
  const colr = find(entry.from + 78, entry.to, 'colr'), avcC = find(entry.from + 78, entry.to, 'avcC'), out = { colr: /** @type {any} */ (null), sps: /** @type {any} */ (null) };
  if (colr && String.fromCharCode(...new Uint8Array(buffer, colr.from, 4)) === 'nclx') out.colr = { primaries: v.getUint16(colr.from + 4), transfer: v.getUint16(colr.from + 6), matrix: v.getUint16(colr.from + 8), fullRange: v.getUint8(colr.from + 10) >= 128 };
  try {
    if (!avcC || !(v.getUint8(avcC.from + 5) & 31)) throw new Error('SPS が無い');
    out.sps = readSps(new Uint8Array(buffer, avcC.from + 8, v.getUint16(avcC.from + 6)));
  } catch (e) { out.sps = { error: String(/** @type {any} */ (e).message) }; }
  return out;
}
const NAMES = /** @type {Record<string, Record<number, string>>} */ ({ primaries: { 1: 'BT.709' }, transfer: { 1: 'BT.709', 6: 'BT.601', 13: 'sRGB' }, matrix: { 1: 'BT.709', 5: 'BT.601', 6: 'BT.601' } });
/** 画面に出す文。 @param {any} m */
export function describeMark(m) {
  if (!m) return '書かれていない';
  if (m.error) return '読めない（' + m.error + '）';
  const n = (/** @type {string} */ k) => (m[k] === null ? '書かれていない' : NAMES[k][m[k]] || m[k] + ' 番');
  return (m.fullRange ? 'フルレンジ' : '限定レンジ') + '・カーブ ' + n('transfer') + '・色の範囲 ' + n('primaries') + '・式 ' + n('matrix');
}
