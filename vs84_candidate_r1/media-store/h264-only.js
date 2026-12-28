// ファイルの目次（moov）だけを読んで、「映像が H.264（avc1〜avc4）の 1 本だけ」と確かめる（点検 3 回目の中-2）。
// Windows と OS が分からない端末で、<video> に渡してよいかを決めるのに使う。確かめられないものは、通さない。解読器は使わない。
// app/media-store/ はほかの部品を import しない決まりなので、ここで読む。

/** これより大きい目次は読まない（実験的な初期値）。 */
const MAX_MOOV_BYTES = 64 * 1024 * 1024;
/** 映像でないと分かっているトラックの種類。ここに無い種類があれば、通さない。 */
const OTHER_HANDLERS = new Set(['soun', 'meta', 'mdta', 'tmcd', 'text', 'sbtl', 'subt', 'clcp', 'hint', 'camm', 'data']);
/** 映像でないトラックにあってはいけない、映像の形式の名前（種類が違う箱でも、ブラウザーが映像として読むことがある）。 */
const VIDEO_TYPES = /^(avc|hvc|hev|hvt|lhv|dvh|dva|dav|vvc|vvi|vp0|av01|mp4v|encv|ap4|apc|s263|h263|jpeg|mjp)/;

const unknown = () => new Error('unknown');
/** @param {DataView} dv @param {number} o */
const type = (dv, o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
/** [start, end) の箱。大きさがおかしければ投げる。 @param {DataView} dv @param {number} start @param {number} end */
function boxes(dv, start, end) {
  const out = [];
  for (let o = start; o + 8 <= end;) {
    let size = dv.getUint32(o), hdr = 8;
    if (size === 1) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; } else if (size === 0) size = end - o;
    if (size < hdr || o + size > end) throw unknown();
    out.push({ type: type(dv, o + 4), start: o + hdr, end: o + size });
    o += size;
  }
  return out;
}

/**
 * @param {{size: number, slice: (start: number, end: number) => {arrayBuffer: () => Promise<ArrayBuffer>}}} file
 * @returns {Promise<'h264'|'other'|'unknown'>} other: 映像が H.264 の 1 本だけではない。unknown: 形式を読み取れない
 */
export async function h264Only(file) {
  try {
    /** @type {DataView|null} */ let moov = null;
    for (let o = 0, n = 0; o < file.size; n++) {
      if (n > 10000 || file.size - o < 8) return 'unknown';
      const h = new DataView(await file.slice(o, Math.min(o + 16, file.size)).arrayBuffer());
      const t = type(h, 4);
      let size = h.getUint32(0), hdr = 8;
      if (size === 1) { size = Number(h.getBigUint64(8)); hdr = 16; } else if (size === 0) size = file.size - o;
      if (size < hdr || o + size > file.size || (o === 0 && t !== 'ftyp') || t === 'moof') return 'unknown';
      if (t === 'moov') {
        if (moov || size > MAX_MOOV_BYTES) return 'unknown';
        moov = new DataView(await file.slice(o + hdr, o + size).arrayBuffer());
      }
      o += size;
    }
    if (!moov) return 'unknown';
    const dv = moov;
    /** @param {{start: number, end: number}} b @param {string} t */
    const only = (b, t) => { const found = boxes(dv, b.start, b.end).filter(c => c.type === t); if (found.length !== 1) throw unknown(); return found[0]; };
    const top = boxes(dv, 0, dv.byteLength);
    if (top.some(b => b.type === 'mvex')) return 'unknown';
    let videos = 0;
    for (const trak of top.filter(b => b.type === 'trak')) {
      const mdia = only(trak, 'mdia'), hdlr = only(mdia, 'hdlr');
      if (hdlr.end - hdlr.start < 12) return 'unknown';
      const handler = type(dv, hdlr.start + 8);
      if (handler !== 'vide' && !OTHER_HANDLERS.has(handler)) return 'unknown';
      const stsd = only(only(only(mdia, 'minf'), 'stbl'), 'stsd');
      const entries = boxes(dv, stsd.start + 8, stsd.end);
      if (entries.length !== dv.getUint32(stsd.start + 4)) return 'unknown';
      if (handler === 'vide') {
        videos++;
        if (entries.length !== 1 || !/^avc[1-4]$/.test(entries[0].type)) return 'other';
      } else if (entries.some(e => VIDEO_TYPES.test(e.type))) return 'other';
    }
    return videos === 1 ? 'h264' : 'other';
  } catch (_) { return 'unknown'; }
}
