// 書き出しで選べるもの（VS-06、D-066）。選んだもの（choice）は、端末にも編集にも依存しない小さな JSON。純粋な関数。
// 「編集と同じ」（same）の大きさ・速さは job.js（D-060 のまま）。数値は「実験的な初期値」。

/** 選べる値。先に書いた 1 つ目が初めの値とは限らない（初めの値は DEFAULT_CHOICE）。 */
export const CHOICES = Object.freeze({
  size: Object.freeze(['same', '4k', 'fhd', 'hd', 'sd']),
  rate: Object.freeze(['same', '24', '25', '30', '50', '60']),
  quality: Object.freeze(['light', 'standard', 'high']),
  codec: Object.freeze(['avc', 'hevc']),
  container: Object.freeze(['mp4', 'mov']),
  channels: Object.freeze([2, 1]),
  sampleRate: Object.freeze([48000, 44100]),
  audioBitrate: Object.freeze([128000, 192000, 256000])
});
/** @typedef {{size: string, rate: string, quality: string, codec: 'avc'|'hevc', container: 'mp4'|'mov', channels: 1|2, sampleRate: number, audioBitrate: number}} Choice */
/** 何も選ばないとき（iPad A16 で確認済みの設定）。 @type {Readonly<Choice>} */
export const DEFAULT_CHOICE = Object.freeze({ size: 'same', rate: 'same', quality: 'standard', codec: 'avc', container: 'mp4', channels: 2, sampleRate: 48000, audioBitrate: 192000 });

/** 画質: 標準のビットレートに掛ける数。 @type {Readonly<Record<string, number>>} */
export const QUALITY_FACTOR = Object.freeze({ light: 0.5, standard: 1, high: 2 });
/** 大きさ: 短い方の辺。 @type {Readonly<Record<string, number>>} */
export const SHORT_SIDE = Object.freeze({ '4k': 2160, fhd: 1080, hd: 720, sd: 480 });
/** 長い方の辺の上限（とても細長い編集で、エンコーダーの上限を超えないように）。 */
export const LONG_SIDE_MAX = 4096;

// ---- export-job/3 だけで選べるもの（VS-60）。CHOICES は変えない（今の画面の欄が変わらないように）。数値は「実験的な初期値」。
/** 短い方の辺を足した表。 @type {Readonly<Record<string, number>>} */
export const SHORT_SIDE_3 = Object.freeze({ ...SHORT_SIDE, qhd: 1440 });
/** 画質 4 段階（軽い・標準・高い・最高）。 @type {Readonly<Record<string, number>>} */
export const QUALITY_FACTOR_3 = Object.freeze({ ...QUALITY_FACTOR, best: 3 });
/** 音のビットレート 6 段階（160 kbps は VS-70 で足した。AAC のエンコーダーが受け付けやすい値）。 */
export const AUDIO_BITRATES_3 = Object.freeze([96000, 128000, 160000, 192000, 256000, 320000]);
/** カスタムの大きさ: 縦横とも偶数で、この範囲。 */
export const CUSTOM_SIDE_MIN = 64;
export const CUSTOM_SIDE_MAX = 4096;
export const CUSTOM_PIXELS_MAX = 4096 * 2304;
/** @param {unknown} width @param {unknown} height */
export const isCustomSize = (width, height) => [width, height].every(v => Number.isSafeInteger(v) && /** @type {number} */ (v) >= CUSTOM_SIDE_MIN && /** @type {number} */ (v) <= CUSTOM_SIDE_MAX && /** @type {number} */ (v) % 2 === 0)
  && /** @type {number} */ (width) * /** @type {number} */ (height) <= CUSTOM_PIXELS_MAX;

/** 知らない項目は捨て、知らない値は初めの値にする（端末に覚えたものを読むとき）。 @param {unknown} v @returns {Choice} */
export function normalizeChoice(v) {
  const o = v && typeof v === 'object' ? /** @type {any} */ (v) : {};
  return /** @type {any} */ (Object.fromEntries(Object.entries(CHOICES).map(([k, list]) => [k, Object.hasOwn(o, k) && /** @type {readonly any[]} */ (list).includes(o[k]) ? o[k] : /** @type {any} */ (DEFAULT_CHOICE)[k]])));
}

/**
 * 名前のある大きさ。短い方の辺を合わせ、比率を保つ。拡大になる・長い方の辺が上限を超えるなら null。
 * @param {string} name '4k'・'qhd'（export-job/3 だけ）・'fhd'・'hd'・'sd' @param {number} width @param {number} height 編集の画面 @returns {{width: number, height: number}|null}
 */
export function namedSize(name, width, height) {
  const short = SHORT_SIDE_3[name], s = Math.min(width, height), l = Math.max(width, height);
  if (!short || s < short) return null;
  const long = Math.min(2 * Math.round(l * short / s / 2), l - l % 2); // いちばん近い偶数。元より大きくはしない
  if (long > LONG_SIDE_MAX) return null;
  return width >= height ? { width: long, height: short } : { width: short, height: long };
}

/** @param {number} a @param {number} b @returns {number} */
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
/** 名前のある速さ。編集の速さが 29.97 の仲間（分母 1001）なら、24・30・60 は 23.976・29.97・59.94。 @param {string} name @param {{num: number, den: number}} edit @returns {{num: number, den: number}|null} */
export function namedRate(name, edit) {
  if (name === 'same' || !CHOICES.rate.includes(name)) return null;
  const n = Number(name), ntsc = edit.den / gcd(edit.num, edit.den) === 1001;
  return ntsc && n % 6 === 0 ? { num: n * 1000, den: 1001 } : { num: n, den: 1 };
}
