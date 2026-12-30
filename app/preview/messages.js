// 読み込めない理由などを、初心者に分かる日本語にする。コード（code）は記録用にそのまま残す。

/** @type {Record<string, string>} */
const REFUSAL = {
  READ_FAILED: 'ファイルを読み込めませんでした。',
  FILE_TOO_LARGE: 'ファイルが大きすぎます（このページの上限は 200MB です）。',
  MOOV_TOO_LARGE: 'この動画は、内容の一覧（moov）が大きすぎて読めません（上限は 256MB です）。',
  ABORTED: '時刻表づくりを中止しました。',
  SHA256_UNAVAILABLE: 'このページの開き方では、動画の確認に使う計算（SHA-256）が使えません。https のページとして開いてください。',
  NOT_MP4: 'MP4 形式の動画ではないため、読み込めません（MOV などは対象外です）。',
  MALFORMED_MP4: 'MP4 ファイルの中身が壊れているか、想定していない形です。',
  NOT_H264: 'この動画は H.264 形式ではないため、表示しません（HEVC などは対象外です。安全のため、ブラウザーにも渡していません）。',
  FRAGMENTED_MP4: '分割された形の MP4（断片化 MP4）には、まだ対応していません。',
  NO_VIDEO_TRACK: '映像が入っていないファイルです。',
  MULTIPLE_VIDEO_TRACKS: '映像が2本以上入っている動画には、まだ対応していません。',
  MULTIPLE_SAMPLE_DESCRIPTIONS: '途中で形式が変わる動画には、まだ対応していません。',
  NO_SAMPLES: '映像のコマが1つも入っていません。',
  UNSAFE_INTEGER: '動画の時刻の値が大きすぎて、正確に扱えません。',
  PARSER_MISMATCH: '動画の読み取り結果が2つの方法で食い違ったため、止めました。',
  SAMPLE_TABLE_INCONSISTENT: '動画のコマの表が食い違っているため、止めました。',
  UNSUPPORTED_EDIT_LIST: '動画の再生範囲の指定（編集リスト）が、まだ対応していない形です。',
  DUPLICATE_PTS: '同じ時刻のコマが2つある動画のため、止めました。',
  SAMPLE_OVERLAP: 'コマの時刻が重なっている動画のため、止めました。',
  SAMPLE_OUTSIDE_SEGMENT: '再生範囲の外にあるコマがある動画のため、止めました。',
  INDEX_INVALID: '動画の時刻表を正しく作れませんでした。',
  INPUT_INVALID: '読み込みの入力が正しくありません。',
  ORIENTATION_UNSUPPORTED: '動画の向き（回転・反転）が、まだ対応していない形です。',
  SIZE_MISMATCH: '動画の幅・高さの記録が食い違っているため、止めました。',
  FRAME_RATE_REQUIRED: 'コマの間隔が一定でない動画です。速さを推測しないため、表示を止めました。',
  FRAME_RATE_MISMATCH: 'フレームレートの指定が動画と合わないため、止めました。',
  MEDIA_INDEX_INVALID: '動画の時刻表が正しくありません。',
  PROJECT_INVALID: '編集データを正しく作れませんでした。',
  UNSUPPORTED_IN_THIS_STAGE: 'この段階ではまだ扱わない形です。',
  PLAN_BLOCKED: '再生計画で「表示してはいけない」理由が見つかったため、表示しません。',
  UNSUPPORTED_LAYOUT: 'この段階では、クリップ1つ・等速の形だけを表示します。',
  LOAD_TIMEOUT: 'ブラウザーでの動画の読み込みが 15 秒以内に終わりませんでした（自動ではやり直しません）。',
  MEDIA_ERROR: 'ブラウザーがこの動画を開けませんでした（自動ではやり直しません）。',
  CLEANUP_UNCONFIRMED: '前の動画の片付けを確認できませんでした。新しい動画は開きません。ページを再読み込みしてください。',
  CLOSED: '読み込みの途中で閉じられました。',
  BUSY: 'ほかの動画を読み込み中です。'
};

/** @type {Record<string, string>} */
const DIAGNOSTIC = {
  ASSET_MISSING: '動画のデータが見つからない',
  ASSET_FINGERPRINT_MISMATCH: '動画のデータが記録と違う',
  MEDIA_INDEX_MISSING: '時刻表が無い',
  MEDIA_INDEX_STALE: '時刻表が古い',
  PTS_DISCONTINUITY: '時刻のつなぎ目がある',
  PTS_GAP_UNRESOLVED: 'コマの抜けがある',
  UNSUPPORTED_EFFECT: '対応していない効果',
  UNSUPPORTED_TRANSITION: '対応していない切り替え',
  UNSUPPORTED_HDR_SOURCE: 'HDR の動画（色は近似の表示だけ）',
  UNKNOWN_COLOR_INTERPRETATION: '色の情報が分からない',
  UNSUPPORTED_COLOR_ENCODING: '対応していない色の形式',
  UNSUPPORTED_AUDIO_LAYOUT: '対応していない音声のチャンネル',
  AUDIO_LFE_OMITTED: '低音用チャンネルを省略',
  AUDIO_POTENTIAL_CLIPPING: '音割れのおそれ',
  AUDIO_TRIM_UNRESOLVED: '音声の時刻が決められない',
  VIDEO_TRACK_OVERLAP: 'クリップが重なっている',
  DUPLICATE_Z_ORDER: '重ね順が重複している',
  INVALID_CLIP_RANGE: 'クリップの範囲が正しくない',
  UNSUPPORTED_PLAYBACK_RATE: '対応していない再生速度',
  STREAM_NOT_FOUND: '映像が見つからない',
  STORAGE_REF_UNRESOLVED: '動画の置き場所が分からない'
};

/**
 * 診断コードの短い説明（コードも付ける）。
 * @param {string} code
 */
export function diagnosticLabel(code) {
  return (DIAGNOSTIC[code] || '不明な理由') + '（' + code + '）';
}

/**
 * 表示しない理由の文章。
 * @param {string} code
 * @param {Record<string, unknown>} [details]
 */
export function refusalMessage(code, details) {
  let m = REFUSAL[code] || ('この動画は読み込めません（理由のコード: ' + code + '）。');
  const d = details || {};
  if (code === 'PLAN_BLOCKED' && Array.isArray(d.labels) && d.labels.length) m += ' 理由: ' + d.labels.join('、');
  if (code === 'MEDIA_ERROR' && d.mediaErrorCode != null) m += '（エラー番号 ' + String(d.mediaErrorCode) + '）';
  return m;
}
