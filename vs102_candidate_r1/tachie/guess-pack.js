// 素材の形（PSD か ZIP か）に合った、対応表の最初の案を選ぶ。
import { guessZipMapping } from './guess.js';
import { guessPsdMapping } from './guess-psd.js';

/** @param {import('./pack.js').Pack} pack @returns {{mapping: import('./mapping.js').Mapping, unassigned: string[]}} */
export const guessMapping = pack => (pack.canvas ? guessPsdMapping(pack) : guessZipMapping(pack));
