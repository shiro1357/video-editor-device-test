// 編集データの保存庫のエラー。kind で原因を分ける（記録には kind と原因の name だけを残し、メッセージ・パスは残さない）。
//   invalid-input    保存しようとした中身が正しくない（形式・編集データ・動画との結びつき・画面の位置）
//   write-failed     書き込みに失敗した（古い枠は変わらない）
//   quota-exceeded   端末の容量が足りず書けなかった（古い枠は変わらない）
//   read-failed      読み込みに失敗した（枠は消さない）
//   unreadable       保存データが壊れている・形式が違う・指紋が合わない（枠は消さない）
//   unsupported      このブラウザーでは IndexedDB が使えない
//   delete-failed    枠を消せなかった
export class ProjectStoreError extends Error {
  /** @param {string} kind @param {string} message @param {{cause?: any, detail?: Record<string, unknown>}} [o] */
  constructor(kind, message, o = {}) {
    super(message);
    this.name = 'ProjectStoreError';
    this.kind = kind;
    this.cause = o.cause;
    this.detail = o.detail || null;
  }
}

/** 記録に残してよい形（kind と、原因の name だけ）。 */
export function describeStoreFailure(/** @type {any} */ e) {
  if (!e) return null;
  return { kind: typeof e.kind === 'string' ? e.kind : 'unknown', causeName: (e.cause && typeof e.cause.name === 'string') ? e.cause.name : (typeof e.name === 'string' ? e.name : null) };
}
