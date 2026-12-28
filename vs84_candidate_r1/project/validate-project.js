// 編集データ（Project Model v1）の検査。
// 仕様: docs/design/project-model-v1.md §3〜§10 と project-model-v1.schema.json（形の検査は JSON Schema 用のパッケージを使わず、ここで手書きする）。
// 今は作れない形（画像・音声・複数トラック・複数クリップ）も、正しい編集データなら誤りにしない。
// JSON から読み戻したものもそのまま検査できる。編集データは変更しない。
//
// 各エラーには、Render Plan v1 §9 の診断コードに対応するものだけ diagnostic（code と scope）を付ける。
// 再生計画への変換（compile-render-plan.js）は、diagnostic の付いたエラーを診断に写し、付いていないエラーがあれば変換を止める。

import { opaqueRefProblem } from './opaque-ref.js';

/**
 * @typedef {'VIDEO_TRACK_OVERLAP'|'DUPLICATE_Z_ORDER'|'INVALID_CLIP_RANGE'|'UNSUPPORTED_PLAYBACK_RATE'|'STREAM_NOT_FOUND'|'UNSUPPORTED_EFFECT'|'UNSUPPORTED_TRANSITION'} MappedDiagnosticCode
 * @typedef {{code: MappedDiagnosticCode, sequenceId: string, scope: {kind: 'sequence'|'track'|'clip', id: string}, parameters?: Record<string, unknown>}} MappedDiagnostic
 * @typedef {{code: string, path: string, message: string, diagnostic?: MappedDiagnostic}} ProjectIssue
 * @typedef {{valid: boolean, errors: ProjectIssue[]}} ProjectValidationResult
 * @typedef {{previousRevision?: number}} ProjectValidationOptions
 */

const ID_MAX = 256;
const NAME_MAX = 1024;
const ORIENTATIONS = ['normal', 'mirror-horizontal', 'rotate-180', 'mirror-vertical', 'transpose', 'rotate-90', 'transverse', 'rotate-270'];
const VIDEO_COLOR = ['rec709-sdr', 'hdr-pq', 'hdr-hlg', 'unknown'];
const IMAGE_COLOR = ['rec709-sdr', 'srgb-sdr', 'hdr-pq', 'hdr-hlg', 'unknown'];
const LAYOUTS = ['mono', 'stereo', '3.0', '5.0', '5.1', 'unknown'];
/** 宣言されたレイアウトのチャンネル数（unknown は数を決めない）。 */
const LAYOUT_CHANNELS = { mono: 1, stereo: 2, '3.0': 3, '5.0': 5, '5.1': 6 };
const COLOR_PIPELINE = { inputPolicy: 'sdr-rec709-srgb-only', workingSpace: 'linear-rec709', outputSpace: 'rec709-sdr', compositing: 'source-over', alphaRepresentation: 'premultiplied' };

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const isSafeUs = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** @param {unknown} v */
const isPosInt = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
/** @param {unknown} v */
const isSafeInt = v => typeof v === 'number' && Number.isSafeInteger(v);
/** @param {unknown} v */
const isFiniteNum = v => typeof v === 'number' && Number.isFinite(v);
/** JSON Schema の minLength / maxLength は文字（コードポイント）の数。 @param {string} s */
const strLen = s => [...s].length;

/**
 * 仕様に無い項目の名前から、Render Plan の診断コードを決める（効果・トランジション・速度の指定は黙って捨てずに診断にする）。
 * @param {string} key @returns {MappedDiagnosticCode|null}
 */
function extensionDiagnostic(key) {
  if (/effect/i.test(key) || /filter/i.test(key) || /keyframe/i.test(key)) return 'UNSUPPORTED_EFFECT';
  if (/transition/i.test(key) || /dissolve|wipe|crossfade/i.test(key)) return 'UNSUPPORTED_TRANSITION';
  if (/speed|playbackRate|reverse|timeRemap/i.test(key)) return 'UNSUPPORTED_PLAYBACK_RATE';
  return null;
}

/**
 * Asset の fingerprint から、時刻表の参照で使う正規の形（sha256:<小文字64桁> か size:<バイト数>）を作る。
 * @param {{sizeBytes: number, sha256?: string}} fp @returns {string}
 */
