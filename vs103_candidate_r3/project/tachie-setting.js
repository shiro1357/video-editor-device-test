// キャラクターの立ち絵の設定（characters[].tachie）の形。仕様: docs/design/project-model-v1.6-tachie.md
// 素材（ZIP か PSD）は編集データに入れず、中身の SHA-256 と役割の対応表だけを持つ。数値の範囲は「実験的な初期値」。
import { validateMapping } from './tachie-mapping.js';

export const TACHIE_SHOWS = Object.freeze(['always', 'speaking', 'hidden']);
export const TACHIE_SIDES = Object.freeze(['left', 'center', 'right']);
export const TACHIE_SIZE = Object.freeze({ min: 0.5, max: 2 });
export const TACHIE_KEYS = Object.freeze(['packSha256', 'packName', 'mapping', 'show', 'side', 'size', 'flip', 'lipSync']);

/** 問題の文の一覧（空なら正しい）。 @param {any} t @returns {string[]} */
export function tachieSettingErrors(t) {
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return ['立ち絵の設定はオブジェクト'];
  const errors = [];
  if (Object.keys(t).length !== TACHIE_KEYS.length || !TACHIE_KEYS.every(k => k in t)) errors.push('項目は ' + TACHIE_KEYS.join('・'));
  if (typeof t.packSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(t.packSha256)) errors.push('packSha256: 小文字の 16 進 64 桁');
  if (typeof t.packName !== 'string' || t.packName.length < 1 || t.packName.length > 200) errors.push('packName: 1〜200 字');
  if (!TACHIE_SHOWS.includes(t.show)) errors.push('show: ' + TACHIE_SHOWS.join('・'));
  if (!TACHIE_SIDES.includes(t.side)) errors.push('side: ' + TACHIE_SIDES.join('・'));
  if (!(typeof t.size === 'number' && t.size >= TACHIE_SIZE.min && t.size <= TACHIE_SIZE.max)) errors.push('size: ' + TACHIE_SIZE.min + '〜' + TACHIE_SIZE.max);
  for (const k of ['flip', 'lipSync']) if (typeof t[k] !== 'boolean') errors.push(k + ': 真偽値');
  errors.push(...validateMapping(t.mapping));
  return errors;
}
