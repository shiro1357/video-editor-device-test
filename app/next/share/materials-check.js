// 別の端末で続きができるかを調べる（VS-61）: 編集が使う素材が、この端末と、ドライブにあるか。読むだけで、送らない・取り戻さない。
// まだ画面につないでいない（docs/design/sharing-plan.md）。
import { sameMedia, usedAssets } from '../../edit-store/match-media.js';

/**
 * @typedef {{key: string, kind: string, name: string, size: number, local: boolean, drive: 'yes'|'no'}} MaterialState
 *
 * @param {{project: any, localEntries: readonly any[], media: {find: (i: {sha256: string, size: number, signal?: AbortSignal}) => Promise<any>}, signal?: AbortSignal}} i
 *   localEntries: 保存庫の一覧（mediaStore.list()）。media: cloud-store の createDriveMedia。
 * @returns {Promise<{status: string, items?: MaterialState[], fonts?: string[], ready?: boolean}>}
 *   status が 'ok' でなければ、ドライブを調べられなかった理由。fonts: 取り込んだフォントの名前（ドライブへ置く手段がまだ無い）。
 *   ready: 素材が全部ドライブにあり、取り込んだフォントも使っていない。
 */
export async function checkMaterials(i) {
  /** @type {Map<string, MaterialState>} */ const items = new Map();
  for (const a of usedAssets(i.project)) {
    const fp = a.fingerprint, key = String(fp.sha256).toLowerCase() + ':' + fp.sizeBytes;
    if (items.has(key)) continue;
    const r = await i.media.find({ sha256: fp.sha256, size: fp.sizeBytes, signal: i.signal });
    if (r.status !== 'ok' && r.status !== 'not-found') return { status: r.status };
    items.set(key, { key, kind: a.kind, name: a.displayName, size: fp.sizeBytes, local: i.localEntries.some(e => sameMedia(fp, e)), drive: r.status === 'ok' ? 'yes' : 'no' });
  }
  const fonts = (i.project.fonts || []).map((/** @type {any} */ f) => f.displayName);
  return { status: 'ok', items: [...items.values()], fonts, ready: fonts.length === 0 && [...items.values()].every(x => x.drive === 'yes') };
}
