// 保存庫の動画 → 編集データの素材。保存庫・調べる係は外から渡す（DOM に触らない）。
// - H.264・HEVC（D-075）以外と、Windows での HEVC は、時刻表を作る前に断る（inspect が解読を始めずに調べる）。HDR（PQ・HLG）も断る。
// - 色の情報が無い動画（unknown）は開ける（D-054、暫定）。colorInterpretation は unknown のまま変えない（推測しない）。
// - 音のファイル（BGM。VS-23）は、時刻表を作らない。長さと音の形だけを読む（inspectAudio）。名前は「音 N」。
// - storageRef は保存庫の id から作る不透明な鍵。名前は、保存庫にある元のファイル名。無ければ「動画 N」。
import { buildVideoIndexFromFile } from '../media-index/build-video-index-from-file.js';
import { usableEndUs } from '../media-index/index.js';
import { colorInterpretationFromIndex, createSingleClipProject, uniformFrameRateFromIndex, validateProject } from '../project/index.js';
import { appendClip } from '../edit-core/index.js';
import { decodeStill, inspectImage, ORIENTATION_NAMES } from '../image/index.js';
import { isPlayableRate } from './frames.js';
import { cleanName } from '../edit-store/library.js';

/** コマの間隔が一定でない動画と、タイムラインが受け取れない速さ（1 秒に 1 コマ未満・1000 コマ超）の動画に使う速さ（指示書 VS-02c §4・VS-04-fix1 §3-4）。 */
export const FALLBACK_FRAME_RATE = Object.freeze({ num: 30, den: 1 });
const STREAM_ID = 'video-0';

/** 項目の並び順によらず、中身が同じか。 @param {any} a @param {any} b @returns {boolean} */
const same = (a, b) => (a === b) || (!!a && !!b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)
  && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => k in b && same(a[k], b[k])));
/** @param {string} code @param {string} message */
const refuse = (code, message) => Object.assign(new Error(message), { code });

/**
 * 動画が使えるかを調べ、時刻表・色・コマの速さを返す。使えなければ例外（code つき）。取り込む前と、開くときの両方で使う。
 * @param {{file: Blob, inspect: (file: Blob) => Promise<any>, assetId: string, streamId: string, fingerprint: string, signal?: AbortSignal}} o
 */
async function analyze(o) {
  const info = await o.inspect(o.file); // 使えない形式・再生できないものは、ここで例外（code つき）
  const { index, diagnostics } = await buildVideoIndexFromFile({ file: /** @type {any} */ (o.file), assetId: o.assetId, streamId: o.streamId, fingerprint: o.fingerprint, signal: o.signal });
  if (typeof index.codec !== 'string' || !/^(avc[1-4]|hvc1|hev1)(\.|$)/.test(index.codec)) throw refuse('NOT_H264', 'H.264・HEVC 以外の動画');
  const color = colorInterpretationFromIndex(index);
  if (color === 'hdr-pq' || color === 'hdr-hlg') throw refuse('HDR_UNSUPPORTED', 'HDR の動画');
  return { originUs: info?.originUs, index, diagnostics, color, derived: uniformFrameRateFromIndex(index) };
}
/** createSingleClipProject・appendClip に渡す値。コマの間隔が一定なら、速さは渡さない（時刻表から決まる）。 @param {any} a analyze の結果 @param {{name: string, sizeBytes: number, storageRef: string, assetId: string}} o */
const inputOf = (a, o) => ({
  index: a.index, diagnostics: a.diagnostics, displayName: o.name, originalFileName: o.name, sizeBytes: o.sizeBytes, storageRef: o.storageRef, mediaIndexRef: 'session-index:' + o.assetId,
  ...(a.derived ? {} : { frameRate: { ...FALLBACK_FRAME_RATE } })
});

/**
 * 取り込む前の確かめ: 選んだファイルのまま、「この動画で始める」と同じ条件を調べる（向き・画素の形なども）。目次だけを読み、SHA-256 は計算しない。
 * 時刻表は捨てる（指紋の欄は仮の値なので、使い回さない）。使えなければ例外（code つき）。
 * @param {Blob} file @param {{inspect: (file: Blob) => Promise<any>, signal?: AbortSignal}} o
 */
