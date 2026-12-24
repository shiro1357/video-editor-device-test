// MP4／MOV の目次（moov）だけを読み、情報を取り出す。映像・音の本体は読まない。解読器は使わない。
// 返すのは決まった項目だけ（撮影場所・日時・機種などのメタデータには触らない）。
import { round, summarize } from './core.js';

const MAX_TOP_BOXES = 5000;
const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const MAX_FRAMES = 200000;

/** 4 文字の種別。ふつうの文字でなければ '?' にする。 */
const fourcc = (/** @type {DataView} */ d, /** @type {number} */ p) => Array.from({ length: 4 }, (_, i) => d.getUint8(p + i)).map(c => (c >= 32 && c < 127 ? String.fromCharCode(c) : '?')).join('');
const bad = m => Object.assign(new Error(m), { name: 'BoxError', code: 'BAD_BOX' });

/** [from, to) の中の箱を並べる。 @param {DataView} d @param {number} from @param {number} to */
function* boxes(d, from, to) {
  let p = from;
  while (p + 8 <= to) {
    let size = d.getUint32(p), head = 8;
    if (size === 0 && fourcc(d, p + 4) === '????') return; // QuickTime の終わりの印（4 バイトの 0）
    if (size === 1) { if (p + 16 > to) throw bad('箱の大きさが途中で切れている'); size = Number(d.getBigUint64(p + 8)); head = 16; } else if (size === 0) size = to - p;
    if (size < head || p + size > to) throw bad('箱の大きさが範囲外');
    yield { type: fourcc(d, p + 4), body: p + head, end: p + size };
    p += size;
  }
}
const child = (d, b, type, skip = 0) => { for (const c of boxes(d, b.body + skip, b.end)) if (c.type === type) return c; return null; };
const path = (d, b, ...types) => types.reduce((x, t) => (x ? child(d, x, t) : null), b);
const signed64 = (d, p) => Number(d.getBigInt64(p));

/** 表（項目の数＋同じ大きさの項目）。 */
function table(d, b, width, read) {
  const n = d.getUint32(b.body + 4);
  if (b.body + 8 + n * width > b.end) throw bad(b.type + ' の項目数が箱に収まらない');
  return Array.from({ length: n }, (_, i) => read(b.body + 8 + i * width));
}

function rotationOf(d, tkhd) {
  const p = tkhd.body + (d.getUint8(tkhd.body) === 1 ? 52 : 40), m = [0, 4, 12, 16].map(o => d.getInt32(p + o) / 65536);
  const known = { '1,0,0,1': 0, '0,1,-1,0': 90, '-1,0,0,-1': 180, '0,-1,1,0': 270 };
  return { matrix: m.map(x => round(x)), degrees: known[m.join()] ?? null };
}

/** サンプル記述（stsd）の 1 項目。 */
function sampleEntry(d, e, isVideo) {
  /** @type {any} */ const r = { type: e.type };
  if (!isVideo) return r;
  Object.assign(r, { width: d.getUint16(e.body + 24), height: d.getUint16(e.body + 26), colr: null, hvcC: null, dolbyVision: null, boxes: [] });
  for (const c of boxes(d, e.body + 78, e.end)) {
    r.boxes.push(c.type);
    const u8 = o => d.getUint8(c.body + o), u16 = o => d.getUint16(c.body + o), has = n => c.end - c.body >= n;
    if (c.type === 'colr' && has(10)) {
      const kind = fourcc(d, c.body), numbers = kind === 'nclx' || kind === 'nclc';
      if (numbers || !r.colr) r.colr = { type: kind, primaries: numbers ? u16(4) : null, transfer: numbers ? u16(6) : null, matrix: numbers ? u16(8) : null, fullRange: kind === 'nclx' && has(11) ? (u8(10) >> 7) === 1 : null };
    } else if (c.type === 'hvcC' && has(19)) r.hvcC = { profileIdc: u8(1) & 31, tier: (u8(1) >> 5) & 1, levelIdc: u8(12), chromaFormat: u8(16) & 3, bitDepthLuma: 8 + (u8(17) & 7), bitDepthChroma: 8 + (u8(18) & 7) };
    else if (/^dv[cvw]C$/.test(c.type) && has(5)) r.dolbyVision = { profile: u8(2) >> 1, level: ((u8(2) & 1) << 5) | (u8(3) >> 3), baseLayerCompatibility: u8(4) >> 4 };
  }
  return r;
}