export function canonicalFingerprintKey(fp) {
  return typeof fp.sha256 === 'string' ? 'sha256:' + fp.sha256.toLowerCase() : 'size:' + fp.sizeBytes;
}

/**
 * 編集データを検査する。
 * @param {unknown} project
 * @param {ProjectValidationOptions} [options] previousRevision を渡すと、revision がその次の値か確かめる（§10 の 10）
 * @returns {ProjectValidationResult}
 */
export function validateProject(project, options = {}) {
  /** @type {ProjectIssue[]} */
  const errors = [];
  /**
   * @param {string} code @param {string} path @param {string} message @param {MappedDiagnostic} [diagnostic]
   */
  const err = (code, path, message, diagnostic) => {
    if (errors.length >= 1000) return;
    /** @type {ProjectIssue} */
    const e = { code, path, message };
    if (diagnostic) e.diagnostic = diagnostic;
    errors.push(e);
  };
  const done = () => ({ valid: errors.length === 0, errors });

  /**
   * 必須の項目と、仕様に無い項目を調べる。
   * @param {Record<string, any>} obj @param {string[]} req @param {string[]} opt @param {string} path
   * @param {{sequenceId: string, kind: 'sequence'|'track'|'clip', id: unknown}} [scope] 効果などを診断に写すときの範囲
   */
  const keys = (obj, req, opt, path, scope) => {
    for (const k of req) if (!(k in obj)) err('MISSING_FIELD', path + '.' + k, k + ' がない');
    for (const k of Object.keys(obj)) {
      if (req.includes(k) || opt.includes(k)) continue;
      const dc = extensionDiagnostic(k);
      if (dc && scope && typeof scope.id === 'string' && scope.id !== '') {
        err('UNSUPPORTED_EXTENSION', path + '.' + k, 'v1 に無い操作 ' + k + '（黙って無視しない）', { code: dc, sequenceId: scope.sequenceId, scope: { kind: scope.kind, id: scope.id }, parameters: { field: k } });
      } else {
        err('UNKNOWN_FIELD', path + '.' + k, '仕様に無い項目 ' + k);
      }
    }
  };
  /** @param {unknown} v @param {string} path @returns {boolean} */
  const id = (v, path) => {
    if (typeof v !== 'string' || strLen(v) < 1 || strLen(v) > ID_MAX) { err('ID_INVALID', path, 'ID は 1〜' + ID_MAX + ' 文字の文字列'); return false; }
    return true;
  };
  /** @param {unknown} v @param {string} path @param {number} [max] */
  const str = (v, path, max) => {
    if (typeof v !== 'string' || strLen(v) < 1 || (max !== undefined && strLen(v) > max)) err('VALUE_INVALID', path, '1' + (max ? '〜' + max : '') + ' 文字の文字列');
  };
  /** @param {unknown} v @param {string} path */
  const safeUs = (v, path) => { if (!isSafeUs(v)) { err('VALUE_INVALID', path, '0 以上の安全な整数（マイクロ秒）'); return false; } return true; };
  /** @param {unknown} v @param {string} path */
  const posInt = (v, path) => { if (!isPosInt(v)) err('VALUE_INVALID', path, '1 以上の安全な整数'); };
  /** @param {unknown} v @param {readonly string[]} list @param {string} path */
  const oneOf = (v, list, path) => { if (typeof v !== 'string' || !list.includes(v)) err('VALUE_INVALID', path, list.join(' / ') + ' のどれか'); };
  /** @param {unknown} v @param {string} path */
  const bool = (v, path) => { if (typeof v !== 'boolean') err('VALUE_INVALID', path, '真偽値'); };
  /** @param {unknown} v @param {string} path */
  const rational = (v, path) => {
    if (!isObj(v)) { err('VALUE_INVALID', path, '{num, den}（正の整数）'); return; }
    keys(v, ['num', 'den'], [], path);
    posInt(v.num, path + '.num'); posInt(v.den, path + '.den');
  };
  /** @param {unknown} v @param {string} path @param {boolean} [isRef] */
  const opaque = (v, path, isRef) => {
    const p = opaqueRefProblem(v);
    if (p) err('OPAQUE_REF_INVALID', path, (isRef ? 'ref' : 'storageRef') + ' は不透明な鍵（パス・URL は不可）: ' + p);
  };

  if (!isObj(project)) { err('NOT_OBJECT', '$', '編集データがオブジェクトでない'); return done(); }
  const P = project;
  keys(P, ['schemaVersion', 'renderSemanticsVersion', 'projectId', 'name', 'revision', 'activeSequenceId', 'assets', 'sequences'], [], '$');
  if (P.schemaVersion !== 1) err('VALUE_INVALID', '$.schemaVersion', 'schemaVersion は 1');
  if (P.renderSemanticsVersion !== 1) err('VALUE_INVALID', '$.renderSemanticsVersion', 'renderSemanticsVersion は 1');
  id(P.projectId, '$.projectId');
  str(P.name, '$.name', NAME_MAX);
  if (!isSafeUs(P.revision)) err('VALUE_INVALID', '$.revision', 'revision は 0 以上の安全な整数');
  else if (options.previousRevision !== undefined && P.revision !== options.previousRevision + 1) err('REVISION_NOT_INCREMENTED', '$.revision', 'revision が前の値（' + options.previousRevision + '）の次でない');
  id(P.activeSequenceId, '$.activeSequenceId');

  // ---- Asset ----
  /** @type {Map<string, Record<string, any>>} */
  const assets = new Map();
  /** @type {Set<string>} */
  const indexRefs = new Set();
  /** Asset → そのストリームの表（検査の途中だけで使う。編集データには書き込まない）。 @type {Map<object, Map<string, {kind: 'video'|'audio', stream: Record<string, any>}>>} */
  const streamsByAsset = new Map();
  if (!Array.isArray(P.assets)) err('VALUE_INVALID', '$.assets', 'assets は配列');
  else P.assets.forEach((/** @type {unknown} */ a, /** @type {number} */ i) => {
    const p = '$.assets[' + i + ']';
    if (!isObj(a)) { err('NOT_OBJECT', p, 'オブジェクトでない'); return; }
    const kind = a.kind;
    const common = ['kind', 'id', 'displayName', 'originalFileName', 'storageRef', 'fingerprint'];
    if (kind === 'video') keys(a, [...common, 'durationUs', 'videoStreams', 'audioStreams'], ['mimeType', 'mediaIndexes'], p);
    else if (kind === 'audio') keys(a, [...common, 'durationUs', 'audioStreams'], ['mimeType', 'mediaIndexes'], p);
    else if (kind === 'image') keys(a, [...common, 'width', 'height', 'sourceOrientation', 'colorInterpretation', 'hasAlpha'], ['mimeType'], p);
    else { err('VALUE_INVALID', p + '.kind', 'kind は video / audio / image'); return; }
    if (id(a.id, p + '.id')) {
      if (assets.has(a.id)) err('DUPLICATE_ID', p + '.id', 'Asset ID ' + a.id + ' が重複（範囲: 編集データ全体）');
      else assets.set(a.id, a);
    }
    str(a.displayName, p + '.displayName', NAME_MAX);
    str(a.originalFileName, p + '.originalFileName', NAME_MAX);
    if ('mimeType' in a) str(a.mimeType, p + '.mimeType');
    opaque(a.storageRef, p + '.storageRef');
    let fpOk = false;
    if (!isObj(a.fingerprint)) err('VALUE_INVALID', p + '.fingerprint', 'fingerprint がない');
    else {
      keys(a.fingerprint, ['sizeBytes'], ['sha256'], p + '.fingerprint');
      fpOk = isSafeUs(a.fingerprint.sizeBytes);
      if (!fpOk) err('VALUE_INVALID', p + '.fingerprint.sizeBytes', '0 以上の安全な整数');
      if ('sha256' in a.fingerprint && (typeof a.fingerprint.sha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(a.fingerprint.sha256))) { err('VALUE_INVALID', p + '.fingerprint.sha256', '64桁の16進'); fpOk = false; }
    }
    if (kind === 'image') {
      posInt(a.width, p + '.width'); posInt(a.height, p + '.height');
      oneOf(a.sourceOrientation, ORIENTATIONS, p + '.sourceOrientation');
      oneOf(a.colorInterpretation, IMAGE_COLOR, p + '.colorInterpretation');
      bool(a.hasAlpha, p + '.hasAlpha');
      return;
    }
    safeUs(a.durationUs, p + '.durationUs');
    /** @type {Map<string, {kind: 'video'|'audio', stream: Record<string, any>}>} */
    const streams = new Map();
    /** @param {unknown} list @param {'video'|'audio'} sk @param {number} min */
    const eachStream = (list, sk, min) => {
      const sp = p + '.' + sk + 'Streams';
      if (!Array.isArray(list)) { err('VALUE_INVALID', sp, sk + 'Streams は配列'); return; }
      if (list.length < min) err('VALUE_INVALID', sp, sk + 'Streams は ' + min + ' 個以上');
      list.forEach((s, j) => {
        const q = sp + '[' + j + ']';
        if (!isObj(s)) { err('NOT_OBJECT', q, 'オブジェクトでない'); return; }
        if (sk === 'video') {
          keys(s, ['streamId', 'streamIndex', 'durationUs', 'width', 'height', 'sourceOrientation', 'colorInterpretation'], ['codec', 'timeBase', 'averageFrameRate', 'isVariableFrameRate'], q);
          posInt(s.width, q + '.width'); posInt(s.height, q + '.height');
          oneOf(s.sourceOrientation, ORIENTATIONS, q + '.sourceOrientation');
          oneOf(s.colorInterpretation, VIDEO_COLOR, q + '.colorInterpretation');
          if ('averageFrameRate' in s) rational(s.averageFrameRate, q + '.averageFrameRate');
          if ('isVariableFrameRate' in s) bool(s.isVariableFrameRate, q + '.isVariableFrameRate');
        } else {
          keys(s, ['streamId', 'streamIndex', 'durationUs', 'sampleRate', 'channelCount', 'channelLayout'], ['codec', 'bitDepth', 'timeBase'], q);
          if (!isPosInt(s.sampleRate) || s.sampleRate > 768000) err('VALUE_INVALID', q + '.sampleRate', '1〜768000 の整数');
          const ccOk = isPosInt(s.channelCount) && s.channelCount <= 64;
          if (!ccOk) err('VALUE_INVALID', q + '.channelCount', '1〜64 の整数');
          oneOf(s.channelLayout, LAYOUTS, q + '.channelLayout');
          const want = /** @type {Record<string, number>} */ (LAYOUT_CHANNELS)[s.channelLayout];
          if (ccOk && want !== undefined && s.channelCount !== want) err('CHANNEL_LAYOUT_MISMATCH', q, 'channelLayout ' + s.channelLayout + ' は ' + want + ' チャンネルだが channelCount は ' + s.channelCount);
          if ('bitDepth' in s && (!isPosInt(s.bitDepth) || s.bitDepth > 64)) err('VALUE_INVALID', q + '.bitDepth', '1〜64 の整数');
        }
        if (!isSafeInt(s.streamIndex) || s.streamIndex < 0) err('VALUE_INVALID', q + '.streamIndex', '0 以上の整数');
        if ('codec' in s) str(s.codec, q + '.codec');
        if ('timeBase' in s) rational(s.timeBase, q + '.timeBase');
        safeUs(s.durationUs, q + '.durationUs');
        if (id(s.streamId, q + '.streamId')) {
          if (streams.has(s.streamId)) err('DUPLICATE_ID', q + '.streamId', 'Stream ID ' + s.streamId + ' が重複（範囲: この Asset の映像・音声の全ストリーム）');
          else streams.set(s.streamId, { kind: sk, stream: s });
        }
      });
    };
    if (kind === 'video') { eachStream(a.videoStreams, 'video', 1); eachStream(a.audioStreams, 'audio', 0); }
    else eachStream(a.audioStreams, 'audio', 1);
    streamsByAsset.set(a, streams);
    if ('mediaIndexes' in a) {
      if (!Array.isArray(a.mediaIndexes)) { err('VALUE_INVALID', p + '.mediaIndexes', 'mediaIndexes は配列'); return; }
      /** @type {Set<string>} */
      const seenStreams = new Set();
      a.mediaIndexes.forEach((/** @type {unknown} */ r, /** @type {number} */ j) => {
        const q = p + '.mediaIndexes[' + j + ']';
        if (!isObj(r)) { err('NOT_OBJECT', q, 'オブジェクトでない'); return; }
        keys(r, ['streamId', 'ref', 'indexVersion', 'parserId', 'parserVersion', 'assetFingerprint'], [], q);
        if (id(r.streamId, q + '.streamId')) {
          if (!streams.has(r.streamId)) err('MEDIA_INDEX_REF_STREAM_NOT_FOUND', q + '.streamId', 'この Asset に streamId ' + r.streamId + ' のストリームが無い');
          if (seenStreams.has(r.streamId)) err('DUPLICATE_MEDIA_INDEX_REF', q + '.streamId', '同じストリームの時刻表の参照が複数ある');
          seenStreams.add(r.streamId);
        }
        if (id(r.ref, q + '.ref')) {
          opaque(r.ref, q + '.ref', true);
          if (indexRefs.has(r.ref)) err('DUPLICATE_MEDIA_INDEX_REF', q + '.ref', '時刻表の ref ' + r.ref + ' が別のストリームでも使われている');
          indexRefs.add(r.ref);
        }
        posInt(r.indexVersion, q + '.indexVersion');
        id(r.parserId, q + '.parserId');
        str(r.parserVersion, q + '.parserVersion');
        str(r.assetFingerprint, q + '.assetFingerprint');
        if (fpOk && typeof r.assetFingerprint === 'string' && r.assetFingerprint !== canonicalFingerprintKey(/** @type {any} */ (a.fingerprint))) {
          err('MEDIA_INDEX_REF_FINGERPRINT_MISMATCH', q + '.assetFingerprint', 'Asset の fingerprint（' + canonicalFingerprintKey(/** @type {any} */ (a.fingerprint)) + '）と違う');
        }
      });
    }
  });

  // ---- Sequence ----
  /** @type {Set<string>} */
  const seqIds = new Set();
  if (!Array.isArray(P.sequences) || P.sequences.length < 1) err('VALUE_INVALID', '$.sequences', 'sequences は1個以上の配列');
  else P.sequences.forEach((/** @type {unknown} */ s, /** @type {number} */ i) => {
    const p = '$.sequences[' + i + ']';
    if (!isObj(s)) { err('NOT_OBJECT', p, 'オブジェクトでない'); return; }
    const seqId = typeof s.id === 'string' ? s.id : '';
    keys(s, ['id', 'name', 'width', 'height', 'frameRate', 'audioSampleRate', 'audioChannelLayout', 'colorPipeline', 'videoTracks', 'audioTracks'], [], p, { sequenceId: seqId, kind: 'sequence', id: seqId });
    if (id(s.id, p + '.id')) {
      if (seqIds.has(s.id)) err('DUPLICATE_ID', p + '.id', 'Sequence ID ' + s.id + ' が重複（範囲: 編集データ全体）');
      seqIds.add(s.id);
    }
    str(s.name, p + '.name');
    posInt(s.width, p + '.width'); posInt(s.height, p + '.height');
    rational(s.frameRate, p + '.frameRate');
    if (!isSafeInt(s.audioSampleRate) || s.audioSampleRate < 8000 || s.audioSampleRate > 192000) err('VALUE_INVALID', p + '.audioSampleRate', '8000〜192000 の整数');
    if (s.audioChannelLayout !== 'stereo') err('VALUE_INVALID', p + '.audioChannelLayout', 'stereo');
    if (!isObj(s.colorPipeline)) err('VALUE_INVALID', p + '.colorPipeline', 'colorPipeline がない');
    else {
      keys(s.colorPipeline, Object.keys(COLOR_PIPELINE), [], p + '.colorPipeline');
      for (const [k, v] of Object.entries(COLOR_PIPELINE)) if (s.colorPipeline[k] !== v) err('VALUE_INVALID', p + '.colorPipeline.' + k, v);
    }
    /** @type {Set<string>} */
    const trackIds = new Set();
    /** @type {Set<string>} */
    const clipIds = new Set();
    /** @param {unknown} v @param {string} path */
    const trackId = (v, path) => {
      if (!id(v, path)) return;
      if (trackIds.has(/** @type {string} */ (v))) err('DUPLICATE_ID', path, 'Track ID ' + v + ' が重複（範囲: この Sequence の映像・音声の全トラック）');
      trackIds.add(/** @type {string} */ (v));
    };
    /** @param {unknown} v @param {string} path */
    const clipId = (v, path) => {
      if (!id(v, path)) return;
      if (clipIds.has(/** @type {string} */ (v))) err('DUPLICATE_ID', path, 'Clip ID ' + v + ' が重複（範囲: この Sequence の全クリップ）');
      clipIds.add(/** @type {string} */ (v));
    };
    /** @param {unknown} t @param {string} path */
    const transform = (t, path) => {
      if (!isObj(t)) { err('VALUE_INVALID', path, 'transform がない'); return; }
      keys(t, ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotationDeg', 'opacity', 'anchorX', 'anchorY'], [], path);
      for (const k of ['positionX', 'positionY', 'rotationDeg']) if (!isFiniteNum(t[k])) err('VALUE_INVALID', path + '.' + k, '有限の数');
      for (const k of ['scaleX', 'scaleY']) if (!isFiniteNum(t[k]) || t[k] <= 0) err('VALUE_INVALID', path + '.' + k, '正の有限の数');
      for (const k of ['opacity', 'anchorX', 'anchorY']) if (!isFiniteNum(t[k]) || t[k] < 0 || t[k] > 1) err('VALUE_INVALID', path + '.' + k, '0〜1 の数');
    };
    /**
     * 参照先と区間を調べる（§10 の 2・3）。
     * @param {Record<string, any>} c @param {string} path @param {'video'|'image'|'audio'} ck
     * @returns {{start: number, end: number}|null} 区間が正しければその区間
     */
    const clipRefsAndRange = (c, path, ck) => {
      const cid = typeof c.id === 'string' ? c.id : '';
      /** @param {MappedDiagnosticCode} code @param {Record<string, unknown>} [parameters] @returns {MappedDiagnostic|undefined} */
      const dg = (code, parameters) => cid ? { code, sequenceId: seqId, scope: { kind: 'clip', id: cid }, parameters } : undefined;
      const tOk = safeUs(c.timelineStartUs, path + '.timelineStartUs') & safeUs(c.timelineEndUs, path + '.timelineEndUs');
      let rangeOk = !!tOk;
      if (tOk && c.timelineStartUs >= c.timelineEndUs) { err('CLIP_RANGE_INVALID', path, 'timelineStartUs < timelineEndUs でない', dg('INVALID_CLIP_RANGE', { field: 'timeline' })); rangeOk = false; }
      id(c.assetId, path + '.assetId');
      const asset = typeof c.assetId === 'string' ? assets.get(c.assetId) : undefined;
      const wantKinds = ck === 'video' ? ['video'] : ck === 'image' ? ['image'] : ['video', 'audio'];
      let stream = null;
      if (typeof c.assetId === 'string' && !asset) err('ASSET_NOT_FOUND', path + '.assetId', 'Asset ' + c.assetId + ' が無い', dg('STREAM_NOT_FOUND', { assetId: c.assetId, streamId: typeof c.streamId === 'string' ? c.streamId : null }));
      else if (asset && !wantKinds.includes(asset.kind)) err('ASSET_KIND_MISMATCH', path + '.assetId', 'Asset ' + c.assetId + ' の種類（' + asset.kind + '）がクリップ（' + ck + '）に合わない', dg('STREAM_NOT_FOUND', { assetId: c.assetId, streamId: typeof c.streamId === 'string' ? c.streamId : null }));
      if (ck === 'image') return rangeOk ? { start: c.timelineStartUs, end: c.timelineEndUs } : null;
      id(c.streamId, path + '.streamId');
      if (asset && wantKinds.includes(asset.kind) && typeof c.streamId === 'string') {
        const ss = streamsByAsset.get(asset);
        const hit = ss ? ss.get(c.streamId) : undefined;
        const want = ck === 'video' ? 'video' : 'audio';
        if (!hit || hit.kind !== want) err('STREAM_NOT_FOUND', path + '.streamId', '(' + c.assetId + ', ' + c.streamId + ') の' + (want === 'video' ? '映像' : '音声') + 'ストリームが無い', dg('STREAM_NOT_FOUND', { assetId: c.assetId, streamId: c.streamId }));
        else stream = hit.stream;
      }
      const sOk = safeUs(c.sourceInUs, path + '.sourceInUs') & safeUs(c.sourceOutUs, path + '.sourceOutUs');
      if (sOk) {
        if (c.sourceInUs > c.sourceOutUs) { err('REVERSE_PLAYBACK', path, 'sourceInUs > sourceOutUs（逆再生は v1 に無い）', dg('UNSUPPORTED_PLAYBACK_RATE', { sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs })); rangeOk = false; }
        else if (c.sourceInUs === c.sourceOutUs) { err('CLIP_RANGE_INVALID', path, 'sourceInUs < sourceOutUs でない（長さ 0）', dg('INVALID_CLIP_RANGE', { field: 'source' })); rangeOk = false; }
        if (stream && isSafeUs(stream.durationUs) && c.sourceOutUs > stream.durationUs) { err('SOURCE_OUT_OF_BOUNDS', path + '.sourceOutUs', 'sourceOutUs がストリームの長さ（' + stream.durationUs + '）を超える', dg('INVALID_CLIP_RANGE', { field: 'source', streamDurationUs: stream.durationUs })); rangeOk = false; }
      } else rangeOk = false;
      return rangeOk ? { start: c.timelineStartUs, end: c.timelineEndUs } : null;
    };

    // VideoTrack
    /** @type {Map<number, string>} */
    const zOrders = new Map();
    if (!Array.isArray(s.videoTracks)) err('VALUE_INVALID', p + '.videoTracks', 'videoTracks は配列');
    else s.videoTracks.forEach((/** @type {unknown} */ t, /** @type {number} */ j) => {
      const tp = p + '.videoTracks[' + j + ']';
      if (!isObj(t)) { err('NOT_OBJECT', tp, 'オブジェクトでない'); return; }
      const tid = typeof t.id === 'string' ? t.id : '';
      keys(t, ['id', 'name', 'zOrder', 'enabled', 'clips'], [], tp, { sequenceId: seqId, kind: 'track', id: tid });
      trackId(t.id, tp + '.id');
      str(t.name, tp + '.name');
      if (!isSafeInt(t.zOrder)) err('VALUE_INVALID', tp + '.zOrder', '安全な整数');
      else if (zOrders.has(t.zOrder)) err('DUPLICATE_Z_ORDER', tp + '.zOrder', 'zOrder ' + t.zOrder + ' がこの Sequence で重複', seqId ? { code: 'DUPLICATE_Z_ORDER', sequenceId: seqId, scope: { kind: 'sequence', id: seqId }, parameters: { zOrder: t.zOrder, trackIds: [zOrders.get(t.zOrder), tid] } } : undefined);
      else zOrders.set(t.zOrder, tid);
      bool(t.enabled, tp + '.enabled');
      if (!Array.isArray(t.clips)) { err('VALUE_INVALID', tp + '.clips', 'clips は配列'); return; }
      /** @type {{start: number, end: number, id: string}[]} */
      const ranges = [];
      t.clips.forEach((/** @type {unknown} */ c, /** @type {number} */ k) => {
        const cp = tp + '.clips[' + k + ']';
        if (!isObj(c)) { err('NOT_OBJECT', cp, 'オブジェクトでない'); return; }
        const cid = typeof c.id === 'string' ? c.id : '';
        const scope = { sequenceId: seqId, kind: /** @type {'clip'} */ ('clip'), id: cid };
        if (c.kind === 'video') keys(c, ['kind', 'id', 'assetId', 'streamId', 'timelineStartUs', 'timelineEndUs', 'sourceInUs', 'sourceOutUs', 'transform'], ['linkedGroupId'], cp, scope);
        else if (c.kind === 'image') keys(c, ['kind', 'id', 'assetId', 'timelineStartUs', 'timelineEndUs', 'transform'], ['linkedGroupId'], cp, scope);
        else { err('VALUE_INVALID', cp + '.kind', '映像トラックのクリップは video / image'); return; }
        clipId(c.id, cp + '.id');
        if ('linkedGroupId' in c) id(c.linkedGroupId, cp + '.linkedGroupId');
        transform(c.transform, cp + '.transform');
        const r = clipRefsAndRange(c, cp, c.kind);
        if (r) ranges.push({ start: r.start, end: r.end, id: cid });
      });
      // 同じトラックの中で重ならない（半開区間なので、くっついているのはよい）
      ranges.sort((a, b) => a.start - b.start || a.end - b.end);
      for (let k = 1; k < ranges.length; k++) {
        if (ranges[k].start < ranges[k - 1].end) {
          err('VIDEO_CLIP_OVERLAP', tp, 'クリップ ' + ranges[k - 1].id + ' と ' + ranges[k].id + ' が重なっている', tid && seqId ? { code: 'VIDEO_TRACK_OVERLAP', sequenceId: seqId, scope: { kind: 'track', id: tid }, parameters: { clipIds: [ranges[k - 1].id, ranges[k].id] } } : undefined);
        }
      }
    });

    // AudioTrack
    /** @type {Set<number>} */
    const orders = new Set();
    if (!Array.isArray(s.audioTracks)) err('VALUE_INVALID', p + '.audioTracks', 'audioTracks は配列');
    else s.audioTracks.forEach((/** @type {unknown} */ t, /** @type {number} */ j) => {
      const tp = p + '.audioTracks[' + j + ']';
      if (!isObj(t)) { err('NOT_OBJECT', tp, 'オブジェクトでない'); return; }
      const tid = typeof t.id === 'string' ? t.id : '';
      keys(t, ['id', 'name', 'order', 'enabled', 'muted', 'gain', 'clips'], [], tp, { sequenceId: seqId, kind: 'track', id: tid });
      trackId(t.id, tp + '.id');
      str(t.name, tp + '.name');
      if (!isSafeInt(t.order)) err('VALUE_INVALID', tp + '.order', '安全な整数');
      else if (orders.has(t.order)) err('DUPLICATE_AUDIO_TRACK_ORDER', tp + '.order', 'order ' + t.order + ' がこの Sequence で重複');
      else orders.add(t.order);
      bool(t.enabled, tp + '.enabled'); bool(t.muted, tp + '.muted');
      if (!isFiniteNum(t.gain) || t.gain < 0) err('GAIN_INVALID', tp + '.gain', '0 以上の有限の数');
      if (!Array.isArray(t.clips)) { err('VALUE_INVALID', tp + '.clips', 'clips は配列'); return; }
      t.clips.forEach((/** @type {unknown} */ c, /** @type {number} */ k) => {
        const cp = tp + '.clips[' + k + ']';
        if (!isObj(c)) { err('NOT_OBJECT', cp, 'オブジェクトでない'); return; }
        if (c.kind !== 'audio') { err('VALUE_INVALID', cp + '.kind', '音声トラックのクリップは audio'); return; }
        const cid = typeof c.id === 'string' ? c.id : '';
        keys(c, ['kind', 'id', 'assetId', 'streamId', 'timelineStartUs', 'timelineEndUs', 'sourceInUs', 'sourceOutUs', 'gain', 'pan', 'fadeInUs', 'fadeOutUs', 'muted'], ['linkedGroupId'], cp, { sequenceId: seqId, kind: 'clip', id: cid });
        clipId(c.id, cp + '.id');
        if ('linkedGroupId' in c) id(c.linkedGroupId, cp + '.linkedGroupId');
        const r = clipRefsAndRange(c, cp, 'audio');
        if (!isFiniteNum(c.gain) || c.gain < 0) err('GAIN_INVALID', cp + '.gain', '0 以上の有限の数');
        if (!isFiniteNum(c.pan) || c.pan < -1 || c.pan > 1) err('PAN_INVALID', cp + '.pan', '−1〜1 の有限の数');
        const fOk = safeUs(c.fadeInUs, cp + '.fadeInUs') & safeUs(c.fadeOutUs, cp + '.fadeOutUs');
        if (fOk && r && c.fadeInUs + c.fadeOutUs > r.end - r.start) err('FADE_TOO_LONG', cp, 'fadeInUs + fadeOutUs がクリップの長さを超える');
        bool(c.muted, cp + '.muted');
      });
    });
  });
  if (typeof P.activeSequenceId === 'string' && Array.isArray(P.sequences) && !seqIds.has(P.activeSequenceId)) err('ACTIVE_SEQUENCE_NOT_FOUND', '$.activeSequenceId', 'activeSequenceId ' + P.activeSequenceId + ' の Sequence が無い');
  return done();
}
