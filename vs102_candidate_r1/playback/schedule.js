// 音の並べ方の計算。純粋な関数（DOM・Web Audio・Mediabunny に触らない）。
//
// 決まり（Render Plan v1 §4.4・§2.3）:
// - 出力のサンプルレート R で、タイムラインの区間 [A, B) は、サンプル番号 nStart = ceil(A·R/1e6) … nEnd − 1 を使う。
//   整数（BigInt）で計算し、浮動小数を積み重ねない。
// - あるクリップの終わりのサンプル番号 = 次のクリップの始まりのサンプル番号（同じ式で計算するので、隙間 0・重なり 0）。
// - モノラルは左右の両方に 0.7071 倍、ステレオはそのまま。それ以外・不明は止める（推測しない）。
//
// 基準（anchor）: 「AudioContext の時刻 contextTime（秒）に、タイムラインの時刻 timelineUs が鳴る」。
// 出力のサンプル番号 n は、AudioContext のサンプル番号 F0 + (n − n0) で鳴る（F0 = round(contextTime·R)、n0 = ceil(timelineUs·R/1e6)）。
// 元のサンプルレート r が R と違っても、計算はサンプル番号（R）で行う（再サンプリングは Web Audio に任せる）。
import { PlaybackError } from './errors.js';

/** Render Plan v1 §2.3 のモノラル → ステレオの係数。 */
export const MONO_TO_STEREO_GAIN = 0.7071;

/**
 * start(when) の時刻を、この量（サンプル）だけ前にずらす。duration は変えない。
 * Web Audio は「when 以降の最初のサンプル」から鳴らし、when + duration の手前で止める。when・duration は秒（浮動小数）なので、
 * サンプル番号ちょうどの値だと、丸めの誤差で 1 サンプルの重なり・隙間が出ることがある（headless Chromium の
 * OfflineAudioContext で確認）。1/1000 サンプル前にずらすと、始まり・終わりのサンプルが計算どおりに決まる。
 * 読み出しの位置のずれは 1/1000 サンプル（48 kHz で約 0.02 マイクロ秒）で、聞き分けられない。
 */
export const START_EPSILON_SAMPLES = 0.001;

const US = 1000000n;

/** @param {bigint} n @param {bigint} d d > 0。天井（負の数でも正しく） */
function ceilDiv(n, d) {
  const q = n / d;
  return (n % d !== 0n && n > 0n) ? q + 1n : q;
}

/** @param {bigint} a @param {bigint} b */
function gcd(a, b) { a = a < 0n ? -a : a; while (b) { [a, b] = [b, a % b]; } return a; }

/** 有理数 n/d（d > 0）を既約にする。 @param {bigint} n @param {bigint} d */
function reduce(n, d) { const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; }

/** @param {unknown} v @param {string} name */
function requireRate(v, name) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) throw new PlaybackError('INPUT_INVALID', name + ' は正の整数（Hz）');
  return v;
}

/**
 * タイムラインの時刻 tUs（整数マイクロ秒）以降で最初の出力サンプル番号: ceil(tUs·R/1e6)。
 * @param {number} tUs @param {number} rate
 */
export function sampleAtOrAfter(tUs, rate) {
  if (!Number.isSafeInteger(tUs)) throw new PlaybackError('INPUT_INVALID', 'tUs は整数マイクロ秒');
  requireRate(rate, 'rate');
  return Number(ceilDiv(BigInt(tUs) * BigInt(rate), US));
}

/**
 * 元のチャンネル数から、鳴らし方を決める。1 → モノラル（左右に 0.7071 倍）、2 → ステレオ（そのまま）。それ以外・不明は止める。
 * @param {unknown} numberOfChannels
 * @returns {{layout: 'mono'|'stereo', gain: number}}
 */
export function channelPlan(numberOfChannels) {
  if (numberOfChannels === 1) return { layout: 'mono', gain: MONO_TO_STEREO_GAIN };
  if (numberOfChannels === 2) return { layout: 'stereo', gain: 1 };
  throw new PlaybackError('CHANNEL_LAYOUT_UNSUPPORTED', '音声のチャンネル構成が対応外（' + String(numberOfChannels) + ' チャンネル）。モノラル・ステレオだけ鳴らせる', { numberOfChannels: typeof numberOfChannels === 'number' ? numberOfChannels : null });
}

/**
 * 基準の検査。
 * @param {unknown} a
 * @returns {{contextTime: number, timelineUs: number}}
 */
function checkAnchor(a) {
  const o = /** @type {any} */ (a);
  if (!o || typeof o.contextTime !== 'number' || !Number.isFinite(o.contextTime) || o.contextTime < 0) throw new PlaybackError('INPUT_INVALID', 'anchor.contextTime は 0 以上の秒');
  if (!Number.isSafeInteger(o.timelineUs) || o.timelineUs < 0) throw new PlaybackError('INPUT_INVALID', 'anchor.timelineUs は 0 以上の整数マイクロ秒');
  return { contextTime: o.contextTime, timelineUs: o.timelineUs };
}