/**
 * コマの速さと間隔のばらつき（見せる順の時刻から）。
 * @param {{timescale: number, stts: [number, number][], ctts: [number, number][]|null, stss: number[]|null}} t stts・ctts は [個数, 値]
 */
export function frameTiming(t) {
  const total = t.stts.reduce((s, [n]) => s + n, 0), n = Math.min(total, MAX_FRAMES);
  if (!n || !(t.timescale > 0)) return { frameCount: total, averageFps: null, uniform: null, intervals: null, keyframes: null };
  const pts = new Float64Array(n), dts = new Float64Array(n);
  let i = 0, at = 0;
  for (const [count, delta] of t.stts) for (let k = 0; k < count && i < n; k++) { dts[i] = at; pts[i++] = at; at += delta; }
  i = 0; // ここから at は、数えた最後のコマの終わり
  for (const [count, offset] of t.ctts || []) for (let k = 0; k < count && i < n; k++) pts[i++] += offset;
  let reordered = false;
  for (let k = 1; k < n; k++) if (pts[k] < pts[k - 1]) reordered = true;
  const sorted = Float64Array.from(pts).sort(), gaps = new Map();
  let least = Infinity, most = 0;
  for (let k = 1; k < n; k++) { const g = sorted[k] - sorted[k - 1]; gaps.set(g, (gaps.get(g) || 0) + 1); least = Math.min(least, g); most = Math.max(most, g); }
  const ms = g => round(g / t.timescale * 1000), list = [...gaps].sort((a, b) => b[1] - a[1]), all = [];
  for (const [g, c] of gaps) for (let k = 0; k < c; k++) all.push(g / t.timescale * 1000);
  const keys = t.stss ? t.stss.filter(k => k >= 1 && k <= n).map(k => dts[k - 1] / t.timescale) : null;
  const span = sorted[n - 1] - sorted[0];
  return {
    frameCount: total, countedFrames: n,
    averageFps: span > 0 ? round((n - 1) * t.timescale / span) : null,
    uniform: n > 1 ? gaps.size === 1 : null,
    // 時刻の刻みの丸めだけの違い（1 刻み以内）は「ほぼ一定」
    nearlyUniform: n > 1 ? most - least <= 1 : null,
    intervals: n > 1 ? { unit: 'ms', min: ms(least), ...summarize(all), distinct: gaps.size, most: list.slice(0, 8).map(([g, c]) => ({ ms: ms(g), count: c })) } : null,
    reordered,
    keyframes: keys ? { all: false, count: keys.length, maxGapSec: keys.length ? round(keys.reduce((m, k, j) => Math.max(m, (j + 1 < keys.length ? keys[j + 1] : at / t.timescale) - k), 0)) : null } : { all: true, count: total, maxGapSec: null }
  };
}

function editList(d, trak, movieTimescale) {
  const b = path(d, trak, 'edts', 'elst');
  if (!b) return { present: false, count: 0, entries: [] };
  const v1 = d.getUint8(b.body) === 1;
  const list = table(d, b, v1 ? 20 : 12, p => (v1
    ? { durationSec: round(Number(d.getBigUint64(p)) / movieTimescale), mediaTime: signed64(d, p + 8), rate: d.getInt32(p + 16) / 65536 }
    : { durationSec: round(d.getUint32(p) / movieTimescale), mediaTime: d.getInt32(p + 4), rate: d.getInt32(p + 8) / 65536 }));
  return { present: true, count: list.length, entries: list.slice(0, 10) };
}

