// 声の設定（話速・音高・抑揚・音量・余韻）、アクセントの調整、1 行の声を作る手順。
// - 範囲と初めの値は「実験的な初期値」（VOICEVOX のエディターのつまみに合わせたつもりの値。本物では未確認）。
import { VoicevoxError } from './errors.js';

/** postPhonemeLength は「余韻」（声のあとの無音。秒）。 */
export const PARAMS = Object.freeze({
  speed: Object.freeze({ label: '話速', key: 'speedScale', min: 0.5, max: 2, default: 1 }),
  pitch: Object.freeze({ label: '音高', key: 'pitchScale', min: -0.15, max: 0.15, default: 0 }),
  intonation: Object.freeze({ label: '抑揚', key: 'intonationScale', min: 0, max: 2, default: 1 }),
  volume: Object.freeze({ label: '音量', key: 'volumeScale', min: 0, max: 2, default: 1 }),
  tail: Object.freeze({ label: '余韻', key: 'postPhonemeLength', min: 0, max: 1.5, default: 0.1 })
});
/** セリフと読みの長さの上限（編集データ v1.4 の声の組と同じ）。 */
export const LIMITS = Object.freeze({ line: 500, reading: 2000 });

/** @typedef {{speed?: number, pitch?: number, intonation?: number, volume?: number, tail?: number}} Params */
/** @typedef {{phrase: number, accent: number}} AccentChange phrase: 0 から。accent: 1 から拍の数まで */
/** @typedef {{styleId: number, line: string, reading?: string, params?: Params, accents?: AccentChange[]}} Request */

const bad = (/** @type {string} */ message) => new VoicevoxError('invalid-input', { message });

/** 省いた値を初めの値にし、範囲の外は断る。 @param {Params} [params] @returns {Required<Params>} */
export function normalizeParams(params = {}) {
  const out = /** @type {any} */ ({});
  for (const [name, p] of Object.entries(PARAMS)) {
    const v = /** @type {any} */ (params)[name] ?? p.default;
    if (typeof v !== 'number' || !(v >= p.min && v <= p.max)) throw bad(p.label + 'は、' + p.min + '〜' + p.max + ' の数です。');
    out[name] = v;
  }
  return out;
}

/** 読みの指定があれば読みを、無ければセリフを、声にする。字幕はいつもセリフのまま。 @param {Request} r */
export function spokenText(r) {
  const line = String(r.line ?? '').trim(), reading = String(r.reading ?? '').trim();
  if (!line) throw bad('セリフを入れてください。');
  if (line.length > LIMITS.line) throw bad('セリフは ' + LIMITS.line + ' 字までです。');
  if (reading.length > LIMITS.reading) throw bad('読み方は ' + LIMITS.reading + ' 字までです。');
  return reading || line;
}

/** query の写しに、設定を入れる。 @param {any} query @param {Params} [params] */
export function applyParams(query, params) {
  const p = normalizeParams(params), out = { ...query };
  for (const [name, def] of Object.entries(PARAMS)) out[def.key] = /** @type {any} */ (p)[name];
  return out;
}

/** アクセントの位置を変えた、区切りの写しを返す（音の高さは古いまま。client.moraData で作り直す）。 @param {any[]} phrases @param {AccentChange[]} changes */
export function setAccents(phrases, changes) {
  const out = phrases.slice();
  for (const { phrase, accent } of changes) {
    const p = out[phrase];
    if (!p) throw bad('アクセントを変える区切りがありません。');
    if (!Number.isInteger(accent) || accent < 1 || accent > p.moras.length) throw bad('アクセントの位置は、1〜' + p.moras.length + ' の整数です。');
    out[phrase] = { ...p, accent };
  }
  return out;
}

/** 画面に区切りを見せるための形。 @param {any} query */
export const accentView = query => query.accent_phrases.map((/** @type {any} */ p, /** @type {number} */ phrase) => ({ phrase, accent: p.accent, moras: p.moras.map((/** @type {any} */ m) => m.text) }));

/** アクセントを変えて、音の高さと長さを作り直した query。 @param {any} client @param {number} styleId @param {any} query @param {AccentChange[]} changes @param {{signal?: AbortSignal}} [c] */
export async function adjustAccents(client, styleId, query, changes, c) {
  if (!changes.length) return query;
  return { ...query, accent_phrases: await client.moraData(styleId, setAccents(query.accent_phrases, changes), c) };
}

/**
 * 1 行の声を作る。返す wav は ArrayBuffer、durationUs は整数のマイクロ秒（余韻を含む）。
 * accents の区切りの番号は、同じ読み・同じ辞書で作った区切りに対するもの。
 * @param {any} client @param {Request} r @param {{signal?: AbortSignal}} [c]
 */
export async function synthesizeLine(client, r, c) {
  const text = spokenText(r), params = normalizeParams(r.params);
  const base = await client.audioQuery(r.styleId, text, c);
  const query = applyParams(await adjustAccents(client, r.styleId, base, r.accents || [], c), params);
  return { ...await client.synthesis(r.styleId, query, c), query };
}
