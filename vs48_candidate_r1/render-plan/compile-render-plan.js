// 編集データ（Project Model v1）の1つの Sequence を、再生計画（Render Plan v1）へ変換する。
// 仕様: docs/design/render-plan-v1.md §3（対応表）・§8（素材の依存）・§9（診断と planStatus）。
// 素材と時刻表の置き場所は決めつけない: 調べる関数を呼び出す側が渡す（同期でも Promise でもよい）。
// 再生計画には、時刻表の中身（コマの表）・ファイル名・URL・ブラウザーの部品を入れない。
// この段階では、音声クリップ・画像クリップを含む Sequence は変換せずに止める（黙って省かない）。

import { validateVideoIndex } from '../media-index/validate-video-index.js';
import { validateProject } from '../project/validate-project.js';
import { colorInterpretationFromIndex, classifyUnknownColor } from '../project/color-interpretation.js';
import { deepFreeze } from '../project/deep-freeze.js';
import { RenderPlanError } from './errors.js';
import { DIAGNOSTIC_CODES, makeDiagnostic, derivePlanStatus } from './diagnostics.js';
import { sourceCoverage } from './source-coverage.js';

/** この変換の版。変換の中身を変えたら上げる。 */
export const COMPILER_VERSION = 'app-render-plan/0.1.0';

/**
 * @typedef {import('./diagnostics.js').RenderDiagnostic} RenderDiagnostic
 * @typedef {import('./diagnostics.js').DiagnosticCode} DiagnosticCode
 * @typedef {{status: 'available', fingerprint: {sizeBytes: number, sha256?: string}} | {status: 'missing'} | {status: 'unresolved'}} AssetResolution
 *   available: storageRef から元の動画のバイト列が見つかった（fingerprint は保存されているバイト列のもの）。
 *   missing: storageRef は分かるがバイト列が無い（→ ASSET_MISSING）。unresolved: storageRef をバイト列に結びつけられない（→ STORAGE_REF_UNRESOLVED）。
 * @typedef {{
 *   resolveAsset: (storageRef: string, assetId: string) => AssetResolution | Promise<AssetResolution>,
 *   loadMediaIndex: (ref: string, key: {assetId: string, streamId: string}) => unknown | Promise<unknown>
 * }} MediaResolver
 *   loadMediaIndex は時刻表（JSON にできる形）か、無ければ null を返す。
 * @typedef {{project: unknown, sequenceId: string, media: MediaResolver}} CompileInput
 */

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 文字列の並べ替え（UTF-16 の単位で比べる。端末の言語設定に左右されない）。 @param {string} a @param {string} b */
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {unknown} e @returns {string} */
const errText = e => (e && typeof e === 'object' && 'message' in e ? String(/** @type {any} */ (e).message) : String(e));

/**
 * 再生計画を作る。
 * @param {CompileInput} input
 * @returns {Promise<any>} 深く freeze した再生計画（render-plan-v1 の形）
 */
