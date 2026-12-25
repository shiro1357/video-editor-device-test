// できた動画の「中身」の確かめ（D-069）: 書き出し中に覚えた小さな絵・音の大きさと、できた動画を解読したものを比べる。計算は純粋な関数。canvas は外から渡す。
// 【大事】正しい動画を落とさないことを優先する。だから差の上限はゆるく、色の印（範囲・伝達特性）の扱いの違いで変わる分は許し、読めなかったときは比べない。
// 見つけるのは、真っ黒・途中から止まった絵・無音のような、大きな壊れ方だけ。数値はどれも「実験的な初期値」。覚えた絵と音は、記録に入れない。

/** 比べる絵の大きさ（マス）と、1 マスの平均をとる画素（縦横）。 */
export const LOOK_W = 16, LOOK_H = 9;
const CELL = 10;
/** 「真っ黒」とみなす明るさの上限と、そのとき元の絵にあるはずの明るさ。 */
const BLACK_MAX = 24, LIT_MIN = 64;
/** 明るさの直線の違い（範囲の印の扱い）として許す、傾きとずれ。 */
const GAIN_MIN = 0.8, GAIN_MAX = 1.25, SHIFT_MAX = 24;
/** 許す差: 平均と、「大きく違うマス」の差・割合。 */
const MEAN_MAX = 24, CELL_DIFF = 64, CELL_SHARE = 0.05;

/** 音: 全体を分ける数・1 か所の長さ（秒）・「鳴っている」とみなす大きさ・これより小さくなっていたら違うとみなす割合・時刻のずれを許す幅（秒）。 */
const SPOTS = 8, SPOT_SEC = 0.1, LOUD_MIN = 0.01, KEEP_MIN = 0.2, DRIFT_SEC = 0.1;
/** 大きさは、4 サンプルの平均で測る（高い音を弱める）。平均しても元の 1/2（2 乗で LOW_MIN）以上が残る所＝低い音が主の所だけを比べる。とても高い音は、圧縮で落ちるのが正しいため。 */
const GROUP = 4, LOW_MIN = 0.25;

/** @typedef {(source: any) => (number[]|null)} Look 描く元（canvas）→ マスごとの明るさ（0〜255）。読めなければ null */

/**
 * 小さな絵を取る係。平均をとるため、いったん 160×90 に縮めてから、10×10 画素ずつ平均する。
 * 画素の読み取りを、ブラウザーがわざと乱す設定のときは、いつも null（比べない）。
 * @param {() => any} createCanvas @returns {{look: Look, dispose: () => void}}
 */
export function createLook(createCanvas) {
  const w = LOOK_W * CELL, h = LOOK_H * CELL, canvas = createCanvas();
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  const read = () => {
    const d = g.getImageData(0, 0, w, h).data, out = new Array(LOOK_W * LOOK_H).fill(0);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) out[Math.floor(y / CELL) * LOOK_W + Math.floor(x / CELL)] += (54 * d[i] + 183 * d[i + 1] + 19 * d[i + 2]) / 256;
    return out.map(v => v / (CELL * CELL));
  };
  let usable = false;
  try { g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); usable = read().every(v => Math.abs(v - 128) < 8); } catch (_) { /* 読めない */ }
  return {
    look(source) { if (!usable) return null; try { g.drawImage(source, 0, 0, w, h); return read(); } catch (_) { return null; } },
    dispose() { usable = false; canvas.width = 1; canvas.height = 1; }
  };
}

const mean = (/** @type {readonly number[]} */ a) => a.reduce((s, v) => s + v, 0) / a.length;
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));

/** 2 つの小さな絵が、同じ絵とみなせるか。 @param {readonly number[]} want 書き出し中に覚えたもの @param {readonly number[]} got できた動画から読んだもの */
export function samePicture(want, got) {
  if (want.length !== got.length || !got.every(Number.isFinite)) return false;
  if (Math.max(...got) < BLACK_MAX && Math.max(...want) >= LIT_MIN) return false;
  /** 傾き a・ずれ b の直線で直したあとの差が、許す範囲か */
  const close = (/** @type {number} */ a, /** @type {number} */ b) => { const d = want.map((v, i) => Math.abs(clamp(v * a + b, 0, 255) - got[i])); return mean(d) <= MEAN_MAX && d.filter(v => v > CELL_DIFF).length <= d.length * CELL_SHARE; };
  if (close(1, 0)) return true;
  const mw = mean(want), mg = mean(got), spread = want.reduce((s, v) => s + (v - mw) ** 2, 0);
  const a = clamp(spread > 0 ? want.reduce((s, v, i) => s + (v - mw) * (got[i] - mg), 0) / spread : 1, GAIN_MIN, GAIN_MAX);
  return close(a, clamp(mg - a * mw, -SHIFT_MAX, SHIFT_MAX));
}

