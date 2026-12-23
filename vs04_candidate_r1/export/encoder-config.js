// H.264 のエンコーダーの設定を選ぶ。大きさと速さが収まる最小のレベルを使い、isConfigSupported で確かめたものだけを返す。

/** レベル: [16 進, 1 コマのマクロブロックの上限, 1 秒のマクロブロックの上限, High のビットレートの上限]（H.264 の表 A-1）。 */
const LEVELS = /** @type {[string, number, number, number][]} */ ([
  ['1e', 1620, 40500, 12500000], ['1f', 3600, 108000, 17500000], ['20', 5120, 216000, 25000000], ['28', 8192, 245760, 25000000], ['2a', 8704, 522240, 62500000], ['33', 36864, 983040, 300000000]
]);
/** High → Main → Constrained Baseline の順に試す。 */
const PROFILES = ['6400', '4d00', '42e0'];

/** @param {{width: number, height: number, frameRate: {num: number, den: number}, video: {bitrate: number}}} o @returns {string} レベル（16 進 2 桁） */
export function levelFor(o) {
  const w = Math.ceil(o.width / 16), h = Math.ceil(o.height / 16), mbs = w * h, perSec = mbs * o.frameRate.num / o.frameRate.den;
  // 縦・横それぞれの上限は √(8 × コマの上限)。Baseline・Main のビットレートの上限は High の 1/1.25
  const l = LEVELS.find(([, fs, ps, br]) => mbs <= fs && perSec <= ps && o.video.bitrate <= br / 1.25 && Math.max(w, h) <= Math.sqrt(8 * fs));
  return (l || LEVELS[LEVELS.length - 1])[0];
}

/**
 * 使える設定を探す（始める前だけ。始めたあとに失敗しても、別の設定では試さない）。
 * @param {any} o 依頼の output @param {(config: any) => Promise<{supported?: boolean}>} isSupported
 * @returns {Promise<any|null>} VideoEncoder の設定。無ければ null
 */
export async function pickVideoConfig(o, isSupported) {
  const level = levelFor(o);
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
    for (const p of PROFILES) {
      const config = {
        codec: 'avc1.' + p + level, width: o.width, height: o.height, bitrate: o.video.bitrate, framerate: o.frameRate.num / o.frameRate.den,
        hardwareAcceleration, latencyMode: 'quality', bitrateMode: 'variable', avc: { format: 'avc' }
      };
      try { if ((await isSupported(config)).supported === true) return config; } catch (_) { /* 使えない設定。次を試す */ }
    }
  }
  return null;
}