export async function compileRenderPlan(input) {
  if (!isObj(input)) throw new RenderPlanError('INPUT_INVALID', '入力がない');
  const { project, sequenceId, media } = input;
  if (typeof sequenceId !== 'string' || sequenceId === '') throw new RenderPlanError('INPUT_INVALID', 'sequenceId は空でない文字列');
  if (!isObj(media) || typeof media.resolveAsset !== 'function' || typeof media.loadMediaIndex !== 'function') {
    throw new RenderPlanError('INPUT_INVALID', 'media に resolveAsset と loadMediaIndex の2つの関数が必要');
  }

  // ---- 1. 編集データの検査。診断に写せない誤りがあれば止める ----
  const pv = validateProject(project);
  const fatal = pv.errors.filter(e => !e.diagnostic);
  if (fatal.length) {
    throw new RenderPlanError('PROJECT_INVALID', '編集データが検査に通らない: ' + fatal.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: fatal.slice(0, 50) });
  }
  const P = /** @type {Record<string, any>} */ (project);
  const seq = P.sequences.find((/** @type {any} */ s) => s.id === sequenceId);
  if (!seq) throw new RenderPlanError('SEQUENCE_NOT_FOUND', 'sequenceId ' + sequenceId + ' の Sequence が無い');

  // ---- 2. この段階で扱わない形 ----
  /** @type {string[]} */
  const unsupported = [];
  for (const t of seq.videoTracks) for (const c of t.clips) if (c.kind !== 'video') unsupported.push(c.kind + ' クリップ ' + c.id);
  for (const t of seq.audioTracks) for (const c of t.clips) unsupported.push(c.kind + ' クリップ ' + c.id);
  if (unsupported.length) {
    throw new RenderPlanError('UNSUPPORTED_IN_THIS_STAGE', 'この段階の変換は映像クリップだけに対応（音声・画像クリップは VS-01c 以降）: ' + unsupported.slice(0, 5).join(', '), { clips: unsupported });
  }

  /** @type {RenderDiagnostic[]} */
  const diagnostics = [];
  /** @param {DiagnosticCode} code @param {import('./diagnostics.js').DiagnosticScope} scope @param {Record<string, unknown>} [parameters] */
  const diag = (code, scope, parameters) => diagnostics.push(makeDiagnostic(code, scope, parameters));

  // 編集データの検査で見つかった、この Sequence の誤りを診断に写す
  /** @type {Set<string>} */
  const omitClipIds = new Set();
  for (const e of pv.errors) {
    const d = /** @type {import('../project/validate-project.js').MappedDiagnostic} */ (e.diagnostic);
    if (d.sequenceId !== sequenceId) continue;
    diag(d.code, d.scope, d.parameters);
    if (d.code === 'STREAM_NOT_FOUND' && d.scope.kind === 'clip') omitClipIds.add(d.scope.id); // 向き・色を決められないので計画に入れない（診断で止める）
  }

  // ---- 3. 映像レイヤー（zOrder 順、同じなら trackId 順）。クリップは開始時刻、同じなら ID 順 ----
  /** @type {Map<string, Record<string, any>>} */
  const assetById = new Map(P.assets.map((/** @type {any} */ a) => [a.id, a]));
  /** @type {{layerEnabled: boolean, clip: Record<string, any>, stream: Record<string, any>}[]} */
  const placed = [];
  const videoLayers = seq.videoTracks.slice()
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.zOrder - b.zOrder || cmpStr(a.id, b.id))
    .map((/** @type {any} */ t) => ({
      trackId: t.id,
      zOrder: t.zOrder,
      enabled: t.enabled,
      clips: t.clips
        .filter((/** @type {any} */ c) => !omitClipIds.has(c.id))
        .slice()
        .sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs || cmpStr(a.id, b.id))
        .map((/** @type {any} */ c) => {
          const asset = /** @type {Record<string, any>} */ (assetById.get(c.assetId));
          const stream = asset.videoStreams.find((/** @type {any} */ s) => s.streamId === c.streamId);
          placed.push({ layerEnabled: t.enabled, clip: c, stream });
          return {
            kind: 'video',
            id: c.id,
            assetId: c.assetId,
            streamId: c.streamId,
            timelineStartUs: c.timelineStartUs,
            timelineEndUs: c.timelineEndUs,
            sourceInUs: c.sourceInUs,
            sourceOutUs: c.sourceOutUs,
            sourceOrientation: stream.sourceOrientation,
            colorInterpretation: stream.colorInterpretation,
            transform: {
              positionX: c.transform.positionX, positionY: c.transform.positionY,
              scaleX: c.transform.scaleX, scaleY: c.transform.scaleY,
              rotationDeg: c.transform.rotationDeg, opacity: c.transform.opacity,
              anchorX: c.transform.anchorX, anchorY: c.transform.anchorY
            }
          };
        })
    }));

  // ---- 4. 音声トラック（この段階ではクリップの無いトラックだけ。order 順、同じなら trackId 順） ----
  const audioTracks = seq.audioTracks.slice()
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order || cmpStr(a.id, b.id))
    .map((/** @type {any} */ t) => ({ trackId: t.id, order: t.order, enabled: t.enabled, muted: t.muted, gain: t.gain, clips: [] }));

  // ---- 5. 素材の依存（assetId 順）と、時刻表の参照（streamId 順） ----
  /** @type {Map<string, Set<string>>} */
  const usedStreams = new Map();
  for (const p of placed) {
    if (!usedStreams.has(p.clip.assetId)) usedStreams.set(p.clip.assetId, new Set());
    /** @type {Set<string>} */ (usedStreams.get(p.clip.assetId)).add(p.clip.streamId);
  }
  /** 使える（検査済みで参照と一致する）時刻表。キーは assetId + "\u0000" + streamId。 @type {Map<string, any>} */
  const currentIndexes = new Map();
  const assetDependencies = [];
  for (const assetId of [...usedStreams.keys()].sort(cmpStr)) {
    const asset = /** @type {Record<string, any>} */ (assetById.get(assetId));
    const fp = { sizeBytes: asset.fingerprint.sizeBytes };
    if (typeof asset.fingerprint.sha256 === 'string') /** @type {any} */ (fp).sha256 = asset.fingerprint.sha256;
    const mediaIndexes = [];

    // 元の動画のバイト列
    /** @type {any} */
    let res;
    try { res = await media.resolveAsset(asset.storageRef, assetId); } catch (e) { res = { status: 'missing', error: errText(e) }; }
    if (!isObj(res) || !['available', 'missing', 'unresolved'].includes(res.status)) throw new RenderPlanError('RESOLVER_INVALID', 'resolveAsset の戻り値が {status: available|missing|unresolved} でない', { assetId });
    if (res.status === 'missing') diag('ASSET_MISSING', { kind: 'asset', id: assetId }, res.error ? { reason: 'resolver-error' } : undefined);
    else if (res.status === 'unresolved') diag('STORAGE_REF_UNRESOLVED', { kind: 'asset', id: assetId });
    else {
      const got = res.fingerprint;
      if (!isObj(got) || !Number.isSafeInteger(got.sizeBytes)) throw new RenderPlanError('RESOLVER_INVALID', 'resolveAsset の fingerprint.sizeBytes が整数でない', { assetId });
      /** @type {string[]} */
      const why = [];
      if (got.sizeBytes !== asset.fingerprint.sizeBytes) why.push('sizeBytes');
      if (typeof asset.fingerprint.sha256 === 'string') {
        if (typeof got.sha256 !== 'string') why.push('sha256-unverifiable'); // 保存側で SHA-256 が分からなければ、同じバイト列だと言えない
        else if (got.sha256.toLowerCase() !== asset.fingerprint.sha256.toLowerCase()) why.push('sha256');
      }
      if (why.length) diag('ASSET_FINGERPRINT_MISMATCH', { kind: 'asset', id: assetId }, { fields: why });
    }

    // ストリームごとの時刻表
    for (const streamId of [.../** @type {Set<string>} */ (usedStreams.get(assetId))].sort(cmpStr)) {
      const scope = { kind: /** @type {'stream'} */ ('stream'), id: streamId };
      const ref = (asset.mediaIndexes || []).find((/** @type {any} */ r) => r.streamId === streamId);
      if (!ref) { diag('MEDIA_INDEX_MISSING', scope, { assetId, streamId, reason: 'no-reference' }); continue; }
      mediaIndexes.push({ streamId, ref: ref.ref, indexVersion: ref.indexVersion, parserId: ref.parserId, parserVersion: ref.parserVersion, assetFingerprint: ref.assetFingerprint });
      /** @type {unknown} */
      let ix;
      try { ix = await media.loadMediaIndex(ref.ref, { assetId, streamId }); } catch (e) { diag('MEDIA_INDEX_MISSING', scope, { assetId, streamId, reason: 'load-error' }); continue; }
      if (ix === null || ix === undefined) { diag('MEDIA_INDEX_MISSING', scope, { assetId, streamId, reason: 'not-found' }); continue; }
      const iv = validateVideoIndex(ix);
      if (!iv.valid) { diag('MEDIA_INDEX_MISSING', scope, { assetId, streamId, reason: 'invalid', errorCodes: [...new Set(iv.errors.map(e => e.code))].slice(0, 10) }); continue; }
      const X = /** @type {Record<string, any>} */ (ix);
      /** @type {string[]} */
      const stale = [];
      if (X.indexVersion !== ref.indexVersion) stale.push('indexVersion');
      if (X.parserId !== ref.parserId) stale.push('parserId');
      if (X.parserVersion !== ref.parserVersion) stale.push('parserVersion');
      if (X.assetFingerprint !== ref.assetFingerprint) stale.push('assetFingerprint');
      if (X.assetId !== assetId) stale.push('assetId');
      if (X.streamId !== streamId) stale.push('streamId');
      if (stale.length) { diag('MEDIA_INDEX_STALE', scope, { assetId, streamId, fields: stale }); continue; }
      currentIndexes.set(assetId + '\u0000' + streamId, ix);
    }
    assetDependencies.push({ assetId, assetType: asset.kind, storageRef: asset.storageRef, fingerprint: fp, mediaIndexes });
  }

  // ---- 6. クリップごと: すき間（使う区間）と色。表示されるレイヤー（enabled）のクリップだけ ----
  for (const p of placed) {
    if (!p.layerEnabled) continue;
    const c = p.clip, scope = { kind: /** @type {'clip'} */ ('clip'), id: c.id };
    const ix = currentIndexes.get(c.assetId + '\u0000' + c.streamId);
    if (ix && c.sourceInUs < c.sourceOutUs) {
      const cov = sourceCoverage(ix, c.sourceInUs, c.sourceOutUs);
      if (cov.uncovered.length) diag('PTS_GAP_UNRESOLVED', scope, { assetId: c.assetId, streamId: c.streamId, uncoveredSourceRangesUs: cov.uncovered.slice(0, 20).map(r => [r.startUs, r.endUs]) });
      if (cov.crossesSegmentBoundary) diag('PTS_DISCONTINUITY', scope, { assetId: c.assetId, streamId: c.streamId, segmentIndexes: cov.segmentsUsed });
    }
    const ci = p.stream.colorInterpretation;
    const colorParams = { assetId: c.assetId, streamId: c.streamId, colorInterpretation: ci };
    if (ix && colorInterpretationFromIndex(ix) !== ci) {
      // 編集データの記録と、時刻表の色の記録が食い違う
      diag('UNKNOWN_COLOR_INTERPRETATION', scope, { ...colorParams, reason: 'project-index-mismatch', fromMediaIndex: colorInterpretationFromIndex(ix) });
    } else if (ci === 'hdr-pq' || ci === 'hdr-hlg') {
      diag('UNSUPPORTED_HDR_SOURCE', scope, colorParams);
    } else if (ci === 'unknown') {
      if (ix && classifyUnknownColor(ix) === 'unsupported') diag('UNSUPPORTED_COLOR_ENCODING', scope, { ...colorParams, primaries: ix.colorDecision.primaries, transfer: ix.colorDecision.transfer, matrix: ix.colorDecision.matrix, range: ix.colorDecision.range });
      else diag('UNKNOWN_COLOR_INTERPRETATION', scope, colorParams);
    }
  }

  // ---- 7. 長さ・診断の並び・planStatus ----
  let durationUs = 0;
  for (const l of videoLayers) for (const c of l.clips) if (c.timelineEndUs > durationUs) durationUs = c.timelineEndUs;
  const order = (/** @type {RenderDiagnostic} */ d) => DIAGNOSTIC_CODES.indexOf(d.code);
  /** @param {RenderDiagnostic} d */
  const key = d => JSON.stringify([d.scope ? d.scope.kind : '', d.scope ? d.scope.id : '', d.parameters || null]);
  /** @type {Set<string>} */
  const seen = new Set();
  const sortedDiagnostics = diagnostics
    .filter(d => { const k = d.code + key(d); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => order(a) - order(b) || cmpStr(key(a), key(b)));

  const plan = {
    schemaVersion: 1,
    renderSemanticsVersion: 1,
    projectSchemaVersion: P.schemaVersion,
    projectId: P.projectId,
    projectRevision: P.revision,
    sequenceId: seq.id,
    compilerVersion: COMPILER_VERSION,
    planStatus: derivePlanStatus(sortedDiagnostics),
    sequence: {
      width: seq.width,
      height: seq.height,
      frameRate: { num: seq.frameRate.num, den: seq.frameRate.den },
      audioSampleRate: seq.audioSampleRate,
      audioChannelLayout: seq.audioChannelLayout,
      colorPipeline: { ...seq.colorPipeline }
    },
    durationUs,
    videoLayers,
    audioTracks,
    assetDependencies,
    diagnostics: sortedDiagnostics
  };
  return deepFreeze(plan);
}
