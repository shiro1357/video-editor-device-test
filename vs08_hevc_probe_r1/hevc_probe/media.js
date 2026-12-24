// 動画の情報を読む（解読器を使わない）部分と、測る手順で共通に使う道具。
import { readBoxes } from './boxes.js';
import { errorInfo, indexAt, round } from './core.js';

/** 決まった理由で止める。code は記録に残る。 */
export class Stop extends Error {
  constructor(/** @type {string} */ code, /** @type {string} */ message) { super(message); this.name = 'Stop'; this.code = code; }
}
const META = Object.freeze({ metadataOnly: true });
const HDR_TRANSFER = { 16: 'pq', 18: 'hlg' };

/**
 * 情報だけを読む。Windows でも呼んでよい（解読器を作らず、対応の問い合わせもしない）。
 * @param {any} mb @param {Blob} file @param {string[]} names 掃除に使うファイル名
 */
export async function readInfo(mb, file, names) {
  /** @type {any} */ const info = { container: null, video: null, audio: null, audioTrackCount: null, hdr: null, errors: [] };
  /** @type {any[]} */ let tracks = [];
  try { const b = await readBoxes(file); info.container = b.container; tracks = b.tracks; } catch (e) { info.errors.push({ at: 'boxes', ...errorInfo(e, names) }); }
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
    info.audioTrackCount = tracks.length ? tracks.filter(t => t.handler === 'soun').length : (at ? 1 : 0);
    if (vt) {
      const t = tracks.find(x => x.id === vt.id && x.handler === 'vide') || null, entry = t && t.sampleEntries[0] || null, cs = await vt.getColorSpace();
      const first = await vt.getFirstTimestamp(), end = await vt.computeDuration();
      info.video = {
        codec: await vt.getCodec(), codecString: await vt.getCodecParameterString(), sampleEntry: entry && entry.type, sampleEntryCount: t ? t.sampleEntries.length : null,
        codedWidth: await vt.getCodedWidth(), codedHeight: await vt.getCodedHeight(), displayWidth: await vt.getDisplayWidth(), displayHeight: await vt.getDisplayHeight(),
        rotationClockwise: await vt.getRotation(), trackMatrix: t && t.rotation, firstTimestampSec: round(first, 6), endSec: round(end, 6),
        timing: t && !info.container.fragmented ? t.timing : null,
        color: { colr: entry && entry.colr, reader: { primaries: cs.primaries ?? null, transfer: cs.transfer ?? null, matrix: cs.matrix ?? null, fullRange: cs.fullRange ?? null } },
        hevc: entry && entry.hvcC, dolbyVision: entry && entry.dolbyVision, entryBoxes: entry ? entry.boxes.slice(0, 30) : [],
        editList: t && t.editList
      };
      const c = entry && entry.colr, byColr = c && HDR_TRANSFER[/** @type {16|18} */ (c.transfer)], byReader = cs.transfer === 'pq' || cs.transfer === 'hlg' ? cs.transfer : null;
      info.hdr = { isHdr: !!(byColr || byReader || (entry && entry.dolbyVision)), transfer: byColr || byReader || null, dolbyVision: !!(entry && entry.dolbyVision), colorWritten: !!(c || cs.transfer) };
    }
    if (at) {
      const t = tracks.find(x => x.id === at.id && x.handler === 'soun') || null;
      info.audio = { codec: await at.getCodec(), codecString: await at.getCodecParameterString(), sampleEntry: t && t.sampleEntries[0] ? t.sampleEntries[0].type : null, channels: await at.getNumberOfChannels(), sampleRate: await at.getSampleRate(), endSec: round(await at.computeDuration(), 6), editList: t && t.editList };
    }
  } catch (e) { info.errors.push({ at: 'tracks', ...errorInfo(e, names) }); } finally { input.dispose(); }
  return info;
}

/** 画面の上に大きく出す 1 行。 @param {any} info */
export function headline(info) {
  const kinds = { mov: 'MOV（QuickTime）', mp4: 'MP4', other: 'MP4 の仲間（種類は不明）', 'not-isobmff': 'MP4・MOV ではない' }, codecs = { avc: 'H.264', hevc: 'HEVC（H.265）' };
  const v = info.video, k = info.container ? kinds[/** @type {'mov'} */ (info.container.kind)] : '入れ物が読めない';
  if (!v) return k + ' ／ 映像が読めない';
  return [k, codecs[/** @type {'avc'} */ (v.codec)] || String(v.codec || v.sampleEntry || '不明なコーデック'), v.displayWidth + '×' + v.displayHeight, info.hdr.isHdr ? 'HDR' + (info.hdr.transfer ? '（' + info.hdr.transfer.toUpperCase() + '）' : '') : 'HDR の印なし'].join(' ／ ');
}

