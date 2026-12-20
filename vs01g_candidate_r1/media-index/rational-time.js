// BigInt の有理数計算と、整数マイクロ秒への丸め（最近接・同点は偶数へ、1回だけ）。
// Number の浮動小数は使わない。

import { MediaIndexError } from './errors.js';

export const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);
export const MIN_SAFE_BIG = -MAX_SAFE_BIG;
export const US_PER_SECOND = 1000000n;

/**
 * 床関数の割り算（d は 0 以外）。
 * @param {bigint} n @param {bigint} d @returns {bigint}
 */
export function floorDiv(n, d) {
  if (d === 0n) throw new RangeError('floorDiv: division by zero');
  let q = n / d;
  if (n % d !== 0n && ((n < 0n) !== (d < 0n))) q -= 1n;
  return q;
}

/** 天井関数の割り算（d は 0 以外）。 @param {bigint} n @param {bigint} d @returns {bigint} */
export function ceilDiv(n, d) { return -floorDiv(-n, d); }

/**
 * n / d を最近接の整数へ丸める。ちょうど中間なら偶数へ。d は正。
 * @param {bigint} n @param {bigint} d @returns {bigint}
 */
export function roundHalfEven(n, d) {
  if (typeof n !== 'bigint' || typeof d !== 'bigint') throw new TypeError('roundHalfEven: BigInt required');
  if (d <= 0n) throw new RangeError('roundHalfEven: denominator must be positive');
  const q = floorDiv(n, d);
  const r = n - q * d; // 0 <= r < d
  const twice = 2n * r;
  if (twice > d) return q + 1n;
  if (twice < d) return q;
  return (q % 2n === 0n) ? q : q + 1n;
}

/**
 * 「num/den 秒の tick」を ticks 個 → 整数マイクロ秒（丸め1回）。
 * ticks は分数 ticksNum / ticksDen でもよい（segment の終点が整数の tick にならない場合）。
 * @param {bigint} ticksNum
 * @param {{num: bigint, den: bigint}} timeBase 1 tick = num/den 秒
 * @param {bigint} [ticksDen]
 * @returns {bigint}
 */
export function ticksToUs(ticksNum, timeBase, ticksDen = 1n) {
  if (timeBase.num <= 0n || timeBase.den <= 0n) throw new RangeError('ticksToUs: timeBase must be positive');
  if (ticksDen <= 0n) throw new RangeError('ticksToUs: ticksDen must be positive');
  return roundHalfEven(ticksNum * timeBase.num * US_PER_SECOND, timeBase.den * ticksDen);
}

/** @param {bigint} v @returns {boolean} */
export function isSafeBig(v) { return v <= MAX_SAFE_BIG && v >= MIN_SAFE_BIG; }

/**
 * BigInt を Number へ。安全な整数でなければ丸めずにエラー。
 * @param {bigint} v @param {string} where @returns {number}
 */
export function toSafeNumber(v, where) {
  if (!isSafeBig(v)) {
    throw new MediaIndexError('UNSAFE_INTEGER', where + ' = ' + v.toString() + ' は Number の安全な整数の範囲外（丸めずに停止）', { where, value: v.toString() });
  }
  return Number(v);
}

/**
 * Number（MP4Box.js の値など）を BigInt へ。安全な整数でなければエラー。
 * @param {unknown} v @param {string} where @returns {bigint}
 */
export function safeNumberToBig(v, where) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) {
    throw new MediaIndexError('UNSAFE_INTEGER', where + ' = ' + String(v) + ' は安全な整数でない（丸めずに停止）', { where, value: String(v) });
  }
  return BigInt(v);
}

const DECIMAL_INT = /^-?(0|[1-9][0-9]*)$/;
/** 符号つき10進整数の文字列か。 @param {unknown} s @returns {boolean} */
export function isDecimalIntString(s) { return typeof s === 'string' && DECIMAL_INT.test(s) && s !== '-0'; }
