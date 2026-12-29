// 読み込みの前半: バイト列を読む → 時刻表 → 編集データ → 再生計画 → planStatus の確認。
// ここでは Object URL を作らず、video 要素にも触らない（表示してよいかを決めるだけ）。
// H.264 でない動画・planStatus が blocked の動画・コマの間隔が一定でない動画は「表示しない」と返す。
// 保存はしない。鍵（storageRef など）にファイル名・URL・パスを使わない。編集データの名前にも実際のファイル名を入れない。

import { buildVideoIndex, webCryptoSha256 } from '../media-index/build-video-index.js';
import { buildVideoIndexFromFile } from '../media-index/build-video-index-from-file.js';
import { createSingleClipProject } from '../project/create-project.js';
import { compileRenderPlan } from '../render-plan/compile-render-plan.js';
import { createFrameTimeline } from './frame-timeline.js';
import { canAssignColor, applyColorAssignment, isValidAssignment } from './color-assignment.js';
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
 *   file: {size: number, arrayBuffer?: () => Promise<ArrayBuffer>, slice?: (start: number, end: number) => any, stream?: () => ReadableStream<Uint8Array>},
 *   assetId?: string,
 *   fingerprint?: string,
 *   createSha256?: () => {update: (bytes: Uint8Array) => void, digest: () => string},
 *   sha256?: import('../media-index/build-video-index.js').Sha256Function,
 *   colorAssignment?: {range: 'limited'|'full'}
 * }} input
 * @returns {Promise<PreparedSource|RefusedSource>}
 */
export async function prepareSource(input) {
  const file = /** @type {any} */ (input.file);
  const assetId = input.assetId || 'asset-1';
  const sha256 = input.sha256 || webCryptoSha256;
  /** @param {RefusedSource['stage']} stage @param {string} code @param {Record<string, unknown>} [details] */
  const refuse = (stage, code, details) => /** @type {RefusedSource} */ ({ ok: false, stage, code, message: refusalMessage(code, details), details: details || {} });

  // ---- 1〜2. 時刻表（H.264 でなければここで止まる: NOT_H264） ----
  // file.slice があれば（File／Blob）、ftyp と moov だけを読む経路（arrayBuffer() で丸ごとは読まない。VS-01e-2a）。
  // slice が無い偽物（arrayBuffer だけ）は、従来どおり丸ごと読む経路（小さい動画・既存テスト用。MAX_INPUT_BYTES あり）。
  let built;
  // ただし fingerprint も createSha256 も渡されないときは、ファイル全体の SHA-256 を丸ごと読まずに計算できない（preview/ は media-store/ を import しない決まり）ため、従来の経路を使う。
  if (typeof file.slice === 'function' && (input.fingerprint || typeof input.createSha256 === 'function')) {
    try { built = await buildVideoIndexFromFile({ file, assetId, streamId: STREAM_ID, fingerprint: input.fingerprint, createSha256: input.createSha256 }); }
    catch (e) { const code = codeOf(e); return refuse(code === 'READ_FAILED' ? 'read' : 'index', code, { error: msgOf(e) }); }
  } else {
    /** @type {ArrayBuffer|null} */
    let buffer;
    try { buffer = await file.arrayBuffer(); } catch (e) { return refuse('read', 'READ_FAILED', { error: msgOf(e) }); }
    try { built = await buildVideoIndex({ buffer, assetId, streamId: STREAM_ID, sha256 }); }
    catch (e) { return refuse('index', codeOf(e), { error: msgOf(e) }); }
    finally { buffer = null; } // 時刻表を作り終えたら、読み込んだバイト列への参照を離す（再生には元の File を使う）
  }
  const { diagnostics } = built;
  let index = built.index;
  // 念のため: 時刻表のコーデックが H.264（avc1〜avc4）でなければ止める
  if (typeof index.codec !== 'string' || !/^avc[1-4](\.|$)/.test(index.codec)) return refuse('index', 'NOT_H264', { codec: String(index.codec) });

  // ---- 2b. 色の手動指定（任意。渡されたときだけ。渡されないときの動きは今までと同じ） ----
  // 色の情報が丸ごと無い動画だけに許す。ほかの動画に渡されたら、黙って無視せず止める。自動の既定値は無い。
  const colorEvidence = diagnostics && /** @type {any} */ (diagnostics).color;
  const colorAssignable = canAssignColor(index, colorEvidence === undefined ? null : colorEvidence);
  /** @type {'limited'|'full'|null} */
  let assignedRange = null;
  if (input.colorAssignment !== undefined) {
    if (!isValidAssignment(input.colorAssignment) || !colorAssignable) return refuse('index', 'COLOR_NOT_ASSIGNABLE', { colorAssignable });
    try { index = applyColorAssignment(index, input.colorAssignment, colorEvidence === undefined ? null : colorEvidence); }
    catch (e) { return refuse('index', codeOf(e), { colorAssignable }); }
    assignedRange = input.colorAssignment.range;
  }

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
    /** @type {Record<string, unknown>} */
    const details = { diagnosticCodes: codes, labels: codes.map(diagnosticLabel) };
    // 色の理由で止まったとき: 画面が「色の指定の選択欄を出すか」を決めるのに使う
    if (codes.includes('UNKNOWN_COLOR_INTERPRETATION')) details.colorAssignable = colorAssignable;
    return refuse('plan', 'PLAN_BLOCKED', details);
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
  if (assignedRange !== null) {
    warnings.push({ code: 'COLOR_ASSIGNED_BY_USER', message: '色はあなたの指定（BT.709・' + (assignedRange === 'limited' ? '限定' : 'フル') + 'レンジ）で扱っています。色の見え方は確かめていません' });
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
      colorAssignment: assignedRange,
      omittedAudioTrackCount: created.omittedAudioTrackCount
    }
  };
}
