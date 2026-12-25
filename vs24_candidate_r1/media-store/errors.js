// 保存庫のエラー。kind で原因を分ける（記録には kind と原因の name だけを残し、メッセージ・パスは残さない）。
//   aborted            利用者が中止した
//   insufficient-space 取り込み前の空き確認で足りなかった（書き始めていない）
//   quota-exceeded     書き始め・書いている途中・印の書き込みで、容量の上限に達した
//   write-failed       書き込み・確定・印の書き込みに失敗した（容量のほかの理由）
//   read-failed        読み込み元（File）から読めなかった
//   size-mismatch      読んだ量・書いた量が、宣言されたサイズと違う
//   invalid-source     読み込み元の形が違う
//   not-found          指定の ID の動画が無い（未完成を含む）
//   corrupt            印とデータが合わない
//   marker-broken      印の中身が壊れている（JSON として読めない）
//   marker-unreadable  印はあるはずだが、読めなかった
//   unsupported        このブラウザーでは OPFS の書き込みが使えない
export class MediaStoreError extends Error {
  /** @param {string} kind @param {string} message @param {{cause?: any, detail?: Record<string, unknown>}} [o] */
  constructor(kind, message, o = {}) {
    super(message);
    this.name = 'MediaStoreError';
    this.kind = kind;
    this.cause = o.cause;
    this.detail = o.detail || null;
  }
}

/** 記録に残してよい形（kind と、原因の name だけ）。 */
export function describeFailure(/** @type {any} */ e) {
  if (!e) return null;
  return { kind: typeof e.kind === 'string' ? e.kind : 'unknown', causeName: (e.cause && typeof e.cause.name === 'string') ? e.cause.name : (typeof e.name === 'string' ? e.name : null) };
}
