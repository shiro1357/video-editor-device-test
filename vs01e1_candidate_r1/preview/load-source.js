// 読み込みの前半: バイト列を読む → 時刻表 → 編集データ → 再生計画 → planStatus の確認。
// ここでは Object URL を作らず、video 要素にも触らない（表示してよいかを決めるだけ）。
// H.264 でない動画・planStatus が blocked の動画・コマの間隔が一定でない動画は「表示しない」と返す。
// 保存はしない。鍵（storageRef など）にファイル名・URL・パスを使わない。編集データの名前にも実際のファイル名を入れない。

import { buildVideoIndex, webCryptoSha256 } from '../media-index/build-video-index.js';
import { createSingleClipProject } from '../project/create-project.js';
import { compileRenderPlan } from '../render-plan/compile-render-plan.js';
import { createFrameTimeline } from './frame-timeline.js';
import { refusalMessage, diagnosticLabel } from './messages.js';

/** 編集データ・時刻表の名前に入れる決まった文字（実際のファイル名は入れない）。 */
export const FIXED_DISPLAY_NAME = '動画';
const STREAM_ID = 'video-1';

/**
 * @typedef {{
 *   ok: true,
 *   assetId: string,
 *   index: any, project: any, plan: any,
 *   timeline: ReturnType<typeof createFrameTimeline>,
 *   planStatus: 'ready'|'preview-only',
 *   warnings: {code: string, message: string}[],
 *   omittedAudioTrackCount: number,
 *   summary: Record<string, unknown>
 * }} PreparedSource
 * @typedef {{ok: false, code: string, message: string, details: Record<string, unknown>, stage: 'read'|'index'|'project'|'plan'|'layout'}} RefusedSource
 */

/** @param {unknown} e */
const codeOf = e => (e && typeof e === 'object' && 'code' in e ? String(/** @type {any} */ (e).code) : 'UNKNOWN');
/** @param {unknown} e */
const msgOf = e => (e && typeof e === 'object' && 'message' in e ? String(/** @type {any} */ (e).message) : String(e));

/**
 * @param {{
 *   file: {size: number, arrayBuffer: () => Promise<ArrayBuffer>},
 *   assetId?: string,
 *   sha256?: import('../media-index/build-video-index.js').Sha256Function
 * }} input
 * @returns {Promise<PreparedSource|RefusedSource>}
 */
export async function prepareSource(input) {
  const { file } = input;
  const assetId = input.assetId || 'asset-1';
  const sha256 = input.sha256 || webCryptoSha256;
  /** @param {RefusedSource['stage']} stage @param {string} code @param {Record<string, unknown>} [details] */
  const refuse = (stage, code, details) => /** @type {RefusedSource} */ ({ ok: false, stage, code, message: refusalMessage(code, details), details: details || {} });

  // ---- 1. バイト列を読む ----
  /** @type {ArrayBuffer|null} */
  let buffer;
  try { buffer = await file.arrayBuffer(); } catch (e) { return refuse('read', 'READ_FAILED', { error: msgOf(e) }); }

  // ---- 2. 時刻表（H.264 でなければここで止まる: NOT_H264） ----
  let built;
  try { built = await buildVideoIndex({ buffer, assetId, streamId: STREAM_ID, sha256 }); }
  catch (e) { return refuse('index', codeOf(e), { error: msgOf(e) }); }
  finally { buffer = null; } // 時刻表を作り終えたら、読み込んだバイト列への参照を離す（再生には元の File を使う）
  const { index, diagnostics } = built;
  // 念のため: 時刻表のコーデックが H.264（avc1〜avc4）でなければ止める
  if (typeof index.codec !== 'string' || !/^avc[1-4](\.|$)/.test(index.codec)) return refuse('index', 'NOT_H264', { codec: String(index.codec) });

  // ---- 3. 編集データ ----
  const storageRef = 'session-media:' + assetId;
  const mediaIndexRef = 'session-index:' + assetId + '/' + STREAM_ID;
  let created;
  try {
    created = createSingleClipProject({
      index, diagnostics,
      displayName: FIXED_DISPLAY_NAME, originalFileName: FIXED_DISPLAY_NAME,
      sizeBytes: file.size, storageRef, mediaIndexRef,
      ids: { projectId: 'project-1', sequenceId: 'sequence-1', videoTrackId: 'video-track-1', videoClipId: 'video-clip-1' }
    });
  } catch (e) { return refuse('project', codeOf(e), { error: msgOf(e) }); }
  const { project } = created;

  // ---- 4. 再生計画（素材と時刻表は、ページを開いている間だけメモリーにある） ----
  let plan;
  try {
    plan = await compileRenderPlan({
      project, sequenceId: 'sequence-1',
      media: {
        resolveAsset: (ref) => (ref === storageRef ? { status: 'available', fingerprint: { sizeBytes: file.size, sha256: index.assetFingerprint.slice(7) } } : { status: 'unresolved' }),
        loadMediaIndex: (ref) => (ref === mediaIndexRef ? index : null)
      }
    });
  } catch (e) { return refuse('plan', codeOf(e), { error: msgOf(e) }); }

  // ---- 5. planStatus ----
  if (plan.planStatus === 'blocked') {
    const codes = plan.diagnostics.filter((/** @type {any} */ d) => d.blocksPreview).map((/** @type {any} */ d) => d.code);
    return refuse('plan', 'PLAN_BLOCKED', { diagnosticCodes: codes, labels: codes.map(diagnosticLabel) });
  }
  if (plan.planStatus !== 'ready' && plan.planStatus !== 'preview-only') return refuse('plan', 'PLAN_BLOCKED', { planStatus: String(plan.planStatus) });

  let timeline;
  try { timeline = createFrameTimeline({ plan, index }); }
  catch (e) { return refuse('layout', codeOf(e), { error: msgOf(e) }); }

  /** @type {{code: string, message: string}[]} */
  const warnings = [];
  if (plan.planStatus === 'preview-only') {
    warnings.push({ code: 'COLOR_NOT_ACCURATE', message: '色は正確ではありません（この動画は表示だけ許可されています: ' + plan.diagnostics.filter((/** @type {any} */ d) => d.blocksExport).map((/** @type {any} */ d) => diagnosticLabel(d.code)).join('、') + '）' });
  }
  return {
    ok: true, assetId, index, project, plan, timeline,
    planStatus: plan.planStatus,
    warnings,
    omittedAudioTrackCount: created.omittedAudioTrackCount,
    // 記録に入れてよい要約（ファイル名・パス・指紋・動画の中身は入れない）
    summary: {
      codec: index.codec,
      width: project.sequences[0].width, height: project.sequences[0].height,
      frameRate: timeline.frameRate,
      durationUs: timeline.durationUs,
      frameCount: timeline.frameCount,
      sourceFrameCount: timeline.sourceFrameCount,
      planStatus: plan.planStatus,
      diagnosticCodes: plan.diagnostics.map((/** @type {any} */ d) => d.code),
      colorInterpretation: plan.videoLayers[0].clips[0].colorInterpretation,
      omittedAudioTrackCount: created.omittedAudioTrackCount
    }
  };
}