/**
 * AudioContext の時刻（秒）→ タイムラインの時刻（整数マイクロ秒。最も近い値）。
 * @param {{contextTime: number, timelineUs: number}} anchor @param {number} contextTime
 */
export function timelineUsAt(anchor, contextTime) {
  return anchor.timelineUs + Math.round((contextTime - anchor.contextTime) * 1e6);
}

/**
 * @typedef {{sourceStartUs: number, restUs?: number, sampleRate: number, frames: number}} AudioChunk
 *   restUs: 整数マイクロ秒に丸めて落とした端数（−0.5〜0.5。BGM だけが渡す。無ければ 0）
 *   元動画の音のかたまり。sourceStartUs は元動画の正規化した時刻（整数マイクロ秒。sourceInUs と同じ物差し）、
 *   sampleRate はかたまりのサンプルレート、frames はサンプル数（チャンネルあたり）。
 * @typedef {{clipIndex: number, startSample: number, endSample: number, when: number, offset: number, duration: number,
 *   gapSamples: number, lateSamples: number}} Placement
 *   鳴らし方。AudioBufferSourceNode.start(when, offset, duration) にそのまま渡す（秒）。when はサンプル番号の時刻の
 *   START_EPSILON_SAMPLES 前（Web Audio の丸めで 1 サンプルの重なり・隙間を出さないため）。
 *   startSample・endSample は出力のサンプル番号（タイムラインの物差し）。gapSamples は直前との間の、元の音に無い隙間。
 *   lateSamples は間に合わずに切り落とした分。
 */

/**
 * 音の並べ方の計算機を作る。クリップごとに「次に鳴らすサンプル番号」（カーソル）を持ち、かたまりを順に place する。
 * 同じクリップの中のかたまりは、カーソルから続けて並べる（かたまりの時刻の 1 サンプル未満のずれは吸収し、隙間・重なりを作らない）。
 * クリップの端ではみ出す部分は offset・duration で切り落とす。
 * @param {{playlist: import('./playlist.js').Playlist, outputRate: number, anchor: {contextTime: number, timelineUs: number}}} o
 */
