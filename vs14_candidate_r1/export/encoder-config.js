// H.264・H.265 のエンコーダーの設定を選ぶ。大きさと速さが収まる最小のレベルを使い、isConfigSupported で確かめたものだけを返す。

/** レベル: [16 進, 1 コマのマクロブロックの上限, 1 秒のマクロブロックの上限, High のビットレートの上限]（H.264 の表 A-1）。 */
const LEVELS = /** @type {[string, number, number, number][]} */ ([
  ['1e', 1620, 40500, 12500000], ['1f', 3600, 108000, 17500000], ['20', 5120, 216000, 25000000], ['28', 8192, 245760, 25000000], ['2a', 8704, 522240, 62500000], ['33', 36864, 983040, 300000000], ['34', 36864, 2073600, 300000000]
]);
/** High → Main → Constrained Baseline の順に試す。 */
const PROFILES = ['6400', '4d00', '42e0'];

/** @param {{width: number, height: number, frameRate: {num: number, den: number}, video: {bitrate: number}}} o @returns {string|null} レベル（16 進 2 桁）。収まるものが無ければ null */
export function levelFor(o) {
  const w = Math.ceil(o.width / 16), h = Math.ceil(o.height / 16), mbs = w * h, perSec = mbs * o.frameRate.num / o.frameRate.den;
  // 縦・横それぞれの上限は √(8 × コマの上限)。Baseline・Main のビットレートの上限は High の 1/1.25
  const l = LEVELS.find(([, fs, ps, br]) => mbs <= fs && perSec <= ps && o.video.bitrate <= br / 1.25 && Math.max(w, h) <= Math.sqrt(8 * fs));
  return l ? l[0] : null;
}

/** H.265 のレベル: [番号（レベル × 30）, 1 コマの画素の上限, 1 秒の画素の上限, Main tier のビットレートの上限, High tier の上限（無ければ 0）]（H.265 の表 A.8・A.9）。 */
const HEVC_LEVELS = /** @type {[number, number, number, number, number][]} */ ([
  [90, 552960, 16588800, 6000000, 0], [93, 983040, 33177600, 10000000, 0], [120, 2228224, 66846720, 12000000, 30000000], [123, 2228224, 133693440, 20000000, 50000000],
  [150, 8912896, 267386880, 25000000, 100000000], [153, 8912896, 534773760, 40000000, 160000000], [156, 8912896, 1069547520, 60000000, 240000000]
]);
/** H.265 Main（8 ビット 4:2:0）の codec の文字列。収まるものが無ければ null。 @param {{width: number, height: number, frameRate: {num: number, den: number}, video: {bitrate: number}}} o */
export function hevcCodecFor(o) {
  const w = 8 * Math.ceil(o.width / 8), h = 8 * Math.ceil(o.height / 8), perSec = w * h * o.frameRate.num / o.frameRate.den, b = o.video.bitrate;
  const l = HEVC_LEVELS.find(([, ps, sr, main, high]) => w * h <= ps && perSec <= sr && b <= Math.max(main, high) && Math.max(w, h) <= Math.sqrt(8 * ps));
  return l ? 'hvc1.1.6.' + (b <= l[3] ? 'L' : 'H') + l[0] + '.B0' : null;
}

/**
 * 使える設定を探す（始める前だけ。始めたあとに失敗しても、別の設定では試さない）。
 * @param {any} o 依頼の output @param {(config: any) => Promise<{supported?: boolean}>} isSupported
 * @returns {Promise<any|null>} VideoEncoder の設定。無ければ null
 */
export async function pickVideoConfig(o, isSupported) {
  const hevc = o.video.codec === 'hevc', level = hevc ? null : levelFor(o), only = hevc ? hevcCodecFor(o) : null;
  const codecs = hevc ? (only ? [only] : []) : level ? PROFILES.map(p => 'avc1.' + p + level) : [];
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
    for (const codec of codecs) {
      const config = {
        codec, width: o.width, height: o.height, bitrate: o.video.bitrate, framerate: o.frameRate.num / o.frameRate.den,
        hardwareAcceleration, latencyMode: 'quality', bitrateMode: 'variable', ...(hevc ? { hevc: { format: 'hevc' } } : { avc: { format: 'avc' } })
      };
      try { if ((await isSupported(config)).supported === true) return config; } catch (_) { /* 使えない設定。次を試す */ }
    }
  }
  return null;
}
