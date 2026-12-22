// 保存した編集データを開く準備: 扱える形か → 動画の照合 → 素材（時刻表）を全部作り直す。DOM に触らない。
// ここでは今の編集にも、枠にも、渡された編集データにも触らない。全部できてから、呼び出し側が入れ替える。
import { matchMedia } from '../edit-store/match-media.js';
import { projectToPlaylist } from '../playback/from-project.js';
import { codeOf } from './messages.js';

/** この画面で扱える編集データか（クリップが 1 つも無いのはよい）。 @param {any} project */
export function isSupported(project) {
  const r = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId).frameRate;
  if (!(r.num >= r.den && r.num <= 1000 * r.den)) return false; // タイムラインが受け取れる速さ（1〜1000 コマ/秒）
  try { projectToPlaylist(project, { sourceKeyOf: a => a.id }); return true; } catch (e) { return codeOf(e) === 'PLAYLIST_EMPTY'; }
}

/**
 * @param {{project: any, store: any, createMaterials: () => any, onProgress?: (n: number, total: number) => void}} o project: 検査に通ったもの
 * @returns {Promise<{ok: true, materials: any, list: any[]} | {ok: false, code: string, missing?: any[]}>}
 */
export async function prepareOpen(o) {
  if (!isSupported(o.project)) return { ok: false, code: 'PROJECT_UNSUPPORTED' };
  let entries;
  try { entries = await o.store.list(); } catch (_) { return { ok: false, code: 'STORE_LIST_FAILED' }; }
  const { links, missing } = matchMedia(o.project, entries);
  if (missing.length) return { ok: false, code: 'MEDIA_MISSING', missing };
  const materials = o.createMaterials(), list = [];
  for (const [i, { asset, entry }] of links.entries()) {
    if (o.onProgress) o.onProgress(i + 1, links.length);
    try { list.push(await materials.restore(asset, { id: entry.id, number: entries.indexOf(entry) + 1 })); } catch (e) { materials.clear(); return { ok: false, code: codeOf(e) }; }
  }
  return { ok: true, materials, list };
}
