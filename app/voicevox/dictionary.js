// 辞書の語の確かめと整え。送る前に、ここで日本語で断る。
import { VoicevoxError } from './errors.js';

/** @typedef {{surface: string, pronunciation: string, accentType: number, priority?: number}} Word accentType: 0 は平板、n は n 拍目のあとで下がる */

/** ひらがなをカタカナにする。 @param {string} s */
export const toKatakana = s => s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
/** 拍の数（小さい字は前の字と 1 拍。ッ・ン・ー は 1 拍）。 @param {string} kana */
export const moraCount = kana => kana.replace(/[ァィゥェォャュョヮ]/g, '').length;

const bad = (/** @type {string} */ message) => new VoicevoxError('invalid-input', { message });

/** @param {Word} word @returns {Required<Word>} */
export function normalizeWord(word) {
  const surface = String(word?.surface ?? '').trim();
  if (!surface) throw bad('辞書の「表記」を入れてください。');
  const pronunciation = toKatakana(String(word.pronunciation ?? '').trim());
  if (!/^[ァ-ヴー]+$/.test(pronunciation)) throw bad('辞書の「読み」は、ひらがなかカタカナだけで入れてください。');
  const accentType = word.accentType, max = moraCount(pronunciation);
  if (!Number.isInteger(accentType) || accentType < 0 || accentType > max) throw bad('辞書のアクセントの位置は、0〜' + max + ' の整数です。');
  const priority = word.priority ?? 5;
  if (!Number.isInteger(priority) || priority < 0 || priority > 10) throw bad('辞書の優先度は、0〜10 の整数です。');
  return { surface, pronunciation, accentType, priority };
}
