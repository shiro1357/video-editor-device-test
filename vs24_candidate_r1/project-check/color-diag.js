// 「動画を開けませんでした」が色の理由（UNKNOWN_COLOR_INTERPRETATION／UNSUPPORTED_COLOR_ENCODING／UNSUPPORTED_HDR_SOURCE）のとき、
// どの項目がどの出所で欠けたかを調べて返す（VS-01g-color-diag）。表示するだけで、判定は変えない。
// app/preview/load-source.js は失敗時に時刻表・診断を返さないため、ここで同じ部品（時刻表づくり→編集データ→再生計画）を、同じ入れ方で呼び直す。
// 読むのは ftyp と moov だけ（動画の再生・シークはしない）。保存庫の印があれば SHA-256 は計算しない。ここの失敗は握りつぶし、元の失敗の表示・動きは変えない。
// 記録に入れるのは、診断コード・色の値の名前・色の要約だけ（ファイル名・パス・SHA-256・時刻表の全文は入れない）。

import { buildVideoIndexFromFile } from '../media-index/build-video-index-from-file.js';
import { createSingleClipProject } from '../project/create-project.js';
import { compileRenderPlan } from '../render-plan/compile-render-plan.js';
import { summarizeColor, pickColorSummary } from '../media-index-check/color-summary.js';

export const COLOR_BLOCK_CODES = Object.freeze(['UNKNOWN_COLOR_INTERPRETATION', 'UNSUPPORTED_COLOR_ENCODING', 'UNSUPPORTED_HDR_SOURCE']);
// app/preview/load-source.js と同じ入れ方（そこから export されていないので写している。test で同じ診断が出ることを比べる）
const ASSET_ID = 'asset-1', STREAM_ID = 'video-1';
/** ファイルを直接選んだときの、診断だけに使う仮の印（保存・照合には使わない。SHA-256 を全体から計算し直さないため）。 */
export const PLACEHOLDER_FINGERPRINT = 'sha256:' + '0'.repeat(64);

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,23}$/;
const CODE_RE = /^[A-Z][A-Z0-9_]{2,40}$/;
const pickName = (/** @type {any} */ v) => (typeof v === 'string' && NAME_RE.test(v) ? v : null);

/** 開けなかった結果（host.open の失敗）が、色の理由を含むか。 @param {any} open */
export function isColorBlocked(open) {
  const codes = open && open.code === 'PLAN_BLOCKED' && open.details && Array.isArray(open.details.diagnosticCodes) ? open.details.diagnosticCodes : [];
  return codes.some((/** @type {string} */ c) => COLOR_BLOCK_CODES.includes(c));
}

/** 診断の parameters から、記録してよい項目だけ。 @param {any} p */
export function pickDiagnosticParameters(p) {
  p = p && typeof p === 'object' ? p : {};
  return {
    reason: pickName(p.reason), colorInterpretation: pickName(p.colorInterpretation), fromMediaIndex: pickName(p.fromMediaIndex),
    primaries: pickName(p.primaries), transfer: pickName(p.transfer), matrix: pickName(p.matrix), range: pickName(p.range)
  };
}

/**
 * @param {{file: any, fingerprint?: string, build?: typeof buildVideoIndexFromFile}} a fingerprint が無いときは仮の印を使う。
 * @returns {Promise<null|{diagnostics: {code: string, parameters: ReturnType<typeof pickDiagnosticParameters>}[], colorSummary: any}>}
 */
export async function diagnoseColorBlock(a) {
  try {
    const fingerprint = a.fingerprint || PLACEHOLDER_FINGERPRINT;
    const built = await (a.build || buildVideoIndexFromFile)({ file: a.file, assetId: ASSET_ID, streamId: STREAM_ID, fingerprint });
    const { index, diagnostics } = built;
    const storageRef = 'session-media:' + ASSET_ID, mediaIndexRef = 'session-index:' + ASSET_ID + '/' + STREAM_ID;
    const { project } = createSingleClipProject({
      index, diagnostics, displayName: '動画', originalFileName: '動画', sizeBytes: a.file.size, storageRef, mediaIndexRef,
      ids: { projectId: 'project-1', sequenceId: 'sequence-1', videoTrackId: 'video-track-1', videoClipId: 'video-clip-1' }
    });
    const plan = await compileRenderPlan({
      project, sequenceId: 'sequence-1',
      media: {
        resolveAsset: (ref) => (ref === storageRef ? { status: 'available', fingerprint: { sizeBytes: a.file.size, sha256: index.assetFingerprint.slice(7) } } : { status: 'unresolved' }),
        loadMediaIndex: (ref) => (ref === mediaIndexRef ? index : null)
      }
    });
    const diags = plan.diagnostics.filter((/** @type {any} */ d) => COLOR_BLOCK_CODES.includes(d.code) && CODE_RE.test(d.code))
      .map((/** @type {any} */ d) => ({ code: String(d.code), parameters: pickDiagnosticParameters(d.parameters) }));
    return { diagnostics: diags, colorSummary: pickColorSummary(summarizeColor({ index, evidence: diagnostics && diagnostics.color })) };
  } catch (_) {
    return null;
  }
}
