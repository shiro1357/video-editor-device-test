// MP4Box.js 2.6.0 から、時刻表づくりに必要な値だけを取り出す。
// 使う API（tools/README_media_index_probe.md で場所を確認済み）:
//   createFile(), MP4BoxBuffer.fromArrayBuffer(buf, fileStart), ISOFile#appendBuffer/flush/getInfo/getTrackById/getTrackSamplesInfo,
//   onReady/onError, Log.warn。ボックスは trak.mdia.mdhd / trak.edts.elst / stbl.stts / stsd.entries[] のプロパティ。
// 取り出した値は Number のまま返す。安全な整数かどうかと、直接読み取りとの照合は build-video-index.js が行う。

import * as MP4Box from '../vendor/mp4box-2.6.0/mp4box.all.mjs';
import { MediaIndexError } from './errors.js';

export const MP4BOX_VERSION = '2.6.0';
const CHUNK = 1 << 20;

/**
 * @typedef {{segment_duration: number, media_time: number, media_rate_integer: number, media_rate_fraction: number}} Mp4BoxElstEntry
 * @typedef {{colour_type: string, colour_primaries?: number, transfer_characteristics?: number, matrix_coefficients?: number, full_range_flag?: number, iccProfilePresent?: boolean}} Mp4BoxColr
 * @typedef {{number: number, dts: number, cts: number, duration: number, is_sync: boolean, timescale: number}} Mp4BoxSample
 * @typedef {{
 *   id: number, codec: string, width: number|null, height: number|null,
 *   sampleEntryTypes: string[], hasAvcC: boolean, spsList: Uint8Array[], colr: Mp4BoxColr[],
 *   mdhd: {timescale: number, duration: number, version: number},
 *   elst: {version: number, entries: Mp4BoxElstEntry[]}|null,
 *   stts: {sampleCounts: number[], sampleDeltas: number[]}|null,
 *   samples: Mp4BoxSample[]
 * }} Mp4BoxVideoTrack
 * @typedef {{isFragmented: boolean, movie: {timescale: number, duration: number}|null, trackCount: number,
 *   videoTrackIds: number[], video: Mp4BoxVideoTrack|null, warnings: string[]}} Mp4BoxResult
 */

/**
 * MP4Box.js で読む。映像トラックが1本のときだけ、その詳細を video に入れる。
 * @param {ArrayBuffer} buffer
 * @returns {Mp4BoxResult}
 */
export function readWithMp4Box(buffer) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const errors = [];
  const log = MP4Box.Log;
  const origWarn = log && log.warn;
  const origError = log && log.error;
  if (log) {
    log.warn = (mod, msg) => { if (warnings.length < 200) warnings.push(String(mod) + ': ' + String(msg)); };
    log.error = (mod, msg) => { if (errors.length < 200) errors.push(String(mod) + ': ' + String(msg)); };
  }
  let file = MP4Box.createFile();
  try {
    /** @type {any} */
    let info = null;
    file.onError = (mod, msg) => { errors.push(String(mod) + ': ' + String(msg)); };
    file.onReady = i => { info = i; };
    const size = buffer.byteLength;
    let off = 0, guard = 0;
    while (off < size && !info) {
      const end = Math.min(off + CHUNK, size);
      const ab = MP4Box.MP4BoxBuffer.fromArrayBuffer(buffer.slice(off, end), off);
      const next = file.appendBuffer(ab, end === size);
      off = (typeof next === 'number' && next > off) ? next : end;
      if (++guard > 1e6) throw new MediaIndexError('MALFORMED_MP4', 'MP4Box.js の読み込みが進まない');
    }
    file.flush();
    if (!info) {
      throw new MediaIndexError('MALFORMED_MP4', 'MP4Box.js が moov を読めなかった' + (errors.length ? '（' + errors.slice(0, 3).join(' / ') + '）' : ''), { mp4boxErrors: errors.slice(0, 20) });
    }
    const tracks = info.tracks || [];
    const vts = info.videoTracks || [];
    const movie = file.moov && file.moov.mvhd ? { timescale: file.moov.mvhd.timescale, duration: file.moov.mvhd.duration } : null;
    /** @type {Mp4BoxResult} */
    const out = { isFragmented: !!info.isFragmented, movie, trackCount: tracks.length, videoTrackIds: vts.map(t => t.id), video: null, warnings };
    if (vts.length !== 1) return out;
    const vt = vts[0];
    const trak = file.getTrackById(vt.id);
    const stbl = trak.mdia.minf.stbl;
    const entries = stbl.stsd && Array.isArray(stbl.stsd.entries) ? stbl.stsd.entries : [];
    const entry = entries[0] || null;
    /** @type {Mp4BoxColr[]} */
    const colr = [];
    if (entry && Array.isArray(entry.boxes)) {
      for (const b of entry.boxes) {
        if (b.type !== 'colr') continue;
        if (b.colour_type === 'nclx') {
          colr.push({ colour_type: 'nclx', colour_primaries: b.colour_primaries, transfer_characteristics: b.transfer_characteristics, matrix_coefficients: b.matrix_coefficients, full_range_flag: b.full_range_flag });
        } else {
          colr.push({ colour_type: String(b.colour_type), iccProfilePresent: !!b.ICC_profile });
        }
      }
    }
    const avcC = entry && entry.avcC ? entry.avcC : null;
    const samples = (file.getTrackSamplesInfo(vt.id) || []).map(s => ({ number: s.number, dts: s.dts, cts: s.cts, duration: s.duration, is_sync: !!s.is_sync, timescale: s.timescale }));
    out.video = {
      id: vt.id,
      codec: String(vt.codec),
      width: vt.video ? vt.video.width : null,
      height: vt.video ? vt.video.height : null,
      sampleEntryTypes: entries.map(e => String(e.type)),
      hasAvcC: !!avcC,
      spsList: avcC && Array.isArray(avcC.SPS) ? avcC.SPS.map(s => Uint8Array.from(s.data)) : [],
      colr,
      mdhd: { timescale: trak.mdia.mdhd.timescale, duration: trak.mdia.mdhd.duration, version: trak.mdia.mdhd.version },
      elst: trak.edts && trak.edts.elst ? {
        version: trak.edts.elst.version,
        entries: (trak.edts.elst.entries || []).map(e => ({ segment_duration: e.segment_duration, media_time: e.media_time, media_rate_integer: e.media_rate_integer, media_rate_fraction: e.media_rate_fraction }))
      } : null,
      stts: stbl.stts ? { sampleCounts: Array.from(stbl.stts.sample_counts), sampleDeltas: Array.from(stbl.stts.sample_deltas) } : null,
      samples
    };
    return out;
  } catch (e) {
    if (e instanceof MediaIndexError) throw e;
    throw new MediaIndexError('MALFORMED_MP4', 'MP4Box.js の読み取りで例外: ' + (e && /** @type {any} */ (e).message ? /** @type {any} */ (e).message : String(e)));
  } finally {
    if (log) { log.warn = origWarn; log.error = origError; }
    try { if (file && typeof file.flush === 'function') file.flush(); } catch (_) { /* 解放のみ */ }
    file = null;
  }
}
