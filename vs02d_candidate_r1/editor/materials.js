// 保存庫の動画 → 編集データの素材。保存庫・調べる係は外から渡す（DOM に触らない）。
// - H.264 以外は、時刻表を作る前に断る（inspect が解読を始めずに調べる）。HDR（PQ・HLG）も断る。
// - 色の情報が無い動画（unknown）は開ける（D-054、暫定）。colorInterpretation は unknown のまま変えない（推測しない）。
// - storageRef は保存庫の id から作る不透明な鍵。元のファイル名は保存庫にも無いので、名前は「動画 N」。
import { buildVideoIndexFromFile } from '../media-index/build-video-index-from-file.js';
import { usableEndUs } from '../media-index/index.js';
import { colorInterpretationFromIndex, createSingleClipProject, uniformFrameRateFromIndex } from '../project/index.js';
import { appendClip } from '../edit-core/index.js';

/** コマの間隔が一定でない動画に渡す速さ（指示書 VS-02c §4）。 */
export const FALLBACK_FRAME_RATE = Object.freeze({ num: 30, den: 1 });
const STREAM_ID = 'video-0';

/** 項目の並び順によらず、中身が同じか。 @param {any} a @param {any} b @returns {boolean} */
const same = (a, b) => (a === b) || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
  && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => k in b && same(a[k], b[k])));
/** @param {string} code @param {string} message */
const refuse = (code, message) => Object.assign(new Error(message), { code });

/**
 * @typedef {{storeId: string, number: number, file: Blob, storageRef: string, assetId: string, input: any, color: string, uniform: boolean,
 *   frameRate: {num: number, den: number}, sourceEndUs: number}} Material
 */

/**
 * 素材の置き場（ページを開いている間だけ）。同じ動画は 1 回だけ調べ、同じ素材（assetId）を使い回す。
 * @param {{store: {open: (id: string) => Promise<{file: Blob, entry: {size: number, sha256: string}}>}, inspect: (file: Blob) => Promise<any>, newId: () => string}} o
 */
