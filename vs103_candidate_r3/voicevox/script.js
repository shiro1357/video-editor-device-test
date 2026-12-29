// 台本を読む。1 行が 1 つの声。形は 3 つ: キャラ「セリフ」・キャラ,セリフ・キャラ（表情）「セリフ」（コンマの形にも（表情）を付けられる）。
import { LIMITS } from './query.js';

/** 1 度に読む声の数の上限（実験的な初期値）。 */
export const SCRIPT_LIMIT = 500;

const REASONS = {
  format: '形が読めません。「キャラ「セリフ」」か「キャラ,セリフ」で書いてください。',
  'no-character': 'キャラの名前がありません。',
  'empty-line': 'セリフがありません。',
  'too-long': 'セリフは ' + LIMITS.line + ' 字までです。',
  'too-many': '1 度に読めるのは ' + SCRIPT_LIMIT + ' 行までです。'
};

/** @param {string} row @returns {{head: string, line: string}|null} */
function split(row) {
  const bracket = row.indexOf('「'), comma = row.search(/[,，]/);
  if (bracket >= 0 && (comma < 0 || bracket < comma)) return row.endsWith('」') ? { head: row.slice(0, bracket), line: row.slice(bracket + 1, -1) } : null;
  return comma < 0 ? null : { head: row.slice(0, comma), line: row.slice(comma + 1) };
}

/**
 * 空の行は飛ばす。読めない行は errors に入れ、ほかの行は読む。
 * @param {string} source
 * @returns {{entries: {lineNumber: number, character: string, expression?: string, line: string}[], errors: {lineNumber: number, reason: keyof typeof REASONS, message: string}[]}}
 */
export function parseScript(source) {
  const entries = [], errors = [];
  const rows = String(source).replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].trim(), lineNumber = i + 1;
    if (!row) continue;
    const fail = (/** @type {keyof typeof REASONS} */ reason) => errors.push({ lineNumber, reason, message: lineNumber + ' 行目: ' + REASONS[reason] });
    if (entries.length >= SCRIPT_LIMIT) { fail('too-many'); break; }
    const s = split(row);
    if (!s) { fail('format'); continue; }
    const m = /^(.*?)\s*[（(]([^（()）]*)[）)]$/.exec(s.head.trim());
    const character = (m ? m[1] : s.head).trim(), expression = m ? m[2].trim() : '', line = s.line.trim();
    if (!character) fail('no-character');
    else if (!line) fail('empty-line');
    else if (line.length > LIMITS.line) fail('too-long');
    else entries.push({ lineNumber, character, ...(expression ? { expression } : {}), line });
  }
  return { entries, errors };
}
