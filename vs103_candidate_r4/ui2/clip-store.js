// 保存したクリップの置き場と、貼る前の直し（VS-81）。純粋な関数と、localStorage への読み書き（置き場は外から渡す）。
export const SAVED_KEY = 'ui2.savedClips.v1';
/** @typedef {{id: string, name: string, board: any}} Saved */

/** @param {{getItem: (k: string) => string|null}} storage @returns {Saved[]} */
export function readSaved(storage) {
  try {
    const list = JSON.parse(storage.getItem(SAVED_KEY) || '[]');
    return Array.isArray(list) ? list.filter(x => x && typeof x.id === 'string' && typeof x.name === 'string' && x.board && Array.isArray(x.board.items) && Array.isArray(x.board.assets)) : [];
  } catch (_) { return []; }
}
/** 書けなければ false。 @param {{setItem: (k: string, v: string) => void}} storage @param {Saved[]} list */
export function writeSaved(storage, list) {
  try { storage.setItem(SAVED_KEY, JSON.stringify(list)); return true; } catch (_) { return false; }
}
const sameFile = (/** @type {any} */ a, /** @type {any} */ b) => a.kind === b.kind && a.fingerprint?.sha256 === b.fingerprint?.sha256 && a.fingerprint?.sizeBytes === b.fingerprint?.sizeBytes;
/**
 * 保存したクリップを、今の編集に貼れる形にする: 同じ中身の素材があれば、その ID を使う。違う中身で ID がぶつかれば、新しい ID にする。
 * open は、今の編集にまだ無い素材（呼ぶ側が保存庫から開く）。
 * @param {any} board @param {{assets: any[]}} project @param {() => string} newId @returns {{board: any, open: any[]}}
 */
export function adaptBoard(board, project, newId) {
  const next = JSON.parse(JSON.stringify(board));
  const open = [];
  for (const a of next.assets) {
    const found = project.assets.find(x => sameFile(x, a)), to = found ? found.id : project.assets.some(x => x.id === a.id) ? newId() : a.id;
    if (to !== a.id) for (const item of next.items) if (item.clip.assetId === a.id) item.clip.assetId = to;
    a.id = to;
    if (!found) open.push(a);
  }
  next.assets = next.assets.map((/** @type {any} */ a) => project.assets.find(x => x.id === a.id) || a);
  return { board: next, open };
}