export function createMaterials(o) {
  /** @type {Map<string, Material>} */
  const byStore = new Map();
  /** @type {Map<string, Material>} */
  const byRef = new Map();
  /** 編集データの素材の id → 素材（同じ動画を指す素材が 2 つあることもある） @type {Map<string, Material>} */
  const byAsset = new Map();

  /** 動画を調べて素材にする。 @param {{id: string, number: number}} item @param {string} assetId @param {string} streamId @returns {Promise<Material>} */
  async function build(item, assetId, streamId) {
    const { file, entry } = await o.store.open(item.id);
    await o.inspect(file); // H.264 以外・再生できないものは、ここで例外（code つき）
    const { index, diagnostics } = await buildVideoIndexFromFile({ file: /** @type {any} */ (file), assetId, streamId, fingerprint: entry.sha256 });
    if (typeof index.codec !== 'string' || !/^avc[1-4](\.|$)/.test(index.codec)) throw refuse('NOT_H264', 'H.264 以外の動画');
    const color = colorInterpretationFromIndex(index);
    if (color === 'hdr-pq' || color === 'hdr-hlg') throw refuse('HDR_UNSUPPORTED', 'HDR の動画');
    const derived = uniformFrameRateFromIndex(index);
    const name = '動画 ' + item.number;
    const storageRef = 'media-store:' + item.id;
    /** @type {Material} */
    const m = {
      storeId: item.id, number: item.number, file, storageRef, assetId, color, uniform: !!derived,
      frameRate: derived || { ...FALLBACK_FRAME_RATE }, sourceEndUs: usableEndUs(index),
      input: {
        index, diagnostics, displayName: name, originalFileName: name, sizeBytes: entry.size, storageRef, mediaIndexRef: 'session-index:' + assetId,
        ...(derived ? {} : { frameRate: { ...FALLBACK_FRAME_RATE } })
      }
    };
    return m;
  }
  /** @param {Material} m */
  const keep = m => { byStore.set(m.storeId, m); byRef.set(m.storageRef, m); byAsset.set(m.assetId, m); return m; };

  /** @param {{id: string, number: number}} item 保存庫の id と、画面での番号 @returns {Promise<Material>} */
  async function open(item) {
    return byStore.get(item.id) || keep(await build(item, 'asset-' + o.newId(), STREAM_ID));
  }

  /**
   * 保存した編集データの素材を、保存庫の動画（照合が済んだもの）から作り直す。素材の id は編集データのものを使う。
   * 作り直した長さ・ストリームが編集データと違えば MEDIA_CHANGED。編集データは変えない。
   * @param {any} asset 編集データの素材 @param {{id: string, number: number}} item @returns {Promise<Material>}
   */
  async function restore(asset, item) {
    const m = await build(item, asset.id, asset.videoStreams[0].streamId);
    const made = createSingleClipProject({ ...m.input, ids: () => 'restore-check' }).project.assets[0];
    if (made.durationUs !== asset.durationUs || !same(made.videoStreams, asset.videoStreams) || !same(made.audioStreams, asset.audioStreams)) throw refuse('MEDIA_CHANGED', '作り直した素材が編集データと違う');
    byAsset.set(asset.id, m);
    // 「追加」では同じ素材を使い回す。項目の並びまで同じでないと edit-core が別物とみなすので、そのときは新しい素材として足す
    if (!byStore.has(item.id) && JSON.stringify([made.fingerprint, made.videoStreams]) === JSON.stringify([asset.fingerprint, asset.videoStreams])) keep(m);
    return m;
  }

  return {
    open, restore,
    /** 素材の id（再生リストの sourceKey） → 動画。 @param {string} assetId */
    fileOfAsset(assetId) { const m = byAsset.get(assetId); if (!m) throw refuse('MEDIA_NOT_FOUND', '素材が無い'); return m.file; },
    /** storageRef → 動画。 @param {string} ref */
    fileOf(ref) { const m = byRef.get(ref); if (!m) throw refuse('MEDIA_NOT_FOUND', '素材が無い'); return m.file; },
    /** @param {string} assetId */
    sourceEndUsOf: assetId => byAsset.get(assetId)?.sourceEndUs,
    count: () => byRef.size,
    clear() { byStore.clear(); byRef.clear(); byAsset.clear(); }
  };
}

/**
 * 素材を順に並べた編集データを作る（履歴の出発点）。コマの速さ・画面の大きさは 1 本目に合わせる（D-040）。
 * @param {readonly Material[]} list 1 本以上（同じ素材が 2 回あってもよい） @param {() => string} newId
 */
export function buildInitialProject(list, newId) {
  if (!list.length) throw refuse('INPUT_INVALID', '動画が選ばれていない');
  let { project } = createSingleClipProject({
    ...list[0].input, projectName: '編集',
    ids: { projectId: 'project-' + newId(), sequenceId: 'sequence-' + newId(), videoTrackId: 'track-' + newId(), videoClipId: 'clip-' + newId() }
  });
  for (const m of list.slice(1)) project = appendClip(project, { ...m.input, clipId: 'clip-' + newId() }).project;
  return project;
}

/** 記録用: 保存した編集を開き直したとき（編集データの速さをそのまま使う）。 @param {any} rate @param {readonly Material[]} list */
export const restoredRateNote = (rate, list) => ({ used: { ...rate }, reason: 'restored', fallbackMaterials: list.filter(m => !m.uniform).length });

/** 記録用: コマの速さに何を使ったか。 @param {readonly Material[]} list */
export const frameRateNote = list => ({
  used: { ...list[0].frameRate },
  reason: list[0].uniform ? 'first-clip-uniform' : 'first-clip-not-uniform-fallback-30',
  fallbackMaterials: list.filter(m => !m.uniform).length
});
