// 動画の照合: 編集データの素材 → この端末の保存庫の動画。SHA-256 と大きさの両方が同じものだけを使う（storageRef の id は見ない）。
// 編集データは変えない。対応は、ページを開いている間だけ持つ。純粋な関数。
import { realName } from '../media-store/file-name.js';

/** 使っている素材（active な Sequence のクリップが指すもの）。クリップの並び順。 @param {any} project @returns {any[]} */
export function usedAssets(project) {
  const seq = project.sequences.find((/** @type {any} */ s) => s.id === project.activeSequenceId);
  const clips = [...seq.videoTracks, ...seq.audioTracks].flatMap((/** @type {any} */ t) => t.clips).sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs);
  const ids = new Set(clips.map((/** @type {any} */ c) => c.assetId));
  return [...ids].map(id => project.assets.find((/** @type {any} */ a) => a.id === id));
}

/** 保存庫の動画が、素材と同じ中身か。 @param {{sizeBytes: number, sha256?: string}} fp @param {{size: number, sha256: string}} entry */
export const sameMedia = (fp, entry) => typeof fp.sha256 === 'string' && entry.sha256 === 'sha256:' + fp.sha256.toLowerCase() && entry.size === fp.sizeBytes;

/**
 * @param {any} project 検査に通った編集データ @param {readonly any[]} entries 保存庫の一覧（mediaStore.list()）
 * @returns {{links: {asset: any, entry: any}[], missing: {number: number, sizeBytes: number, durationUs?: number, fingerprint: any, audio?: true, image?: true, name?: string}[]}}
 *   missing: 足りない動画（同じ中身は 1 つにまとめる）。number は、使っている動画の中での番号。音のファイル（BGM）は audio: true、写真は image: true で、番号は種類ごとに数える（写真に長さは無い）
 */
export function matchMedia(project, entries) {
  /** @type {any[]} */ const links = [];
  /** @type {any[]} */ const missing = [];
  /** @type {{video: string[], audio: string[], image: string[]}} */ const seen = { video: [], audio: [], image: [] };
  for (const asset of usedAssets(project)) {
    const fp = asset.fingerprint, key = fp.sizeBytes + '/' + String(fp.sha256).toLowerCase(), audio = asset.kind === 'audio', image = asset.kind === 'image', kinds = audio ? seen.audio : image ? seen.image : seen.video;
    if (!kinds.includes(key)) kinds.push(key);
    const entry = entries.find(e => sameMedia(fp, e));
    if (entry) links.push({ asset, entry });
    else if (!missing.some(m => !!m.audio === audio && !!m.image === image && m.number === kinds.indexOf(key) + 1)) missing.push({ number: kinds.indexOf(key) + 1, sizeBytes: fp.sizeBytes, ...(image ? { image: true } : { durationUs: asset.durationUs }), fingerprint: fp, ...(audio ? { audio: true } : {}), ...(realName(asset.displayName) ? { name: asset.displayName } : {}) });
  }
  return { links, missing };
}
