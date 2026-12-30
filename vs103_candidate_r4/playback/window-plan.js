// 先読みの計画。純粋な関数。時刻は整数マイクロ秒。
// - 音は、今の時刻から先読み幅（既定 8 秒、設定可、上限 20 秒）の範囲だけ取り出す（ファイル全体を一度に取り出さない）。
// - 次のクリップの映像の準備は、つなぎ目の少なくとも prepareLeadUs（既定 2 秒）前に始める。
// 数値は「実験的な初期値」で、ユーザーの承認済みの値ではない。
import { PlaybackError } from './errors.js';
import { playSourceUsAt } from '../project/index.js';

export const DEFAULT_LOOKAHEAD_US = 8000000;
export const MAX_LOOKAHEAD_US = 20000000;
export const DEFAULT_PREPARE_LEAD_US = 2000000;

/**
 * 設定を検査して既定値を埋める。
 * @param {{lookaheadUs?: number, prepareLeadUs?: number}} [o]
 */
export function windowOptions(o = {}) {
  const lookaheadUs = o.lookaheadUs ?? DEFAULT_LOOKAHEAD_US;
  const prepareLeadUs = o.prepareLeadUs ?? DEFAULT_PREPARE_LEAD_US;
  if (!Number.isSafeInteger(lookaheadUs) || lookaheadUs <= 0 || lookaheadUs > MAX_LOOKAHEAD_US) {
    throw new PlaybackError('LOOKAHEAD_INVALID', '先読み幅は 0 より大きく ' + (MAX_LOOKAHEAD_US / 1e6) + ' 秒以下（整数マイクロ秒）', { lookaheadUs });
  }
  if (!Number.isSafeInteger(prepareLeadUs) || prepareLeadUs < 0 || prepareLeadUs > lookaheadUs) {
    throw new PlaybackError('LOOKAHEAD_INVALID', '準備の前倒し（prepareLeadUs）は 0 以上、先読み幅以下（整数マイクロ秒）', { prepareLeadUs });
  }
  return { lookaheadUs, prepareLeadUs };
}

/**
 * タイムラインの区間 [fromUs, toUs) に掛かるクリップの部分（音を取り出す範囲）。
 * @param {import('./playlist.js').Playlist} playlist
 * @param {number} fromUs
 * @param {number} toUs
 * @returns {{clipIndex: number, timelineStartUs: number, timelineEndUs: number, sourceStartUs: number, sourceEndUs: number}[]}
 */
export function piecesBetween(playlist, fromUs, toUs) {
  if (!Number.isSafeInteger(fromUs) || !Number.isSafeInteger(toUs)) throw new PlaybackError('INPUT_INVALID', 'fromUs・toUs は整数マイクロ秒');
  const out = [];
  playlist.clips.forEach((c, clipIndex) => {
    const a = Math.max(fromUs, c.timelineStartUs), b = Math.min(toUs, c.timelineEndUs);
    if (a < b) out.push({ clipIndex, timelineStartUs: a, timelineEndUs: b, sourceStartUs: playSourceUsAt(c, a), sourceEndUs: playSourceUsAt(c, b) });
  });
  return out;
}

/**
 * 今の時刻から先読み幅の範囲（ただし最後で切る）。
 * @param {import('./playlist.js').Playlist} playlist @param {number} nowUs @param {{lookaheadUs?: number, prepareLeadUs?: number}} [opt]
 */
export function audioWindow(playlist, nowUs, opt) {
  const { lookaheadUs } = windowOptions(opt);
  const toUs = Math.min(playlist.durationUs, nowUs + lookaheadUs);
  return { fromUs: nowUs, toUs, pieces: piecesBetween(playlist, nowUs, toUs) };
}

/**
 * 今の時刻より後に始まるクリップのうち、準備を始めるべきもの（つなぎ目までの残りが prepareLeadUs 以下）。
 * 返すのは最初の 1 つ（無ければ null）。prepareAtUs はつなぎ目の prepareLeadUs 前（0 未満なら 0）。
 * @param {import('./playlist.js').Playlist} playlist @param {number} nowUs @param {{lookaheadUs?: number, prepareLeadUs?: number}} [opt]
 */
export function nextPrepare(playlist, nowUs, opt) {
  const { prepareLeadUs } = windowOptions(opt);
  const i = playlist.clips.findIndex(c => c.timelineStartUs > nowUs);
  if (i < 0) return null;
  const boundaryUs = playlist.clips[i].timelineStartUs;
  const prepareAtUs = Math.max(0, boundaryUs - prepareLeadUs);
  return { clipIndex: i, boundaryUs, prepareAtUs, due: nowUs >= prepareAtUs };
}
