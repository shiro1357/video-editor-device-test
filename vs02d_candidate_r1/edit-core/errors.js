// 編集の核（edit-core）のエラー。code で種類を見分ける（message は人が読むための説明）。

export const EDIT_ERROR_CODES = Object.freeze([
  'INPUT_INVALID',          // 引数の形・値が正しくない
  'PROJECT_INVALID',        // 渡された編集データ、または命令の結果が検査（validateProject）に通らない
  'NO_VIDEO_TRACK',         // 映像トラックが無い
  'TRACK_NOT_FOUND',
  'CLIP_NOT_FOUND',
  'DUPLICATE_ID',           // 新しいクリップ ID が既にある
  'ASSET_CONFLICT',         // 同じ assetId で指紋・ストリームなどが違う素材
  'UNSUPPORTED_CLIP_KIND',  // 映像クリップ以外（段階 2 の最小の版では扱わない）
  'UNSUPPORTED_SPEED',      // 再生速度が 1 倍でないクリップ
  'GAP_POLICY_UNSUPPORTED', // その命令で使えない gapPolicy
  'SPLIT_OUT_OF_RANGE',     // 分割の位置がクリップの内側（開始・終了を除く）でない
  'ZERO_LENGTH',            // 長さ 0 以下になる
  'NEGATIVE_TIME',          // タイムラインの時刻が 0 未満になる
  'SOURCE_OUT_OF_RANGE',    // 元の動画の範囲 [0, durationUs] の外に出る
  'OVERLAP',                // 同じトラックで重なる
  'REORDER_MISMATCH',       // reorderClips の order がトラックのクリップと一致しない
  'NO_CHANGE',              // 命令の結果が今と同じ（履歴に積まない）
  'NOTHING_TO_UNDO',
  'NOTHING_TO_REDO'
]);

/** 種類（code）つきのエラー。 */
export class EditError extends Error {
  /**
   * @param {string} code EDIT_ERROR_CODES のどれか
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'EditError';
    this.code = code;
    /** @type {Record<string, unknown>} */
    this.details = details || {};
  }
}
