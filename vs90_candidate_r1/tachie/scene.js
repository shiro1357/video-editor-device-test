// 再生リストの立ち絵（playlist.tachie）から、ある時刻に何を・どこに描くかを決める。純粋な関数。
// 配置の数値は、すべて実験的な初期値（画面の見本の左・中央・右に合わせた）。
import { blinkAt, expressionAt, voicesLevelAt } from './calc.js';

/** 大きさ 100 % のときの、立ち絵の高さ（画面の高さに対する割合）。 */
export const BASE_HEIGHT = 0.7;
/** 立つ場所の中心（画面の幅に対する割合）と、同じ場所の 2 人目からのずれ。 */
export const SIDE_X = Object.freeze({ left: 0.13, center: 0.5, right: 0.87 });
export const SIDE_STEP = Object.freeze({ left: 0.14, center: 0.14, right: -0.14 });
const MOUTHS = /** @type {const} */ (['closed', 'half', 'open']);

/** まばたきの位置の種（キャラクターごとに違う。保存しない）。 @param {string} id */
export const blinkSeed = id => [...id].reduce((a, c) => Math.imul(a ^ /** @type {number} */ (c.codePointAt(0)), 0x01000193) >>> 0, 0x811c9dc5) | 0;

/** 今の声（なければ null）と、いちばん最近に始まった声の表情。 @param {any} entry @param {number} atUs */
export function voiceNow(entry, atUs) {
  const speaking = entry.voices.some((/** @type {any} */ v) => atUs >= v.startUs && atUs < v.endUs);
  // 表情は、次の声まで残る（画面の見本と同じ）
  const name = expressionAt(entry.voices.map((/** @type {any} */ v) => ({ timeUs: v.startUs, expressionId: v.expression || '' })), atUs, '');
  return { speaking, expression: name };
}

/**
 * その時刻の状態。出さないときは null。
 * @param {any} entry playlist.tachie の 1 つ @param {number} atUs @param {(sourceKey: string) => ({windowUs: number, levels: Uint8Array}|null)} trackOf 声の口の開き（まだ無ければ null）
 */
export function stateOf(entry, atUs, trackOf) {
  const { speaking, expression } = voiceNow(entry, atUs);
  if (entry.show === 'speaking' && !speaking) return null;
  const e = entry.mapping.expressions.find((/** @type {any} */ x) => x.name === expression) || entry.mapping.expressions[0];
  let mouth = /** @type {'closed'|'half'|'open'} */ ('closed');
  if (entry.lipSync) {
    const voices = entry.voices.flatMap((/** @type {any} */ v) => {
      const track = v.sourceKey ? trackOf(v.sourceKey) : null;
      return track ? [{ startUs: v.startUs, endUs: v.endUs, sourceInUs: v.sourceInUs, track }] : [];
    });
    mouth = MOUTHS[voicesLevelAt(voices, atUs)];
  }
  return { expressionId: e.id, mouth, eyes: entry.lipSync ? blinkAt(atUs, { seed: blinkSeed(entry.characterId) }) : /** @type {const} */ ('open') };
}

/**
 * 編集の画面の画素での置き場所（下端は画面の下）。
 * @param {any} entry @param {{width: number, height: number}} edit
 */
export function placeOf(entry, edit) {
  const height = edit.height * BASE_HEIGHT * entry.size;
  const width = height * entry.mapping.canvas.width / entry.mapping.canvas.height;
  const side = /** @type {'left'|'center'|'right'} */ (entry.side);
  const center = edit.width * (SIDE_X[side] + entry.slot * SIDE_STEP[side]);
  // 画面の外へはみ出さないように寄せる（画面より幅が広いときは、中心のまま）
  const x = width <= edit.width ? Math.min(edit.width - width, Math.max(0, center - width / 2)) : center - width / 2;
  return { x, y: edit.height - height, width, height };
}

/**
 * 文字より手前の写真・動画があるとき（belowTextTracks に正の番号がある。段 = 番号 7）の、立ち絵の重ね順。いちばん奥の文字の、すぐ下。
 * null なら、絵を全部重ねたあと・文字の前に描けばよい。
 * @param {{tachie?: readonly any[], belowTextTracks?: readonly {zOrder: number}[]}} playlist @returns {number|null}
 */
export function layerZ(playlist) {
  const front = playlist.tachie ? (playlist.belowTextTracks || []).map(t => t.zOrder).filter(z => z > 0) : [];
  return front.length ? Math.min(...front) - 0.5 : null;
}
