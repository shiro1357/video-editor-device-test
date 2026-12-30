// 保存庫の動画を開く・保存データから元の状態に戻す、の手順（DOM を使わない。Node の偽物でテストできる）。
// 部品（保存庫・編集データの保存庫・host・タイムラインの窓口）は呼び出し側が渡す。外部へ接続しない。
//
// 戻す順番（指示書の「読み込み」）:
//   ① 保存庫に mediaRef.storeId の動画があり、sha256・大きさが保存したものと一致する  → 無い: MEDIA_NOT_FOUND／違う: FINGERPRINT_MISMATCH
//   ② File から時刻表を作り直す（保存庫の印の sha256 を fingerprint として渡す。SHA-256 は計算しない） → 失敗: INDEX_FAILED
//   ③ 作った編集データの指紋が、保存した編集データの指紋と一致する                        → 違う: PROJECT_MISMATCH
//   ④ タイムラインの設定（configure）・コマ番号（setFrame）・拡大率（setView）を戻し、映像も同じコマに合わせる → 失敗: TIMELINE_FAILED
// どの失敗でも、保存した枠には一切書かない・消さない（このファイルは projectStore.save / clear を呼ばない）。

import { projectFingerprint } from '../project-store/index.js';
import { diagnoseColorBlock, isColorBlocked } from './color-diag.js';

/** 利用者に見せる文言（専門用語を避ける）。どの失敗にも「枠は残してあります」を入れる。 */
export const KEPT = '保存データ（枠）は残してあります。';
export const MESSAGES = Object.freeze({
  EMPTY: '保存データはまだありません。',
  UNREADABLE: '保存データを読めません。壊れているか、このアプリの版と合わない可能性があります。' + KEPT + '消したいときは、別の「保存データを消す」ボタンを使ってください。',
  MEDIA_NOT_FOUND: '保存したときの動画が、この端末の保存庫に見つかりません（消した・別の保存場所を使っている、などが考えられます）。' + KEPT + '同じ動画を保存庫に取り込み直しても、中身が同じ動画とは限らないので、そのまま戻せるとは限りません。',
  FINGERPRINT_MISMATCH: '保存庫にある動画が、保存したときの動画と違うようです（中身の確認印が合いません）。別の動画に差し替わった可能性があります。' + KEPT,
  INDEX_FAILED: '動画の時刻表を作れなかったため、元の状態に戻せませんでした。' + KEPT,
  PROJECT_MISMATCH: '作り直した編集データが、保存した編集データと合いませんでした（動画の中身が変わった可能性があります）。' + KEPT,
  TIMELINE_FAILED: 'タイムラインを元の位置・拡大率に戻せませんでした。' + KEPT,
  TIMELINE_API_OUTDATED: 'タイムラインが古い版のようです（拡大率の窓口がありません）。ページを再読み込みしてください。' + KEPT
});

/** @param {any} e */
const codeOf = e => (e && typeof e === 'object' && typeof e.kind === 'string' ? e.kind : 'unknown');

/**
 * 保存庫の動画を開く（SHA-256 は計算せず、保存庫の印の値を fingerprint として使う）。
 * expected を渡すとき（保存データから戻すとき）は、印の sha256・大きさが一致するかも確かめ、失敗の文言に「枠は残してあります」を入れる。
 * colorAssignment（VS-01h）を渡すと、その指定つきで開く（色の情報が丸ごと無い動画だけ）。渡さなければ今までと同じ。
 * @param {{mediaStore: any, host: any, storeId: string, expected?: {sha256: string, sizeBytes: number}, colorAssignment?: {range: 'limited'|'full'}|null}} a
 */
