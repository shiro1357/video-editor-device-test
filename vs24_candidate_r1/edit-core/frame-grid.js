// コマの格子への丸め（Q-011 の暫定の置き場。仕様の改訂ではない）。
// 命令（commands.js）は時刻を整数マイクロ秒で受け取るだけで、コマへの丸めはここだけが行う。
// コマ番号 k の時刻 = k × 1,000,000 × den ÷ num を、BigInt の分数で 1 回だけ「最も近い整数・半分は偶数側」に丸める（Project Model v1 §6.2 と同じ式）。
// 他の部品を import しない。時刻・乱数・DOM に触らない。

/**
 * @typedef {{num: number, den: number}} Rational
 */

const US = 1000000n;

/** @param {unknown} r @returns {{num: bigint, den: bigint}} */
function rate(r) {
  const o = /** @type {any} */ (r);
  if (!o || typeof o !== 'object' || !Number.isSafeInteger(o.num) || !Number.isSafeInteger(o.den) || o.num < 1 || o.den < 1) {
    throw new RangeError('frameRate は {num, den}（正の安全な整数）');
  }
  return { num: BigInt(o.num), den: BigInt(o.den) };
}

/** n / d（d > 0）を、最も近い整数へ。ちょうど半分は偶数側。 @param {bigint} n @param {bigint} d */
function divRoundHalfEven(n, d) {
  const q = n / d;
  const r2 = (n - q * d) * 2n;
  if (r2 < d) return q;
  if (r2 > d) return q + 1n;
  return q % 2n === 0n ? q : q + 1n;
}

/** @param {bigint} v @param {string} what */
function toSafe(v, what) {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(what + ' が安全な整数の範囲を超える');
  return Number(v);
}

/**
 * コマ番号 → 整数マイクロ秒（最も近い整数、半分は偶数側）。
 * @param {number} k 0 以上の安全な整数 @param {Rational} frameRate
 * @returns {number}
 */
export function frameToUs(k, frameRate) {
  if (typeof k !== 'number' || !Number.isSafeInteger(k) || k < 0) throw new RangeError('コマ番号は 0 以上の安全な整数');
  const { num, den } = rate(frameRate);
  return toSafe(divRoundHalfEven(BigInt(k) * US * den, num), '時刻');
}

/**
 * 整数マイクロ秒 → その時刻を含むコマ番号 k（frameToUs(k) <= t < frameToUs(k + 1)）。
 * @param {number} tUs 0 以上の安全な整数 @param {Rational} frameRate
 * @returns {number}
 */
export function usToFrame(tUs, frameRate) {
  if (typeof tUs !== 'number' || !Number.isSafeInteger(tUs) || tUs < 0) throw new RangeError('時刻は 0 以上の安全な整数（マイクロ秒）');
  const { num, den } = rate(frameRate);
  const t = BigInt(tUs);
  /** @param {bigint} k */
  const at = k => divRoundHalfEven(k * US * den, num);
  let k = (t * num) / (US * den); // 丸める前の番号（切り捨て）。丸めのずれは高々 1 コマ
  while (k > 0n && at(k) > t) k -= 1n;
  while (at(k + 1n) <= t) k += 1n;
  return Number(k);
}

/**
 * 整数マイクロ秒をコマの境目へ丸める。
 * mode 'floor': その時刻を含むコマの始まり。'nearest': 前後のコマの始まりのうち近い方（同じ距離なら前）。
 * @param {number} tUs @param {Rational} frameRate @param {'floor'|'nearest'} [mode]
 * @returns {{frame: number, us: number}}
 */
export function snapToFrame(tUs, frameRate, mode = 'floor') {
  if (mode !== 'floor' && mode !== 'nearest') throw new RangeError("mode は 'floor' か 'nearest'");
  const k = usToFrame(tUs, frameRate);
  const a = frameToUs(k, frameRate);
  if (mode === 'floor') return { frame: k, us: a };
  const b = frameToUs(k + 1, frameRate);
  return tUs - a <= b - tUs ? { frame: k, us: a } : { frame: k + 1, us: b };
}
