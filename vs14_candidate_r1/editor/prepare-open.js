// 保存した編集データを開く準備: 扱える形か → 動画の照合 → 素材（時刻表）を全部作り直す。DOM に触らない。
// ここでは今の編集にも、枠にも、渡された編集データにも触らない。全部できてから、呼び出し側が入れ替える。
import { matchMedia } from '../edit-store/match-media.js';
import { projectToPlaylist } from '../playback/from-project.js';
import { isPlayableRate } from './frames.js';
import { codeOf } from './messages.js';

/**
 * 画面の大きさの上限（1 辺と、縦×横の画素数）。これを超えるものは、canvas が作れず映像が何も出ないとみなして断る。
 * 根拠: 編集の画面の大きさは 1 本目の H.264 の動画と同じになる。H.264 の最大のレベル 6.2 は、1 コマ 139,264 マクロブロック
 * （16×16 画素。約 3,565 万画素。8K の 8192×4320 はこの中）、1 辺は √(139,264×8) = 1,055 マクロブロック（16,880 画素）までなので、
 * 正しい H.264 の動画で始めた編集は、縦長・横長ともこの上限に収まる。画素数は約 1.9 倍の 8192×8192 まで余裕を取った。
 * 端末ごとの「映像を出せる大きさ」はこれより小さいことがある（ここでは調べない）。実験的な初期値。
 */
export const MAX_SEQUENCE_SIDE = 16880;
export const MAX_SEQUENCE_PIXELS = 8192 * 8192;
/** @param {{width: number, height: number}} s */
const isDrawableSize = s => s.width <= MAX_SEQUENCE_SIDE && s.height <= MAX_SEQUENCE_SIDE && s.width * s.height <= MAX_SEQUENCE_PIXELS;

/** この画面で扱える編集データか（クリップが 1 つも無いのはよい）。 @param {any} project */
export function isSupported(project) {
  const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
  if (!isPlayableRate(seq.frameRate) || !isDrawableSize(seq)) return false;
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