function readTrack(d, trak, movieTimescale) {
  const tkhd = child(d, trak, 'tkhd'), mdia = child(d, trak, 'mdia'), mdhd = mdia && child(d, mdia, 'mdhd'), hdlr = mdia && child(d, mdia, 'hdlr'), stbl = mdia && path(d, mdia, 'minf', 'stbl');
  if (!tkhd || !mdhd || !hdlr || !stbl) return null;
  const handler = fourcc(d, hdlr.body + 8), v1 = d.getUint8(mdhd.body) === 1, timescale = d.getUint32(mdhd.body + (v1 ? 20 : 12));
  const id = d.getUint32(tkhd.body + (d.getUint8(tkhd.body) === 1 ? 20 : 12)), stsd = child(d, stbl, 'stsd');
  /** @type {any} */ const r = { id, handler, timescale, editList: editList(d, trak, movieTimescale), sampleEntries: [] };
  if (stsd && (handler === 'vide' || handler === 'soun')) for (const e of boxes(d, stsd.body + 8, stsd.end)) r.sampleEntries.push(sampleEntry(d, e, handler === 'vide'));
  if (handler === 'vide') {
    r.rotation = rotationOf(d, tkhd);
    const stts = child(d, stbl, 'stts'), ctts = child(d, stbl, 'ctts'), stss = child(d, stbl, 'stss');
    r.timing = frameTiming({
      timescale, stts: stts ? table(d, stts, 8, p => /** @type {[number, number]} */ ([d.getUint32(p), d.getUint32(p + 4)])) : [],
      ctts: ctts ? table(d, ctts, 8, p => /** @type {[number, number]} */ ([d.getUint32(p), d.getInt32(p + 4)])) : null,
      stss: stss ? table(d, stss, 4, p => d.getUint32(p)) : null
    });
  }
  return r;
}

/** 入れ物の種類（ftyp から。拡張子は見ない）。 @param {string|null} brand */
export function containerKind(brand) {
  if (brand === null || brand === 'qt  ') return 'mov'; // ftyp の無い古い QuickTime も MOV
  return /^(?:isom|iso[2-9a-c]|mp4[12]|avc1|M4V |M4VH|M4VP|MSNV|hvc1|dash|3gp.)$/.test(brand) ? 'mp4' : 'other';
}

/**
 * ファイルの目次を読む。MP4／MOV でなければ container.kind が 'not-isobmff'。
 * @param {Blob} file
 */
export async function readBoxes(file) {
  const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  let p = 0, count = 0, brand = null, brands = [], moov = null, mdatAt = null, ftyp = false, fragmented = false;
  while (p + 8 <= file.size && count++ < MAX_TOP_BOXES) {
    const d = await view(p, Math.min(file.size, p + 16)), type = fourcc(d, 4);
    let size = d.getUint32(0);
    if (size === 1 && d.byteLength >= 16) size = Number(d.getBigUint64(8)); else if (size === 0) size = file.size - p;
    if (count === 1 && !['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(type)) break;
    if (size < 8 || p + size > file.size) break;
    if (type === 'ftyp' && size <= 4096) {
      const f = await view(p, p + size);
      ftyp = true; if (f.byteLength >= 12) brand = fourcc(f, 8);
      for (let o = 16; o + 4 <= f.byteLength; o += 4) brands.push(fourcc(f, o));
    } else if (type === 'moov' && !moov) moov = { at: p, size };
    else if (type === 'mdat' && mdatAt === null) mdatAt = p;
    else if (type === 'moof') fragmented = true;
    if (moov && (mdatAt !== null || fragmented)) break;
    p += size;
  }
  if (!moov) return { container: { kind: ftyp ? containerKind(brand) : 'not-isobmff', majorBrand: brand, compatibleBrands: brands.slice(0, 20), moovBytes: null, moovFirst: null, fragmented }, tracks: [] };
  const container = { kind: containerKind(brand), majorBrand: brand, compatibleBrands: brands.slice(0, 20), moovBytes: moov.size, moovFirst: mdatAt === null || moov.at < mdatAt, fragmented };
  if (moov.size > MAX_MOOV_BYTES) throw bad('目次が大きすぎる');
  const d = await view(moov.at, moov.at + moov.size), root = [...boxes(d, 0, d.byteLength)][0], mvhd = child(d, root, 'mvhd');
  if (!mvhd) throw bad('mvhd が無い');
  if (child(d, root, 'mvex')) container.fragmented = true;
  const movieTimescale = d.getUint32(mvhd.body + (d.getUint8(mvhd.body) === 1 ? 20 : 12)), tracks = [];
  for (const b of boxes(d, root.body, root.end)) if (b.type === 'trak') { const t = readTrack(d, b, movieTimescale); if (t) tracks.push(t); }
  return { container, tracks };
}
