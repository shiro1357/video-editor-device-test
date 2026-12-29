// 区間の映像を作る・開く部分を、ブラウザーの部品とつなぐ（VS-100）。作るのは書き出しと同じ runExport（検査まで同じ。音だけ作らない）。
import { loadMediabunny, openSource } from '../playback/source.js';
import { startExport } from '../export/host.js';

/**
 * 作り始める。返すものは startExport と同じ（promise は例外にならない）。
 * @param {{job: any, createOpener: (mb: any) => any, store: any, texts?: any, onUpdate: (s: any) => void}} o
 */
export const startPrerender = o => startExport({ ...o, silent: true });

/** できた映像を、再生で使える形に開く。 @param {Blob} blob @param {{startFrame: number, endFrame: number}} range @param {string} signature @returns {Promise<import('./player.js').Part>} */
export async function openPart(blob, range, signature) {
  const s = await openSource(await loadMediabunny(), blob, { needSinks: true });
  return { range, signature, video: /** @type {any} */ (s.video), close: () => { try { s.input.dispose(); } catch (_) { /* 片付け */ } } };
}