export async function checkBeforeImport(file, o) {
  const a = await analyze({ file, inspect: o.inspect, assetId: 'import-check', streamId: STREAM_ID, fingerprint: 'sha256:' + '0'.repeat(64), signal: o.signal });
  createSingleClipProject({ ...inputOf(a, { name: '確かめ', sizeBytes: file.size, storageRef: 'import-check', assetId: 'import-check' }), ids: () => 'import-check' });
}

/** 音のファイルの種類（中身から決める）。保存庫の印にも、編集データにも書く。 @param {string} codec */
export const audioMime = codec => (codec === 'mp3' ? 'audio/mpeg' : codec === 'aac' ? 'audio/mp4' : 'audio/wav');

/**
 * 写真を確かめて、編集データに書く値を返す。使えなければ例外（code つき）。取り込む前と、開くときに使う。小さく 1 回解読して、壊れていないことも確かめる。
 * 読むのは大きさ・向き・透けの有無だけ（撮影日時・位置は読まない）。
 * @param {Blob} file @param {typeof decodeStill} [decode]
 */
export async function analyzeImage(file, decode = decodeStill) {
  const { header } = await inspectImage(file);
  (await decode(file, { width: 320, height: 320 })).close();
  return {
    mimeType: header.type === 'png' ? 'image/png' : 'image/jpeg',
    // width・height は回す前の画素（動画の素材と同じ）。向きは sourceOrientation。色は、ブラウザーが sRGB にして描く
    fields: { width: header.width, height: header.height, sourceOrientation: ORIENTATION_NAMES[header.orientation - 1], colorInterpretation: 'srgb-sdr', hasAlpha: header.hasAlpha }
  };
}

/** @typedef {{storeId: string, file: Blob, assetId: string, asset: any}} AudioMaterial asset: 編集データに書く素材（kind: 'audio'） */
/**
 * @typedef {{storeId: string, number: number, file: Blob, storageRef: string, assetId: string, input: any, color: string, uniform: boolean,
 *   frameRate: {num: number, den: number}, sourceEndUs: number, originUs: number, audioStreams: any[]|null}} Material originUs: 動画の時刻 0（再生と同じもの。inspect が返す）。audioStreams: 音の情報（要るときに 1 回だけ読む。まだなら null）
 */

/**
 * 素材の置き場（ページを開いている間だけ）。同じ動画は 1 回だけ調べ、同じ素材（assetId）を使い回す。
 * @param {{store: {open: (id: string) => Promise<{file: Blob, entry: {size: number, sha256: string}}>}, inspect: (file: Blob) => Promise<any>, newId: () => string, readAudio?: (file: Blob, originUs: number) => Promise<any[]>,
 *   inspectAudio?: (file: Blob) => Promise<{durationUs: number, stream: any}>, analyzeImage?: typeof analyzeImage}} o analyzeImage: 写真を調べる（試験で差し替える）。inspectAudio: 音のファイルを調べる（BGM のある編集でだけ使う）。readAudio: 動画の音の情報を読む（番号 2 の編集でだけ使う）
 */
