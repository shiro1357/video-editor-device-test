// できなかった理由・エラーの、短い日本語。code で引く（知らない code でも必ず何か返す）。
/** @type {Readonly<Record<string, string>>} */
export const MESSAGES = Object.freeze({
  // この画面だけの理由
  NO_CLIPS: 'クリップがありません。',
  NO_SELECTION: '先に、帯のクリップをタップして選んでください。',
  NO_CLIP_AT_PLAYHEAD: '再生ヘッドの下にクリップがありません（隙間です）。',
  REORDER_NEEDS_RIPPLE: '並べ替えると隙間が詰まるため、「自動で詰める」がオフの間は使えません。',
  NO_NEIGHBOR: 'その向きには、入れ替えるクリップがありません。',
  TRIM_LIMIT: 'これ以上は動かせません（元の動画の端・隣のクリップ・最短 1 コマ）。',
  TOUCHING: 'タイムラインに触っている間は編集できません。指を離してから押してください。',
  // edit-core（EditError）
  INPUT_INVALID: 'この操作に渡した値が正しくありません。',
  PROJECT_INVALID: '編集データの検査に通らないため、操作を取りやめました。',
  NO_VIDEO_TRACK: '映像を置く場所がありません。',
  TRACK_NOT_FOUND: '映像を置く場所が見つかりません。',
  CLIP_NOT_FOUND: 'そのクリップは、もうありません。',
  DUPLICATE_ID: '内部の番号が重なりました。もう一度押してください。',
  ASSET_CONFLICT: '同じ動画のはずの素材の中身が違うため、足せません。',
  UNSUPPORTED_CLIP_KIND: 'この種類のクリップは、まだ編集できません。',
  UNSUPPORTED_SPEED: '速さを変えたクリップは、まだ編集できません。',
  GAP_POLICY_UNSUPPORTED: '「隙間を残す」のままでは、この操作はできません。',
  SPLIT_OUT_OF_RANGE: '再生ヘッドがクリップの外にあるため、分割できません。',
  ZERO_LENGTH: 'クリップの端では分割できません（長さが 0 になります）。',
  NEGATIVE_TIME: 'いちばん前より前には動かせません。',
  SOURCE_OUT_OF_RANGE: '元の動画の範囲より外には伸ばせません。',
  OVERLAP: '隣のクリップに重なるため、できません。',
  REORDER_MISMATCH: '並べ替えの対象が合いません。もう一度押してください。',
  NO_CHANGE: '変わるところがありません。',
  NOTHING_TO_UNDO: '元に戻すものがありません。',
  NOTHING_TO_REDO: 'やり直すものがありません。',
  // 動画を開くとき
  NOT_H264: 'H.264 以外の動画（HEVC など）は使えません。',
  HDR_UNSUPPORTED: 'HDR の動画は使えません。',
  NOT_MP4: 'MP4 ではない動画は使えません。',
  FRAGMENTED_MP4: 'この作りの MP4（断片化 MP4）は使えません。',
  NO_VIDEO_STREAM: '映像が入っていない動画です。',
  VIDEO_DECODE_UNSUPPORTED: 'この端末では、この動画の映像を再生できません。',
  AUDIO_DECODE_UNSUPPORTED: 'この端末では、この動画の音を再生できません。',
  CHANNEL_LAYOUT_UNSUPPORTED: '音がモノラル・ステレオ以外の動画は使えません。',
  ORIENTATION_UNSUPPORTED: '向きの情報が特殊な動画は使えません。',
  SIZE_MISMATCH: '画素の形が特殊な動画は使えません。',
  SOURCE_OPEN_FAILED: '動画を開けませんでした。',
  MEDIA_NOT_FOUND: '保存庫にその動画がありません。',
  MALFORMED_MP4: 'MP4 の中身が壊れているか、読めない作りです。',
  MULTIPLE_VIDEO_TRACKS: '映像が 2 つ以上入っている動画は使えません。',
  MULTIPLE_SAMPLE_DESCRIPTIONS: '途中で映像の形式が変わる動画は使えません。',
  NO_SAMPLES: '映像のコマが入っていない動画です。',
  MOOV_TOO_LARGE: '動画の目次の部分が大きすぎるため使えません。',
  READ_FAILED: '動画を読み取れませんでした。',
  UNSUPPORTED_EDIT_LIST: '再生開始の調整が特殊な動画は使えません。',
  // 再生
  NO_AUDIO_CONTEXT: 'このブラウザーでは音を出せません。',
  AUDIO_NOT_RUNNING: '音の準備ができませんでした。もう一度「再生」を押してください。',
  INTERRUPTED: '電話・別のアプリなどで音が止められたため、一時停止しました。',
  DECODE_FAILED: '映像または音の取り出しに失敗しました。異常が続くときは、ページを閉じて報告してください。'
});

/** @param {string} code */
export const messageFor = code => MESSAGES[code] || 'できませんでした。';

/** 例外 → code（形だけ確かめる）。 @param {unknown} e */
export function codeOf(e) {
  const x = /** @type {any} */ (e);
  if (x && typeof x.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(x.code)) return x.code;
  if (x && x.name === 'MediaStoreError' && x.kind === 'not-found') return 'MEDIA_NOT_FOUND';
  return 'UNEXPECTED';
}
