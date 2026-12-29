// 声の音量から口の開き、時刻からまばたき、表情の切り替えを決める。純粋な関数（乱数・時計を使わない）。
// 同じ入力（同じサンプル列・同じ時刻・同じ種）なら、いつも同じ結果。時間は整数マイクロ秒、区間は [start, end)。
// 数値は、すべて実験的な初期値。

/** 音量を測る 1 区切りの長さ。 */
export const WINDOW_US = 40000;
/** 口の開きの決め方。 */
export const MOUTH_DEFAULTS = Object.freeze({
  /** これより小さい音量（RMS）は、いつも閉じる */ silence: 0.01,
  /** その声の大きいところ（95 %）に対する割合 */ halfRatio: 0.2, openRatio: 0.55,
  /** 閉じる側へ戻るのは、しきい値のこの割合を下回ってから（ばたつきを防ぐ） */ release: 0.8,
  /** 一度変えたら、この区切りの数は保つ */ holdWindows: 2
});
/** まばたきの決め方。 */
export const BLINK_DEFAULTS = Object.freeze({ intervalUs: 4_000_000, halfUs: 40000, closedUs: 70000, marginUs: 500000, seed: 0 });

/**
 * 音量の列。チャンネルは全部まとめて 1 つの RMS にする。
 * @param {ReadonlyArray<Float32Array>} channels @param {number} sampleRate
 */
export function volumeEnvelope(channels, sampleRate, windowUs = WINDOW_US) {
  if (!channels.length || !(sampleRate > 0) || !(Number.isInteger(windowUs) && windowUs > 0)) throw new RangeError('音の指定が違う');
  const length = channels[0].length, at = (/** @type {number} */ i) => Math.floor(i * windowUs * sampleRate / 1e6);
  const values = new Float32Array(length ? Math.ceil(length * 1e6 / (sampleRate * windowUs)) : 0);
  for (let i = 0; i < values.length; i++) {
    const from = at(i), to = Math.min(length, at(i + 1));
    let sum = 0;
    for (const c of channels) for (let n = from; n < to; n++) sum += c[n] * c[n];
    values[i] = to > from ? Math.sqrt(sum / ((to - from) * channels.length)) : 0;
  }
  return { windowUs, values };
}

/**
 * 声全体の口の開き（0: 閉じ、1: 半開き、2: 開き）。先頭から順に決めるので、1 回作って時刻で引く。
 * @param {{windowUs: number, values: Float32Array}} envelope @param {Partial<typeof MOUTH_DEFAULTS>} [options]
 */
export function mouthTrack(envelope, options = {}) {
  const o = { ...MOUTH_DEFAULTS, ...options }, { values, windowUs } = envelope, levels = new Uint8Array(values.length);
  const loud = values.length ? values.slice().sort()[Math.floor((values.length - 1) * 0.95)] : 0;
  // 95 % の所が無音（声が短い）なら、一番大きい所を基準にする
  const reference = loud >= o.silence ? loud : values.reduce((a, b) => Math.max(a, b), 0);
  const up = [0, Math.max(o.silence, reference * o.halfRatio), Math.max(o.silence, reference * o.openRatio)];
  let level = 0, held = o.holdWindows;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    let next = level;
    while (next < 2 && v >= up[next + 1]) next++;
    while (next > 0 && v < up[next] * o.release) next--;
    if (next !== level && held >= o.holdWindows) { level = next; held = 0; }
    levels[i] = level; held++;
  }
  return { windowUs, levels };
}

/** @param {{windowUs: number, levels: Uint8Array}} track @param {number} timeUs 声の先頭からの時刻 */
export function mouthLevelAt(track, timeUs) {
  return timeUs < 0 ? 0 : track.levels[Math.floor(timeUs / track.windowUs)] ?? 0;
}

/** @typedef {{startUs: number, endUs: number, sourceInUs?: number, track: {windowUs: number, levels: Uint8Array}}} Voice 帯の上の声 1 つ。sourceInUs: 声の素材の何番目から鳴るか */

/** 同じ時刻に鳴る声が複数なら、大きく開く方。 @param {ReadonlyArray<Voice>} voices @param {number} timeUs */
export function voicesLevelAt(voices, timeUs) {
  let level = 0;
  for (const v of voices) if (timeUs >= v.startUs && timeUs < v.endUs) level = Math.max(level, mouthLevelAt(v.track, timeUs - v.startUs + (v.sourceInUs || 0)));
  return level;
}

/** 2 つの整数から決まる 0〜2^32-1 の値。 @param {number} a @param {number} b */
function hash(a, b) {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

/**
 * その時刻の目。時間を intervalUs ごとに区切り、区切りの中の 1 回だけ、種と区切りの番号で決まる位置でまばたきする
 * （半分 → 閉じる → 半分）。どの時刻から引いても同じ。
 * @param {number} timeUs @param {Partial<typeof BLINK_DEFAULTS>|false} [options] false ならまばたきしない @returns {'open'|'half'|'closed'}
 */
export function blinkAt(timeUs, options = {}) {
  if (options === false) return 'open';
  const o = { ...BLINK_DEFAULTS, ...options }, length = o.halfUs * 2 + o.closedUs, room = o.intervalUs - length - o.marginUs * 2;
  if (!(room >= 0)) throw new RangeError('まばたきの間隔が短すぎる');
  if (timeUs < 0) return 'open';
  const k = Math.floor(timeUs / o.intervalUs);
  const t = timeUs - k * o.intervalUs - o.marginUs - (hash(o.seed, k) % (room + 1));
  if (t < 0 || t >= length) return 'open';
  return t >= o.halfUs && t < o.halfUs + o.closedUs ? 'closed' : 'half';
}

/**
 * 表情の切り替え: その時刻までで最後の指定。同じ時刻が 2 つあれば、並びの後ろ。指定の前は fallback。
 * @param {ReadonlyArray<{timeUs: number, expressionId: string}>} cues 並びは自由 @param {number} timeUs
 */
export function expressionAt(cues, timeUs, fallback = 'default') {
  let id = fallback, best = -Infinity;
  for (const c of cues) if (c.timeUs <= timeUs && c.timeUs >= best) { best = c.timeUs; id = c.expressionId; }
  return id;
}

/** @typedef {{expressionId: string, mouth: 'closed'|'half'|'open', eyes: 'open'|'half'|'closed'}} State */

/**
 * その時刻の立ち絵の状態。時刻は、立ち絵の帯の先頭からの時刻。
 * @param {{timeUs: number, voices?: ReadonlyArray<Voice>, cues?: ReadonlyArray<{timeUs: number, expressionId: string}>, blink?: Partial<typeof BLINK_DEFAULTS>|false}} o @returns {State}
 */
export function tachieStateAt({ timeUs, voices = [], cues = [], blink }) {
  return { expressionId: expressionAt(cues, timeUs), mouth: /** @type {const} */ (['closed', 'half', 'open'])[voicesLevelAt(voices, timeUs)], eyes: blinkAt(timeUs, blink) };
}