/**
 * 1 回の測定で使う道具。時間切れ・中止・解読器の順番待ちをまとめる。
 * @param {{gate: any, signal: AbortSignal, waitMs?: number}} o waitMs: 1 つの操作を待つ上限
 */
export function createTools(o) {
  const waitMs = o.waitMs || 20000;
  const cancelled = () => new Stop('CANCELLED', '利用者が中止した');
  const check = () => { if (o.signal.aborted) throw cancelled(); };
  /** 時間切れと中止のどちらでも待つのをやめる。 @template T @param {Promise<T>} p @param {number} [ms] @returns {Promise<T>} */
  function guard(p, ms = waitMs) {
    return new Promise((resolve, reject) => {
      const onAbort = () => end(() => reject(cancelled())), timer = setTimeout(() => end(() => reject(new Stop('TIMEOUT', '応答が無い（' + ms / 1000 + ' 秒）'))), ms);
      const end = (/** @type {() => void} */ f) => { clearTimeout(timer); o.signal.removeEventListener('abort', onAbort); f(); };
      if (o.signal.aborted) onAbort(); else o.signal.addEventListener('abort', onAbort);
      p.then(v => end(() => resolve(v)), e => end(() => reject(e)));
    });
  }
  /** 前の解読器が閉じるまで待つ（次を開く前に必ず呼ぶ）。 */
  async function idle() {
    const until = performance.now() + 5000;
    while (o.gate.openDecoders() > 0) {
      if (performance.now() > until) throw new Stop('DECODER_NOT_RELEASED', '前の解読器が閉じない');
      await new Promise(r => { setTimeout(r, 1); });
    }
  }
  /**
   * sink から順にコマ（音なら AudioBuffer）を取り出して f に渡す。f が false を返したら終わる。必ず解読器を閉じて戻る。
   * @param {{samples?: any, buffers?: any}} sink @param {number} from @param {number} to @param {(item: any) => Promise<boolean|void>|boolean|void} f f に渡したコマは、ここで閉じる
   */
  async function each(sink, from, to, f) {
    check();
    await idle();
    const it = (sink.samples ? sink.samples(from, to) : sink.buffers(from, to))[Symbol.asyncIterator]();
    const close = (/** @type {any} */ x) => { if (x && typeof x.close === 'function') x.close(); };
    try {
      for (;;) {
        const next = it.next();
        /** @type {any} */ let r;
        try { r = await guard(next); } catch (e) { next.then((/** @type {any} */ x) => close(x.value), () => {}); throw e; } // 待つのをやめたあとに来たコマも閉じる
        if (r.done) break;
        try { if (await f(r.value) === false) break; } finally { close(r.value); }
      }
    } finally {
      try { await it.return(); } catch (_) { /* 片付け */ }
    }
    await idle();
  }
  return { check, guard, idle, each };
}

/**
 * 見せる順のコマの時刻の表（目次から。解読しない）。from を含むコマより前から、to を過ぎるまで。
 * @param {any} packets EncodedPacketSink @param {number} from @param {number} to @param {{check: () => void}} tools
 * @returns {Promise<{times: number[]}>} to まで読み切れないほどキーフレームの間が長ければ、違う所を測らないように止める
 */
export async function frameTable(packets, from, to, tools) {
  const CAP = 100000, k0 = await packets.getKeyPacket(from, META) || await packets.getFirstKeyPacket(META);
  if (!k0) throw new Stop('NO_KEYFRAME', 'キーフレームが見つからない');
  // キーフレームより先に見せるコマが、解読の順では後ろに並ぶことがあるので、1 つ前のキーフレームから読む
  let p = await packets.getKeyPacket(k0.timestamp - 0.001, META) || k0, after = 0;
  const times = [];
  while (p && times.length < CAP) {
    times.push(p.timestamp);
    after = p.timestamp > to ? after + 1 : 0;
    if (after > 32) break; // 並べ替えの幅（最大 16 コマ）より多く、続けて to を過ぎた
    if (times.length % 500 === 0) tools.check();
    p = await packets.getNextPacket(p, META);
  }
  times.sort((a, b) => a - b);
  if (p && times.length >= CAP) throw new Stop('TABLE_CAPPED', 'キーフレームの間が長すぎて、測る所のコマの表を作れない');
  return { times };
}

/** 時刻 t に見えているはずのコマの時刻。無ければ null。 @param {number[]} times @param {number} t */
export const expectedAt = (times, t) => { const i = indexAt(times, t); return i < 0 ? null : times[i]; };
export { META };