export function createAudioScheduler(o) {
  const R = requireRate(o.outputRate, 'outputRate');
  const anchor = checkAnchor(o.anchor);
  const clips = o.playlist.clips;
  const F0 = Math.round(anchor.contextTime * R);
  const n0 = sampleAtOrAfter(anchor.timelineUs, R);
  const bounds = clips.map(c => ({ start: sampleAtOrAfter(c.timelineStartUs, R), end: sampleAtOrAfter(c.timelineEndUs, R) }));
  /** @type {number[]} */
  const cursor = bounds.map(b => Math.max(b.start, n0));
  /** @type {({first: number, last: number}|null)[]} */
  const used = bounds.map(() => null);

  /** 出力サンプル番号 n が鳴る AudioContext の時刻（秒）。 @param {number} n */
  const whenOf = n => (F0 + (n - n0)) / R;
  /** start(when) に渡す時刻（START_EPSILON_SAMPLES だけ前）。 @param {number} n */
  const startTimeOf = n => (F0 + (n - n0) - START_EPSILON_SAMPLES) / R;
  /** AudioContext の時刻（秒）以降で最初の出力サンプル番号。 @param {number} t */
  const sampleAtContextTime = t => Math.ceil(t * R - 1e-6) - F0 + n0;

  /** @type {({n: bigint, d: bigint}|null)[]} 各クリップで、前のかたまりの終わりの位置（出力サンプル番号の有理数） */
  const expected = bounds.map(() => null);

  /**
   * @param {number} clipIndex
   * @param {AudioChunk} chunk
   * @param {{earliestContextTime?: number}} [opt] これより前に鳴らす予定の部分は切り落とす（間に合わなかった分）
   * @returns {Placement|null} 鳴らす部分が無ければ null
   */
  function place(clipIndex, chunk, opt = {}) {
    const clip = clips[clipIndex];
    if (!clip) throw new PlaybackError('INPUT_INVALID', 'clipIndex が範囲外: ' + clipIndex);
    if (!chunk || !Number.isSafeInteger(chunk.sourceStartUs)) throw new PlaybackError('INPUT_INVALID', 'chunk.sourceStartUs は整数マイクロ秒');
    const r = requireRate(chunk.sampleRate, 'chunk.sampleRate');
    if (!Number.isSafeInteger(chunk.frames) || chunk.frames <= 0) throw new PlaybackError('INPUT_INVALID', 'chunk.frames は正の整数');
    // かたまりの始まりの位置（出力サンプル番号の有理数）: タイムラインの時刻 × R / 1e6
    const tl = BigInt(clip.timelineStartUs + (chunk.sourceStartUs - clip.sourceInUs));
    let start = chunk.restUs ? reduce((tl * US + BigInt(Math.round(chunk.restUs * 1e6))) * BigInt(R), US * US) : reduce(tl * BigInt(R), US);
    // かたまりの時刻はマイクロ秒に丸めてある（1 サンプル未満の誤差がある）。前のかたまりの終わりとの差が 1 サンプル未満なら、
    // 前のかたまりの終わりから続ける（誤差を積み重ねず、隙間・重なりを作らない）。1 サンプル以上の差は、元の音そのものの隙間・重なり。
    const prev = expected[clipIndex];
    if (prev) {
      const diff = start.n * prev.d - prev.n * start.d;
      if ((diff < 0n ? -diff : diff) < start.d * prev.d) start = prev;
    }
    // 元と出力のサンプルレートが同じなら、始まりを最も近いサンプルに揃える（1/2 サンプル未満のずれ）。
    // 揃えないと Web Audio がサンプルの間を補間し、かたまりの最後のサンプルの補間相手が無くなる（headless Chromium で 0 になった）。
    if (r === R && start.d !== 1n) start = { n: ceilDiv(2n * start.n - start.d, 2n * start.d), d: 1n };
    const end = reduce(start.n * BigInt(r) + BigInt(chunk.frames) * BigInt(R) * start.d, start.d * BigInt(r));
    const b = bounds[clipIndex];
    const c = cursor[clipIndex];
    const firstSample = Number(ceilDiv(start.n, start.d));
    let nStart = Math.max(c, firstSample);
    const gapSamples = Math.max(0, firstSample - c); // 前に鳴らした所（またはクリップの始まり）との間の、元の音に無い隙間
    const nEnd = Math.min(Number(ceilDiv(end.n, end.d)), b.end);
    let lateSamples = 0;
    if (typeof opt.earliestContextTime === 'number') {
      const earliest = sampleAtContextTime(opt.earliestContextTime);
      if (nStart < earliest) { lateSamples = Math.min(earliest, nEnd) - nStart; nStart = earliest; }
    }
    if (nEnd > c) expected[clipIndex] = end;
    if (nEnd <= nStart) {
      if (lateSamples > 0) cursor[clipIndex] = Math.max(c, nEnd);
      return null;
    }
    // かたまりの中の読み始め（秒）。nStart ≥ start なので 0 以上
    const offset = Number(BigInt(nStart) * start.d - start.n) / Number(start.d) / R;
    cursor[clipIndex] = nEnd;
    const u = used[clipIndex];
    used[clipIndex] = u ? { first: u.first, last: nEnd } : { first: nStart, last: nEnd };
    return { clipIndex, startSample: nStart, endSample: nEnd, when: startTimeOf(nStart), offset, duration: (nEnd - nStart) / R, gapSamples, lateSamples };
  }

  /**
   * つなぎ目ごとの予定（クリップ i−1 の最後に鳴らすサンプルの次 → クリップ i の最初に鳴らすサンプル）。
   * gapSamples > 0 は隙間、overlapSamples > 0 は重なり。どちらかのクリップに鳴らした音が無ければ null（無音のクリップ）。
   * intendedGapSamples はタイムラインの上で意図した隙間（クリップが離れている場合）。
   */
  function junctions() {
    const out = [];
    for (let i = 1; i < clips.length; i++) {
      const a = used[i - 1], z = used[i];
      const intended = bounds[i].start - bounds[i - 1].end;
      if (!a || !z) { out.push({ index: i, intendedGapSamples: intended, gapSamples: null, overlapSamples: null }); continue; }
      const d = z.first - a.last - intended;
      out.push({ index: i, intendedGapSamples: intended, gapSamples: Math.max(0, d), overlapSamples: Math.max(0, -d) });
    }
    return out;
  }

  /** 鳴らさずに、サンプル番号 n の手前まで進める（間に合わない所を飛ばすとき）。進めた数を返す。 @param {number} clipIndex @param {number} n */
  function skipTo(clipIndex, n) {
    const c = cursor[clipIndex], to = Math.min(n, bounds[clipIndex].end);
    if (to <= c) return 0;
    cursor[clipIndex] = to;
    return to - c;
  }

  return { outputRate: R, anchor, F0, n0, bounds, place, skipTo, junctions, whenOf, sampleAtContextTime, cursorOf: (/** @type {number} */ i) => cursor[i], usedOf: (/** @type {number} */ i) => used[i] };
}

/**
 * まとめて計算する（テスト・確認用）。chunksByClip[i] はクリップ i のかたまり（時刻の順）。
 * @param {{playlist: import('./playlist.js').Playlist, outputRate: number, anchor: {contextTime: number, timelineUs: number}, chunksByClip: AudioChunk[][]}} o
 */
export function scheduleChunks(o) {
  const s = createAudioScheduler(o);
  /** @type {Placement[]} */
  const placements = [];
  o.chunksByClip.forEach((list, i) => { for (const ch of list || []) { const p = s.place(i, ch); if (p) placements.push(p); } });
  return { placements, junctions: s.junctions(), scheduler: s };
}
