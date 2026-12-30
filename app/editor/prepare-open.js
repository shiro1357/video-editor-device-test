// 保存した編集データを開く準備: 扱える形か → 動画・音（BGM）・写真の照合 → 素材（動画は時刻表）を全部作り直す。DOM に触らない。
// ここでは今の編集にも、枠にも、渡された編集データにも触らない。全部できてから、呼び出し側が入れ替える。
import { matchMedia } from '../edit-store/match-media.js';
import { entryKind } from '../media-store/store.js';
import { anyProjectToPlaylist } from '../playback/from-project.js';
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

/**
 * この画面で扱えない理由（扱えるなら null。クリップが 1 つも無いのはよい）。
 * 番号 2 では、何が扱えないのかを返す（効果音・画像・場面ごとの音量など。文字だけ・音だけを黙って落とさないため）。
 * @param {any} project @returns {string|null}
 */
export function unsupportedReason(project) {
  const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
  if (!isPlayableRate(seq.frameRate) || !isDrawableSize(seq)) return 'PROJECT_UNSUPPORTED';
  try { anyProjectToPlaylist(project, { sourceKeyOf: a => a.id }); return null; } catch (e) { const code = codeOf(e); return code === 'PLAYLIST_EMPTY' ? null : project.schemaVersion !== 1 ? code : 'PROJECT_UNSUPPORTED'; }
}
/** この画面で扱える編集データか。 @param {any} project */
export const isSupported = project => unsupportedReason(project) === null;

/**
 * @param {{project: any, store: any, createMaterials: () => any, onProgress?: (n: number, total: number) => void}} o project: 検査に通ったもの
 *   返す list は動画だけ（音は materials の中）
 * @returns {Promise<{ok: true, materials: any, list: any[]} | {ok: false, code: string, missing?: any[]}>}
 */
export async function prepareOpen(o) {
  const why = unsupportedReason(o.project);
  if (why) return { ok: false, code: why };
  let entries;
  try { entries = await o.store.list(); } catch (_) { return { ok: false, code: 'STORE_LIST_FAILED' }; }
  const { links, missing } = matchMedia(o.project, entries);
  if (missing.length) return { ok: false, code: 'MEDIA_MISSING', missing };
  const materials = o.createMaterials(), list = [];
  for (const [i, { asset, entry }] of links.entries()) {
    if (o.onProgress) o.onProgress(i + 1, links.length);
    // 番号は、素材の一覧に出る番号（動画と音で別々に数える）
    const item = { id: entry.id, number: entries.filter((/** @type {any} */ e) => entryKind(e) === entryKind(entry)).indexOf(entry) + 1 };
    try { if (asset.kind === 'audio') await materials.restoreAudio(asset, item); else if (asset.kind === 'image') await materials.restoreImage(asset, item); else list.push(await materials.restore(asset, item, o.project.schemaVersion)); } catch (e) { materials.clear(); return { ok: false, code: codeOf(e) }; }
  }
  return { ok: true, materials, list };
}
