// 時刻の対応: プロジェクトの時刻（整数マイクロ秒）→ 動画の時刻（正規化した source の時刻）→ コマ。
// 仕様: project-model-v1 §6・§6.2、render-plan-v1 §4.1・§4.2・§5.1（区間は半開区間 [start, end)）。
// 計算は BigInt の有理数で行い、浮動小数を使わない。
//
// コマ番号と時刻の丸め（frameIndexToProjectTimeUs）について:
//   仕様の frameTimeUs(k) = k × 1,000,000 × den / num は整数にならないことがある（30000/1001 では約3分の1のコマ）。
//   丸めない時刻（例 33,366.67 µs）でコマを探すと、丸めて記録されている動画のコマの始まり（33,367 µs）より前と判定され、1つ前のコマが選ばれる。
//   そこで、最近接・同点は偶数で1回だけ丸めて整数にする。
//   この丸めで正しいことを確かめたのは「クリップが 0 から始まり、等速」の形だけ。クリップを動かした後・書き出しでの扱いは未決定（仕様側の検討事項）。

/**
 * @typedef {{num: number, den: number}} Rational
 * @typedef {{timelineStartUs: number, timelineEndUs: number, sourceInUs: number, sourceOutUs: number}} TimedClip
 * @typedef {{num: bigint, den: bigint}} ExactTime 既約分数（den > 0）
 * @typedef {{inClip: false, reason: 'before-clip'|'at-or-after-clip-end'}} SourceTimeMiss
 * @typedef {{inClip: true, exact: ExactTime, floorUs: number}} SourceTimeHit
 */

const US = 1000000n;

/** @param {bigint} a @param {bigint} b */
function gcd(a, b) { if (a < 0n) a = -a; if (b < 0n) b = -b; while (b) [a, b] = [b, a % b]; return a; }

/** @param {bigint} n @param {bigint} d @returns {bigint} 床関数の割り算（d > 0） */
function floorDiv(n, d) { const q = n / d; return (n % d !== 0n && n < 0n) ? q - 1n : q; }

/** n / d を最近接・同点は偶数へ（d > 0）。 @param {bigint} n @param {bigint} d */
function roundHalfEven(n, d) {
  const q = floorDiv(n, d);
  const twice = 2n * (n - q * d);
  if (twice > d) return q + 1n;
  if (twice < d) return q;
  return q % 2n === 0n ? q : q + 1n;
}

/** @param {unknown} v @param {string} name */
function requireSafeUs(v, name) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new RangeError(name + ' は 0 以上の安全な整数（マイクロ秒）');
  return BigInt(v);
}

/** @param {unknown} r @returns {{num: bigint, den: bigint}} */
function requireFrameRate(r) {
  const R = /** @type {any} */ (r);
  if (!R || !Number.isSafeInteger(R.num) || !Number.isSafeInteger(R.den) || R.num <= 0 || R.den <= 0) throw new RangeError('frameRate は {num, den}（正の安全な整数）');
  const num = BigInt(R.num), den = BigInt(R.den);
  if (num > US * den) throw new RangeError('frameRate が 1,000,000 fps を超える（1コマが 1 µs より短い）');
  return { num, den };
}

/** @param {TimedClip} c */
function requireClip(c) {
  if (!c || typeof c !== 'object') throw new TypeError('クリップがない');
  const ts = requireSafeUs(c.timelineStartUs, 'timelineStartUs'), te = requireSafeUs(c.timelineEndUs, 'timelineEndUs');
  const si = requireSafeUs(c.sourceInUs, 'sourceInUs'), so = requireSafeUs(c.sourceOutUs, 'sourceOutUs');
  if (ts >= te) throw new RangeError('timelineStartUs < timelineEndUs でない');
  if (si >= so) throw new RangeError('sourceInUs < sourceOutUs でない（v1 は前向き・一定の速さだけ）');
  return { ts, te, si, so };
}

/**
 * プロジェクトの時刻 t がクリップの区間 [timelineStartUs, timelineEndUs) に入るか（終わりちょうどは入らない）。
 * @param {TimedClip} clip @param {number} tUs @returns {boolean}
 */
export function clipContainsTime(clip, tUs) {
  const { ts, te } = requireClip(clip);
  const t = requireSafeUs(tUs, 't');
  return ts <= t && t < te;
}

/**
 * S(t) = sourceInUs + (t − timelineStartUs) / (timelineEndUs − timelineStartUs) × (sourceOutUs − sourceInUs) を正確な分数で求める。
 * コマを探すときは floorUs（切り捨てた整数）を使う。コマの始まり・終わりは整数なので、切り捨てても判定は変わらない。
 * @param {TimedClip} clip @param {number} tUs
 * @returns {SourceTimeHit|SourceTimeMiss}
 */