export function createMaterials(o) {
  /** @type {Map<string, Material>} */
  const byStore = new Map();
  /** @type {Map<string, Material>} */
  const byRef = new Map();
  /** 編集データの素材の id → 素材（同じ動画を指す素材が 2 つあることもある） @type {Map<string, Material>} */
  const byAsset = new Map();
  /** 音のファイル（保存庫の id → 素材、編集データの素材の id → 素材） @type {Map<string, AudioMaterial>} */ const audioByStore = new Map();
  /** @type {Map<string, AudioMaterial>} */ const audioByAsset = new Map();

  /** 写真（保存庫の id → 素材、編集データの素材の id → 素材） @type {Map<string, AudioMaterial>} */ const imageByStore = new Map();
  /** @type {Map<string, AudioMaterial>} */ const imageByAsset = new Map();

  /** 動画を調べて素材にする。 @param {{id: string, number: number}} item @param {string} assetId @param {string} streamId @returns {Promise<Material>} */
  async function build(item, assetId, streamId) {
    const { file, entry } = await o.store.open(item.id);
    const a = await analyze({ file, inspect: o.inspect, assetId, streamId, fingerprint: entry.sha256 });
    const usable = !!a.derived && isPlayableRate(a.derived);
    const storageRef = 'media-store:' + item.id;
    /** @type {Material} */
    const m = {
      storeId: item.id, number: item.number, file, storageRef, assetId, color: a.color, uniform: usable,
      frameRate: usable ? /** @type {any} */ (a.derived) : { ...FALLBACK_FRAME_RATE }, sourceEndUs: usableEndUs(a.index), originUs: a.originUs, audioStreams: null,
      input: inputOf(a, { name: entry.name || '動画 ' + item.number, sizeBytes: entry.size, storageRef, assetId })
    };
    return m;
  }
  /** 動画の音の情報（編集データの番号 2 に書く形）。 @param {Material} m @returns {Promise<any[]>} */
  async function audioOf(m) {
    if (!m.audioStreams) { if (!o.readAudio) throw refuse('AUDIO_INFO_MISSING', '音の情報を読む部品が無い'); m.audioStreams = await o.readAudio(m.file, m.originUs); }
    return m.audioStreams;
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
   * 音の情報は、番号 1 ではいつも空、番号 2 では動画から読み直して比べる。
   * @param {any} asset 編集データの素材 @param {{id: string, number: number}} item @param {number} [schemaVersion] 編集データの番号 @returns {Promise<Material>}
   */
  async function restore(asset, item, schemaVersion = 1) {
    const m = await build(item, asset.id, asset.videoStreams[0].streamId);
    const made = createSingleClipProject({ ...m.input, ids: () => 'restore-check' }).project.assets[0];
    if (made.durationUs !== asset.durationUs || !same(made.videoStreams, asset.videoStreams) || !same(schemaVersion !== 1 ? await audioOf(m) : made.audioStreams, asset.audioStreams)) throw refuse('MEDIA_CHANGED', '作り直した素材が編集データと違う');
    byAsset.set(asset.id, m);
    // 「追加」では同じ素材を使い回す。項目の並びまで同じでないと edit-core が別物とみなすので、そのときは新しい素材として足す
    if (!byStore.has(item.id) && JSON.stringify([made.fingerprint, made.videoStreams]) === JSON.stringify([asset.fingerprint, asset.videoStreams])) keep(m);
    return m;
  }

  /** 音のファイルを調べて素材にする。 @param {{id: string, number: number}} item @param {string} assetId @returns {Promise<AudioMaterial>} */
  async function buildAudio(item, assetId) {
    if (!o.inspectAudio) throw refuse('AUDIO_FILE_UNSUPPORTED', '音を調べる部品が無い');
    const { file, entry } = await o.store.open(item.id), { durationUs, stream } = await o.inspectAudio(file), name = entry.name || '音 ' + item.number;
    return { storeId: item.id, file, assetId, asset: { kind: 'audio', id: assetId, displayName: name, originalFileName: name, mimeType: audioMime(stream.codec), storageRef: 'media-store:' + item.id, fingerprint: { sizeBytes: entry.size, sha256: entry.sha256.replace(/^sha256:/, '') }, durationUs, audioStreams: [stream] } };
  }
  /** BGM に使う音を開く。同じ音は、同じ素材を使い回す。 @param {{id: string, number: number}} item @returns {Promise<AudioMaterial>} */
  async function openAudio(item) {
    const had = audioByStore.get(item.id);
    if (had) return had;
    const m = await buildAudio(item, 'asset-' + o.newId());
    audioByStore.set(item.id, m); audioByAsset.set(m.assetId, m);
    return m;
  }
  /** 保存した編集データの音の素材を、照合が済んだファイルから作り直す（restore と同じ決まり）。 @param {any} asset @param {{id: string, number: number}} item @returns {Promise<AudioMaterial>} */
  async function restoreAudio(asset, item) {
    const m = await buildAudio(item, asset.id);
    if (m.asset.durationUs !== asset.durationUs || !same(m.asset.audioStreams, asset.audioStreams)) throw refuse('MEDIA_CHANGED', '作り直した音の素材が編集データと違う');
    m.asset = asset;
    if (!audioByStore.has(item.id)) audioByStore.set(item.id, m);
    audioByAsset.set(asset.id, m);
    return m;
  }

  /** 写真を調べて素材にする。 @param {{id: string, number: number}} item @param {string} assetId @returns {Promise<AudioMaterial>} */
  async function buildImage(item, assetId) {
    const { file, entry } = await o.store.open(item.id), { mimeType, fields } = await (o.analyzeImage || analyzeImage)(file), name = entry.name || '画像 ' + item.number;
    return { storeId: item.id, file, assetId, asset: { kind: 'image', id: assetId, displayName: name, originalFileName: name, mimeType, storageRef: 'media-store:' + item.id, fingerprint: { sizeBytes: entry.size, sha256: entry.sha256.replace(/^sha256:/, '') }, ...fields } };
  }
  /** 場面にする写真を開く。同じ写真は、同じ素材を使い回す。 @param {{id: string, number: number}} item @returns {Promise<AudioMaterial>} */
  async function openImage(item) {
    const had = imageByStore.get(item.id);
    if (had) return had;
    const m = await buildImage(item, 'asset-' + o.newId());
    imageByStore.set(item.id, m); imageByAsset.set(m.assetId, m);
    return m;
  }
  /** 保存した編集データの写真の素材を、照合が済んだファイルから作り直す（restore と同じ決まり）。 @param {any} asset @param {{id: string, number: number}} item @returns {Promise<AudioMaterial>} */
  async function restoreImage(asset, item) {
    const m = await buildImage(item, asset.id);
    if (['width', 'height', 'sourceOrientation', 'hasAlpha'].some(k => m.asset[k] !== asset[k])) throw refuse('MEDIA_CHANGED', '作り直した写真の素材が編集データと違う');
    m.asset = asset;
    if (!imageByStore.has(item.id)) imageByStore.set(item.id, m);
    imageByAsset.set(asset.id, m);
    return m;
  }

  return {
    open, restore, audioOf, openAudio, restoreAudio, openImage, restoreImage,
    /**
     * 編集データの全部の動画の、音の情報（番号 2 へ移すときに要る）。手元に無い動画は、使っていない素材（クリップが無い）なので空にする。
     * @param {any} project @returns {Promise<Record<string, any[]>>}
     */
    async audioInfoFor(project) {
      /** @type {Record<string, any[]>} */ const out = {};
      for (const a of project.assets) { const m = byAsset.get(a.id); if (a.kind === 'video') out[a.id] = m ? await audioOf(m) : []; }
      return out;
    },
    /** 素材の id（再生リストの sourceKey） → 動画・音・写真のファイル。 @param {string} assetId */
    fileOfAsset(assetId) { const m = byAsset.get(assetId) || audioByAsset.get(assetId) || imageByAsset.get(assetId); if (!m) throw refuse('MEDIA_NOT_FOUND', '素材が無い'); return m.file; },
    /** storageRef → 動画。 @param {string} ref */
    fileOf(ref) { const m = byRef.get(ref); if (!m) throw refuse('MEDIA_NOT_FOUND', '素材が無い'); return m.file; },
    /** @param {string} assetId */
    sourceEndUsOf: assetId => byAsset.get(assetId)?.sourceEndUs,
    count: () => byRef.size,
    clear() { byStore.clear(); byRef.clear(); byAsset.clear(); audioByStore.clear(); audioByAsset.clear(); imageByStore.clear(); imageByAsset.clear(); }
  };
}

/**
 * 編集の速さを決めた値にする。createSingleClipProject は、間隔が一定の動画なら必ずその動画の速さにするので、
 * タイムラインが受け取れない速さの動画のときだけ、ここで替わる（素材に書いた動画自身の速さは変えない）。
 * @param {any} project @param {{num: number, den: number}} rate
 */
function withFrameRate(project, rate) {
  if (same(project.sequences[0].frameRate, rate)) return project;
  const p = JSON.parse(JSON.stringify(project));
  p.sequences[0].frameRate = { ...rate };
  if (!validateProject(p).valid) throw refuse('PROJECT_INVALID', '速さを替えた編集データが検査に通らない');
  return p;
}

/**
 * 素材を順に並べた編集データを作る（履歴の出発点）。コマの速さ・画面の大きさは 1 本目に合わせる（D-040）。
 * @param {readonly Material[]} list 1 本以上（同じ素材が 2 回あってもよい） @param {() => string} newId @param {string|null} [name] 新規プロジェクトで決めた名前（無い・使えない名前は「編集」）
 */
export function buildInitialProject(list, newId, name = null) {
  if (!list.length) throw refuse('INPUT_INVALID', '動画が選ばれていない');
  let { project } = createSingleClipProject({
    ...list[0].input, projectName: cleanName(name) || '編集',
    ids: { projectId: 'project-' + newId(), sequenceId: 'sequence-' + newId(), videoTrackId: 'track-' + newId(), videoClipId: 'clip-' + newId() }
  });
  project = withFrameRate(project, list[0].frameRate);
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