export async function openStoredVideo(a) {
  const restoring = !!a.expected;
  let entry, file;
  try { ({ file, entry } = await a.mediaStore.open(a.storeId)); }
  catch (e) { return { ok: /** @type {const} */ (false), code: 'MEDIA_NOT_FOUND', message: restoring ? MESSAGES.MEDIA_NOT_FOUND : '動画が保存庫に見つかりません。一覧を更新してください。', detail: { storeError: codeOf(e) } }; }
  if (a.expected && (entry.sha256 !== a.expected.sha256 || entry.size !== a.expected.sizeBytes)) {
    return { ok: /** @type {const} */ (false), code: 'FINGERPRINT_MISMATCH', message: MESSAGES.FINGERPRINT_MISMATCH, detail: {} };
  }
  const open = await a.host.open(file, { fingerprint: entry.sha256, ...(a.colorAssignment ? { colorAssignment: a.colorAssignment } : {}) });
  if (!open.ok) {
    // 色の理由で止まったときだけ、どの項目が欠けたかを調べて添える（失敗の扱いは変えない。調べられなくても元のまま）
    const colorDiag = isColorBlocked(open) ? await diagnoseColorBlock({ file, fingerprint: entry.sha256 }) : null;
    return { ok: /** @type {const} */ (false), code: 'INDEX_FAILED', message: (restoring ? MESSAGES.INDEX_FAILED : '動画を開けませんでした。') + '（' + open.message + '）', detail: { openCode: open.code, stage: open.stage, colorDiag, colorAssignable: !!(open.details && open.details.colorAssignable === true) } };
  }
  return { ok: /** @type {const} */ (true), open, mediaRef: { storeId: entry.id, sha256: entry.sha256, sizeBytes: entry.size } };
}

/**
 * ファイルを直接選んだとき（保存庫の id が無いので、保存はできない）。SHA-256 はファイル全体から計算する（時間がかかる）。
 * @param {{host: any, file: any, createSha256: () => any, colorAssignment?: {range: 'limited'|'full'}|null}} a
 */
export async function openPickedFile(a) {
  const open = await a.host.open(a.file, { createSha256: a.createSha256, ...(a.colorAssignment ? { colorAssignment: a.colorAssignment } : {}) });
  if (!open.ok) {
    const colorDiag = isColorBlocked(open) ? await diagnoseColorBlock({ file: a.file }) : null;
    return { ok: /** @type {const} */ (false), code: 'INDEX_FAILED', message: open.message, detail: { openCode: open.code, stage: open.stage, colorDiag, colorAssignable: !!(open.details && open.details.colorAssignable === true) } };
  }
  return { ok: /** @type {const} */ (true), open, mediaRef: null };
}

/**
 * 動画を開いたあとのタイムラインへの設定（configure → コマ → 拡大率）。通知は出ない（setFrame・setView は listener を呼ばない）。
 * view を渡さなければ、コマ 0・拡大率はそのまま（新しく動画を開いたとき）。
 * @param {{api: any, open: any, view?: {frame: number, pxPerFrame: number}}} a
 */
export function applyToTimeline(a) {
  const { api, open, view } = a;
  try {
    if (!api) return { ok: false, code: 'TIMELINE_FAILED', message: MESSAGES.TIMELINE_FAILED };
    api.configure({ frameCount: open.controller.timeline.frameCount, frameRate: open.controller.timeline.frameRate });
    if (!view) { api.setFrame(0); return { ok: true, frame: api.getFrame(), pxPerFrame: typeof api.getView === 'function' ? api.getView().pxPerFrame : null }; }
    if (typeof api.setView !== 'function' || typeof api.getView !== 'function') return { ok: false, code: 'TIMELINE_API_OUTDATED', message: MESSAGES.TIMELINE_API_OUTDATED };
    if (api.setFrame(view.frame) !== true) return { ok: false, code: 'TIMELINE_FAILED', message: MESSAGES.TIMELINE_FAILED };
    if (api.setView({ pxPerFrame: view.pxPerFrame }) !== true) return { ok: false, code: 'TIMELINE_FAILED', message: MESSAGES.TIMELINE_FAILED };
    return { ok: true, frame: api.getFrame(), pxPerFrame: api.getView().pxPerFrame };
  } catch (e) {
    return { ok: false, code: 'TIMELINE_FAILED', message: MESSAGES.TIMELINE_FAILED, detail: { name: e && /** @type {any} */ (e).name } };
  }
}

/**
 * 保存データがあれば、元の状態に戻す。枠には書かない・消さない。
 * @param {{projectStore: any, mediaStore: any, host: any, getApi: () => any}} a
 * @returns {Promise<{status: 'empty'|'restored'|'failed', code: string|null, message: string, colorDiag?: any, saved?: {frame: number, pxPerFrame: number}, restored?: {frame: number, pxPerFrame: number|null, videoSeek: string|null, videoFrame: number|null}, open?: any, mediaRef?: any, projectEqual?: boolean}>}
 */