export function mapProjectTimeToSourceTime(clip, tUs) {
  const { ts, te, si, so } = requireClip(clip);
  const t = requireSafeUs(tUs, 't');
  if (t < ts) return { inClip: false, reason: 'before-clip' };
  if (t >= te) return { inClip: false, reason: 'at-or-after-clip-end' };
  const D = te - ts;
  let num = si * D + (t - ts) * (so - si);
  let den = D;
  const g = gcd(num, den);
  if (g > 1n) { num /= g; den /= g; }
  return { inClip: true, exact: { num, den }, floorUs: Number(num / den) };
}

/**
 * Sequence のコマ番号 k の時刻（整数マイクロ秒）。k × 1,000,000 × den ÷ num を BigInt で計算し、最近接・同点は偶数で1回だけ丸める。
 * @param {number} k 0 以上の安全な整数
 * @param {Rational} frameRate
 * @returns {number}
 */
export function frameIndexToProjectTimeUs(k, frameRate) {
  if (typeof k !== 'number' || !Number.isSafeInteger(k) || k < 0) throw new RangeError('コマ番号は 0 以上の安全な整数');
  const { num, den } = requireFrameRate(frameRate);
  const t = roundHalfEven(BigInt(k) * US * den, num);
  if (t > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('時刻が安全な整数の範囲を超える');
  return Number(t);
}

/**
 * プロジェクトの時刻 t（整数マイクロ秒）を含む Sequence のコマ番号: frameIndexToProjectTimeUs(k) <= t < frameIndexToProjectTimeUs(k + 1) となる k。
 * 丸めたコマの時刻と同じ基準で判定するので、すべての k で frameIndexToProjectTimeUs → projectTimeUsToFrameIndex が k に戻る。
 * @param {number} tUs @param {Rational} frameRate @returns {number}
 */
export function projectTimeUsToFrameIndex(tUs, frameRate) {
  const t = requireSafeUs(tUs, 't');
  const { num, den } = requireFrameRate(frameRate);
  /** @param {bigint} k */
  const at = k => roundHalfEven(k * US * den, num);
  let k = (t * num) / (US * den); // 丸めない時刻での番号（切り捨て）。丸めのずれは高々1コマ
  while (k > 0n && at(k) > t) k -= 1n;
  while (at(k + 1n) <= t) k += 1n;
  return Number(k);
}

/**
 * プロジェクトの時刻 t に、クリップが表示する動画のコマを探す。
 * 区間の外（クリップの終わりちょうどを含む）は outside-clip。動画側にコマが無い（すき間・最後のコマの後）ときは no-frame。前のコマで代用しない。
 * @param {TimedClip} clip
 * @param {{findFrameAt: (tUs: number) => any}} frameLookup app/media-index の createFrameLookup(index) の戻り値
 * @param {number} tUs
 * @returns {{status: 'outside-clip', reason: string} | {status: 'no-frame', reason: string, sourceTime: SourceTimeHit} | {status: 'frame', sample: any, frameStartUs: number, frameEndUs: number, sourceTime: SourceTimeHit}}
 */
export function findSourceFrameAtProjectTime(clip, frameLookup, tUs) {
  const st = mapProjectTimeToSourceTime(clip, tUs);
  if (!st.inClip) return { status: 'outside-clip', reason: st.reason };
  const hit = frameLookup.findFrameAt(st.floorUs);
  if (!hit.found) return { status: 'no-frame', reason: hit.reason, sourceTime: st };
  return { status: 'frame', sample: hit.sample, frameStartUs: hit.frameStartUs, frameEndUs: hit.frameEndUs, sourceTime: st };
}

/**
 * 再生計画で、プロジェクトの時刻 t に表示される映像クリップ（enabled のレイヤーだけ、zOrder の昇順＝下から上）。画像クリップも含む。
 * @param {{videoLayers: readonly any[]}} plan @param {number} tUs
 * @returns {{trackId: string, zOrder: number, clip: any}[]}
 */
export function findActiveVideoClips(plan, tUs) {
  const t = requireSafeUs(tUs, 't');
  const out = [];
  for (const layer of plan.videoLayers) {
    if (layer.enabled !== true) continue;
    for (const c of layer.clips) {
      if (BigInt(c.timelineStartUs) <= t && t < BigInt(c.timelineEndUs)) out.push({ trackId: layer.trackId, zOrder: layer.zOrder, clip: c });
    }
  }
  return out;
}
