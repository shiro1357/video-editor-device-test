// Render Plan v1 §9 の診断の表（21種類）。severity・blocksPreview・blocksExport は仕様の表をそのまま写す。新しいコードは作らない。

/**
 * @typedef {'ASSET_MISSING'|'ASSET_FINGERPRINT_MISMATCH'|'MEDIA_INDEX_MISSING'|'MEDIA_INDEX_STALE'|'PTS_DISCONTINUITY'|'PTS_GAP_UNRESOLVED'|
 *   'UNSUPPORTED_EFFECT'|'UNSUPPORTED_TRANSITION'|'UNSUPPORTED_HDR_SOURCE'|'UNKNOWN_COLOR_INTERPRETATION'|'UNSUPPORTED_COLOR_ENCODING'|
 *   'UNSUPPORTED_AUDIO_LAYOUT'|'AUDIO_LFE_OMITTED'|'AUDIO_POTENTIAL_CLIPPING'|'AUDIO_TRIM_UNRESOLVED'|'VIDEO_TRACK_OVERLAP'|'DUPLICATE_Z_ORDER'|
 *   'INVALID_CLIP_RANGE'|'UNSUPPORTED_PLAYBACK_RATE'|'STREAM_NOT_FOUND'|'STORAGE_REF_UNRESOLVED'} DiagnosticCode
 * @typedef {{kind: 'project'|'sequence'|'track'|'clip'|'asset'|'stream', id: string}} DiagnosticScope
 * @typedef {{code: DiagnosticCode, severity: 'info'|'warning'|'error', scope?: DiagnosticScope, blocksPreview: boolean, blocksExport: boolean, parameters?: Record<string, unknown>}} RenderDiagnostic
 */

/** @type {Readonly<Record<DiagnosticCode, Readonly<{severity: 'warning'|'error', blocksPreview: boolean, blocksExport: boolean}>>>} */
export const DIAGNOSTIC_TABLE = Object.freeze({
  ASSET_MISSING: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  ASSET_FINGERPRINT_MISMATCH: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  MEDIA_INDEX_MISSING: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  MEDIA_INDEX_STALE: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  PTS_DISCONTINUITY: Object.freeze({ severity: 'warning', blocksPreview: false, blocksExport: false }),
  PTS_GAP_UNRESOLVED: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  UNSUPPORTED_EFFECT: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  UNSUPPORTED_TRANSITION: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  UNSUPPORTED_HDR_SOURCE: Object.freeze({ severity: 'warning', blocksPreview: false, blocksExport: true }),
  UNKNOWN_COLOR_INTERPRETATION: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  UNSUPPORTED_COLOR_ENCODING: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  UNSUPPORTED_AUDIO_LAYOUT: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  AUDIO_LFE_OMITTED: Object.freeze({ severity: 'warning', blocksPreview: false, blocksExport: false }),
  AUDIO_POTENTIAL_CLIPPING: Object.freeze({ severity: 'warning', blocksPreview: false, blocksExport: false }),
  AUDIO_TRIM_UNRESOLVED: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  VIDEO_TRACK_OVERLAP: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  DUPLICATE_Z_ORDER: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  INVALID_CLIP_RANGE: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  UNSUPPORTED_PLAYBACK_RATE: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  STREAM_NOT_FOUND: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true }),
  STORAGE_REF_UNRESOLVED: Object.freeze({ severity: 'error', blocksPreview: true, blocksExport: true })
});

/** 表の順（並べ替えの基準にも使う）。 @type {readonly DiagnosticCode[]} */
export const DIAGNOSTIC_CODES = Object.freeze(/** @type {DiagnosticCode[]} */ (Object.keys(DIAGNOSTIC_TABLE)));

/**
 * 表どおりの診断を1つ作る。
 * @param {DiagnosticCode} code @param {DiagnosticScope} [scope] @param {Record<string, unknown>} [parameters]
 * @returns {RenderDiagnostic}
 */
export function makeDiagnostic(code, scope, parameters) {
  const row = DIAGNOSTIC_TABLE[code];
  if (!row) throw new TypeError('v1 に無い診断コード: ' + code);
  /** @type {RenderDiagnostic} */
  const d = { code, severity: row.severity };
  if (scope) d.scope = { kind: scope.kind, id: scope.id };
  d.blocksPreview = row.blocksPreview;
  d.blocksExport = row.blocksExport;
  if (parameters && Object.keys(parameters).length) d.parameters = parameters;
  return d;
}

/**
 * §9 の手順で planStatus を決める。1. blocksPreview があれば blocked。2. なければ blocksExport があれば preview-only。3. それ以外 ready。
 * @param {readonly {blocksPreview: boolean, blocksExport: boolean}[]} diagnostics
 * @returns {'ready'|'preview-only'|'blocked'}
 */
export function derivePlanStatus(diagnostics) {
  if (diagnostics.some(d => d.blocksPreview === true)) return 'blocked';
  if (diagnostics.some(d => d.blocksExport === true)) return 'preview-only';
  return 'ready';
}