export async function restoreSaved(a) {
  const loaded = await a.projectStore.load();
  if (loaded.status === 'empty') return { status: 'empty', code: null, message: MESSAGES.EMPTY };
  if (loaded.status === 'unreadable') return { status: 'failed', code: 'UNREADABLE', message: MESSAGES.UNREADABLE };
  const rec = loaded.record;
  const saved = { frame: rec.view.frame, pxPerFrame: rec.view.pxPerFrame };

  // ①②
  const o = await openStoredVideo({ mediaStore: a.mediaStore, host: a.host, storeId: rec.mediaRef.storeId, expected: { sha256: rec.mediaRef.sha256, sizeBytes: rec.mediaRef.sizeBytes },
    // 保存されていた色の指定。動画の印が合ったときだけ（合わなければ、この前の手順で止まり、指定は使われない）
    colorAssignment: rec.colorAssignment || null });
  if (!o.ok) return { status: 'failed', code: o.code, message: o.message, saved, colorDiag: (o.detail && o.detail.colorDiag) || null, colorAssignable: !!(o.detail && o.detail.colorAssignable) };

  // ③ 作った編集データの指紋が、保存した編集データの指紋と一致するか（動画の指紋だけでなく、中身全体が同じかも記録する）
  const a1 = projectFingerprint(o.open.source.project), b1 = projectFingerprint(rec.project);
  if (!a1 || !b1 || a1.sha256 !== b1.sha256 || a1.sizeBytes !== b1.sizeBytes) {
    await a.host.close();
    return { status: 'failed', code: 'PROJECT_MISMATCH', message: MESSAGES.PROJECT_MISMATCH, saved };
  }
  const projectEqual = JSON.stringify(o.open.source.project) === JSON.stringify(rec.project);

  // ④
  const t = applyToTimeline({ api: a.getApi(), open: o.open, view: saved });
  if (!t.ok) { await a.host.close(); return { status: 'failed', code: t.code, message: t.message, saved }; }
  // 映像も同じコマに合わせる（タイムラインの setFrame は映像を動かさない）。結果の分類だけ記録する
  let videoSeek = null, videoFrame = null;
  try { const r = await o.open.controller.seekToFrame(t.frame); videoSeek = r && r.classification ? String(r.classification) : null; videoFrame = r && Number.isSafeInteger(r.matchedFrameIndex) ? r.matchedFrameIndex : null; } catch (_) { videoSeek = 'error'; }
  return { status: 'restored', code: null, message: '保存したときの状態に戻しました。', saved, restored: { frame: t.frame, pxPerFrame: t.pxPerFrame, videoSeek, videoFrame }, open: o.open, mediaRef: o.mediaRef, projectEqual };
}

/**
 * 今の状態（開いている動画・タイムライン）を保存する。保存庫から開いた動画のときだけ（mediaRef がある）。
 * @param {{projectStore: any, open: any, mediaRef: {storeId: string, sha256: string, sizeBytes: number}|null, api: any, colorAssignment?: {range: 'limited'|'full'}|null}} a
 */
export async function saveCurrent(a) {
  if (!a.mediaRef || !a.open) return { ok: false, code: 'NOT_FROM_STORE', message: '保存するには、保存庫に取り込んだ動画を開いてください（media-store-probe.html で取り込めます）。' };
  const api = a.api;
  if (!api || typeof api.getView !== 'function') return { ok: false, code: 'TIMELINE_API_OUTDATED', message: MESSAGES.TIMELINE_API_OUTDATED.replace(KEPT, '') };
  const view = { frame: api.getFrame(), pxPerFrame: api.getView().pxPerFrame };
  try {
    const r = await a.projectStore.save({ project: a.open.source.project, mediaRef: a.mediaRef, view, colorAssignment: a.colorAssignment || null });
    return { ok: true, code: 'SAVED', message: '保存しました。', savedAt: r.savedAt, view };
  } catch (e) {
    const kind = codeOf(e);
    return { ok: false, code: kind, view, message: (kind === 'quota-exceeded' ? '端末の容量が足りず保存できませんでした。' : '保存できませんでした。') + '前の保存データは変わっていません。' };
  }
}