/** @typedef {{start: number, length: number, level: number}} Spot 場所（サンプル）・長さ・大きさ（実効値） */

/** 音の大きさを覚える係。来た順に渡す。全体を 8 つに分け、それぞれでいちばん大きい 0.1 秒を選ぶ。 @param {number} sampleRate @param {number} totalSamples */
export function createSoundNotes(sampleRate, totalSamples) {
  const length = Math.round(sampleRate * SPOT_SEC / GROUP) * GROUP;
  /** @type {(Spot|null)[]} */ const best = Array(SPOTS).fill(null);
  let block = 0, sum = 0, raw = 0, filled = 0;
  return {
    /** @param {readonly Float32Array[]} channels 前に渡したものの続き */
    add(channels) {
      const n = channels[0].length;
      for (let at = 0; at < n;) {
        const take = Math.min(n - at, length - filled);
        sum += energy(channels, at, take); raw += rawEnergy(channels, at, take); filled += take; at += take;
        if (filled < length) continue;
        const start = block * length, i = Math.min(SPOTS - 1, Math.floor(start * SPOTS / totalSamples)), level = levelOf(sum, length, channels.length), b = best[i];
        if (level >= LOUD_MIN && sum * GROUP >= raw * LOW_MIN && (!b || level > b.level)) best[i] = { start, length, level };
        block++; sum = 0; raw = 0; filled = 0;
      }
    },
    /** @returns {Spot[]} */
    spots: () => /** @type {Spot[]} */ (best.filter(b => b !== null))
  };
}
/** 4 サンプルの平均の 2 乗の合計。 @param {readonly Float32Array[]} channels @param {number} from @param {number} count */
function energy(channels, from, count) {
  let sum = 0;
  for (const d of channels) for (let i = from, end = from + count - GROUP + 1; i < end; i += GROUP) { const v = (d[i] + d[i + 1] + d[i + 2] + d[i + 3]) / GROUP; sum += v * v; }
  return sum;
}
/** 平均しない 2 乗の合計。 @param {readonly Float32Array[]} channels @param {number} from @param {number} count */
function rawEnergy(channels, from, count) {
  let sum = 0;
  for (const d of channels) for (let i = from, end = from + count; i < end; i++) sum += d[i] * d[i];
  return sum;
}
const levelOf = (/** @type {number} */ sum, /** @type {number} */ samples, /** @type {number} */ channels) => Math.sqrt(sum / (samples / GROUP) / channels);

/**
 * できた動画の、同じ場所の大きさ。少しのずれ（エンコーダーの前置き）を許すため、前後 0.1 秒の中で 0.01 秒ずつずらした、いちばん大きい値を返す。
 * @param {{buffers: (start: number, end: number) => AsyncIterable<{buffer: any, timestamp: number}>}} sink @param {Spot} spot @param {number} sampleRate
 */
export async function loudestNear(sink, spot, sampleRate) {
  const step = spot.length / 10, side = Math.round(DRIFT_SEC * 10 / SPOT_SEC), count = 10 + side * 2, bins = new Float64Array(count), from = spot.start / sampleRate - side * step / sampleRate;
  let channels = 1;
  for await (const { buffer, timestamp } of sink.buffers(Math.max(0, from), from + count * step / sampleRate)) {
    channels = buffer.numberOfChannels;
    const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c)), first = Math.round((timestamp - from) * sampleRate);
    for (let i = 0; i + GROUP <= buffer.length; i += GROUP) { const b = Math.floor((first + i) / step); if (b >= 0 && b < count) bins[b] += energy(data, i, GROUP); }
  }
  let max = 0;
  for (let i = 0; i + 10 <= count; i++) max = Math.max(max, levelOf(bins.subarray(i, i + 10).reduce((s, x) => s + x, 0), spot.length, channels));
  return max;
}

/**
 * 音が大きく違うか。鳴っていたはずの所の 2 か所以上（1 か所しか無ければその 1 か所）が、ほとんど鳴っていなければ違うとみなす。
 * @param {readonly Spot[]} want @param {readonly (number|null)[]} got 読めなかった所は null（比べない）
 */
export function sameSound(want, got) {
  const pairs = want.map((s, i) => ({ s, v: got[i] })).filter(p => typeof p.v === 'number'), bad = pairs.filter(p => !(/** @type {number} */ (p.v) >= p.s.level * KEEP_MIN)).length;
  return bad < Math.max(1, Math.min(2, pairs.length));
}
