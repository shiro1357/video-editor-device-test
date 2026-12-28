// 部品の共通の形。純粋な計算（DOM・Web Audio に触らない）。再生と書き出しで同じものを使う。
//
// 音は「チャンネルごとの Float32Array の配列」（1〜2 本。長さは同じ）。
// 処理係（processor）は、長い音を少しずつ受ける:
//   const p = createXxx({ sampleRate, channels, ... });
//   p.process(かたまり) → 出てきた分（長さは 0 のこともある）    … 何回でも
//   p.flush()           → 残り（全部の長さは、部品ごとの決まりどおり）  … 最後に 1 回
// - かたまりの切り方を変えても、出てくる値は 1 サンプルも変わらない。
// - 持つ記憶は、設定で決まる大きさ（音の長さでは増えない）。
// - 入力の配列は書き換えない。出力は新しい配列。
// 位置を飛ばすとき（シーク）は、新しい処理係を作る。prerollSamples は、その手前から通して捨てるとよい長さの目安。

/** @param {unknown} ok @param {string} message */
export function need(ok, message) { if (!ok) throw new RangeError(message); }

/** @param {number} v @param {string} name @param {number} min @param {number} max */
export function inRange(v, name, min, max) {
  need(typeof v === 'number' && v >= min && v <= max, name + ' は ' + min + '〜' + max + ' の数（' + String(v) + '）');
  return v;
}

/** @param {number} sampleRate @param {number} channels */
export function checkFormat(sampleRate, channels) {
  need(Number.isSafeInteger(sampleRate) && sampleRate >= 8000 && sampleRate <= 384000, 'sampleRate は 8000〜384000 の整数（' + sampleRate + '）');
  need(channels === 1 || channels === 2, 'channels は 1 か 2（' + channels + '）');
}

/** かたまりの検査。長さを返す。 @param {readonly Float32Array[]} input @param {number} channels */
export function frames(input, channels) {
  need(Array.isArray(input) && input.length === channels, 'かたまりのチャンネル数が違う');
  const n = input[0].length;
  need(input.every(c => c instanceof Float32Array && c.length === n), 'かたまりは、同じ長さの Float32Array');
  return n;
}

/** 非数・無限は 0 にする（1 つ混ざっただけで、後ろの音が全部壊れないように）。 @param {number} v */
export const finite = v => (v - v === 0 ? v : 0);

/** @param {number} channels @param {number} length */
export const silence = (channels, length) => Array.from({ length: channels }, () => new Float32Array(length));

/** かたまりをつなぐ。 @param {Float32Array[][]} parts @param {number} channels */
export function concat(parts, channels) {
  const out = silence(channels, parts.reduce((n, p) => n + p[0].length, 0));
  let at = 0;
  for (const p of parts) { for (let c = 0; c < channels; c++) out[c].set(p[c], at); at += p[0].length; }
  return out;
}

/** 1 サンプルずつ計算する部品（遅れなし・長さは変わらない）。 @param {number} channels @param {(input: readonly Float32Array[], out: Float32Array[], n: number) => void} run @param {{prerollSamples?: number, tailSamples?: number}} [info] */
export function sampleProcessor(channels, run, info = {}) {
  const process = (/** @type {readonly Float32Array[]} */ input) => {
    const n = frames(input, channels), out = silence(channels, n);
    run(input, out, n);
    return out;
  };
  const tailSamples = info.tailSamples || 0;
  return {
    channels, prerollSamples: info.prerollSamples || 0, tailSamples,
    process,
    /** tail: true なら、響きの残り（tailSamples）も出す。 @param {{tail?: boolean}} [o] */
    flush: (o = {}) => (o.tail && tailSamples ? process(silence(channels, tailSamples)) : silence(channels, 0))
  };
}

/** 全部の音を 1 回で処理する（短い音・試験用）。 @param {{channels: number, process: Function, flush: Function}} p @param {readonly Float32Array[]} input @param {{tail?: boolean}} [o] @returns {Float32Array[]} */
export function runAll(p, input, o) {
  return concat([p.process(input), p.flush(o)], p.channels);
}

/** 部品を順につなぐ。つないだものも、同じ形の処理係。 @param {{channels: number, process: Function, flush: Function, prerollSamples?: number, tailSamples?: number}[]} list */
export function createChain(list) {
  need(list.length > 0 && list.every(p => p.channels === list[0].channels), 'つなぐ部品は、同じチャンネル数で 1 つ以上');
  const channels = list[0].channels;
  const through = (/** @type {Float32Array[]} */ x, /** @type {number} */ from) => { for (let i = from; i < list.length; i++) x = list[i].process(x); return x; };
  const sum = (/** @type {'prerollSamples'|'tailSamples'} */ k) => list.reduce((n, p) => n + (p[k] || 0), 0);
  return {
    channels, prerollSamples: sum('prerollSamples'), tailSamples: sum('tailSamples'),
    process: (/** @type {Float32Array[]} */ input) => through(input, 0),
    /** @param {{tail?: boolean}} [o] */
    flush(o) { return concat(list.map((p, i) => through(p.flush(o), i + 1)), channels); }
  };
}
