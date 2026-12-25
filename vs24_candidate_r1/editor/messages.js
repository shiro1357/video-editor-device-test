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
  // 文字
  NO_TEXT_SELECTION: '先に、文字の帯の文字をタップして選んでください。',
  TEXT_NOT_ENTERED: '入力した文は、まだ入っていません（理由は文字の欄に出ています）。直してください。直さずに同じ操作をもう一度すると、前の文のまま進みます。',
  TEXT_EMPTY: '文字が空です。文字を入れてください（いらないときは「文字を消す」）。',
  TEXT_TOO_LONG: '文字が長すぎます（500 字まで）。',
  TEXT_GLYPH_MISSING: '使えない字があります（絵文字・一部の漢字など）。別の字にしてください。',
  TEXT_OVERLAP: '同じ段の別の文字に重なるため、そこへは動かせません。',
  TEXT_TRIM_LIMIT: 'これ以上は動かせません（動画の端・隣の文字・最短 1 コマ）。',
  OUTSIDE_MAIN: '動画の外には置けません。',
  // BGM と動画の音
  NO_BGM_SELECTION: '先に、BGM の帯の BGM をタップして選んでください。',
  BGM_NO_ROOM: '動画の終わりまで BGM があるので、もう 1 つは足せません。今の BGM を短くするか、消してから足してください。',
  BGM_TRIM_LIMIT: 'これ以上は動かせません（元の音の端・動画の端・隣の BGM・最短 1 コマ）。',
  BGM_NEEDS_EDIT: '先に、動画で編集を始めてください。',
  AUDIO_FILE_UNSUPPORTED: 'この音のファイルは使えません。WAV・MP3・M4A（AAC）を選んでください。',
  AUDIO_FILE_CHANNELS: '音がモノラル・ステレオ以外のファイルは、BGM に使えません。',
  AUDIO_FILE_DECODE_UNSUPPORTED: 'この端末では、この音のファイルを再生できません。',
  AUDIO_FILE_HAS_VIDEO: '動画のファイルは BGM に使えません。WAV・MP3・M4A（AAC）を選んでください。',
  AUDIO_INFO_MISSING: '動画の音の情報を読めなかったため、足せませんでした。編集は変わっていません。',
  AUDIO_INFO_CONFLICT: '動画の音の情報が合わないため、足せませんでした。編集は変わっていません。',
  MIGRATION_FAILED: '文字や BGM を入れられる形に変えられませんでした。編集は変わっていません。',
  TEXT_FONT_FAILED: '文字の形（フォント）を読み込めませんでした。文字は消えていませんが、画面に出せず、動画の書き出しもできません。通信できる所でページを開き直してください。',
  TEXT_DRAW_FAILED: '文字を画面に出せませんでした。文字は消えていません。',
  TEXT_NOT_ON_CHECK_PAGE: '文字のある編集は、この確認ページでは試せません。編集画面で書き出してください。',
  // 動画を開くとき
  NOT_H264: 'H.264・HEVC 以外か、中の設定を読めない動画です。別のソフトで H.264 に書き出し直すと使えます。',
  HEVC_OS_BLOCKED: 'この端末では、安全のため HEVC（H.265）の動画を開きません。iPad で開くか、H.264 の動画を使ってください。編集も動画も消していません。',
  HDR_UNSUPPORTED: 'HDR の動画です。設定 → カメラ → ビデオ撮影（名前は変わりえます）で HDR を切って撮ると使えます。',
  DOLBY_VISION_UNSUPPORTED: 'この動画は Dolby Vision（HDR の一種）です。iPad の設定 → カメラ → ビデオ撮影（名前は変わることがあります）で HDR を切って撮ると使えます。',
  BIT_DEPTH_UNSUPPORTED: '色の細かさが 10 ビット以上の動画は使えません。カメラの HDR・Log・ProRes などを切って撮るか、別のソフトで 8 ビットに書き出し直すと使えます。',
  CHROMA_UNSUPPORTED: '色の持ち方が特殊な動画（4:2:2 など）は使えません。別のソフトで、普通の形（4:2:0）に書き出し直すと使えます。',
  NOT_MP4: 'MP4・MOV として読めない動画は使えません（古い作りの MOV も使えません）。',
  FRAGMENTED_MP4: 'この作りの動画（断片化 MP4・MOV）は使えません。',
  NO_VIDEO_STREAM: '映像が入っていない動画です。',
  VIDEO_DECODE_UNSUPPORTED: 'この端末では、この動画の映像を再生できません。',
  AUDIO_DECODE_UNSUPPORTED: 'この端末では、この動画の音を再生できません。',
  CHANNEL_LAYOUT_UNSUPPORTED: '音がモノラル・ステレオ以外の動画は使えません。',
  ORIENTATION_UNSUPPORTED: '向きの情報が特殊な動画は使えません。',
  SIZE_MISMATCH: '画素の形が特殊な動画は使えません。',
  SOURCE_OPEN_FAILED: '動画を開けませんでした。',
  MEDIA_BROKEN: '保存庫の中の動画が、途中で切れています。素材の一覧でこの動画を消して、もう一度取り込んでください。',
  MEDIA_NOT_FOUND: '保存庫にその動画がありません。',
  MALFORMED_MP4: '動画（MP4・MOV）の中身が壊れているか、読めない作りです。',
  MULTIPLE_VIDEO_TRACKS: '映像が 2 つ以上入っている動画は使えません。',
  MULTIPLE_SAMPLE_DESCRIPTIONS: '途中で映像の形式が変わる動画は使えません。',
  NO_SAMPLES: '映像のコマが入っていない動画です。',
  MOOV_TOO_LARGE: '動画の目次の部分が大きすぎるため使えません。',
  READ_FAILED: '動画を読み取れませんでした。',
  UNSUPPORTED_EDIT_LIST: '再生開始の調整が特殊な動画は使えません。',
  SAMPLE_OVERLAP: 'この動画の作り（コマの時刻の書き方）には、まだ対応していません。別のソフトで MP4（H.264）に書き出し直すと、使えることがあります。',
  SAMPLE_OUTSIDE_SEGMENT: '途中から切り出した作りの動画には、まだ対応していません。切り出す前の動画か、別のソフトで MP4（H.264）に書き出し直したものを使ってください。',
  DUPLICATE_PTS: '同じ時刻のコマが 2 つ以上ある動画は使えません。',
  SAMPLE_TABLE_INCONSISTENT: '動画の目次の中身がそろっていないため使えません。壊れているかもしれません。',
  PARSER_MISMATCH: '動画の目次を正しく読み取れたか確かめられないため、使えません。',
  UNSAFE_INTEGER: '動画の時刻の数字が大きすぎるため使えません。',
  INDEX_INVALID: '動画の時刻表が検査に通らないため使えません。',
  MEDIA_INDEX_INVALID: '動画の時刻表が検査に通らないため使えません。',
  SHA256_UNAVAILABLE: 'このブラウザーでは、動画の中身を確かめる計算ができません。',
  FRAME_RATE_REQUIRED: '動画のコマの速さを決められないため使えません。',
  FRAME_RATE_MISMATCH: '動画のコマの速さが、中身と合わないため使えません。',
  OPAQUE_REF_INVALID: '動画の保存場所の情報が正しくないため開けません。',
  ABORTED: '中止しました。',
  // 保存した編集を開くとき
  MEDIA_MISSING: '使っている動画か音が、この端末の保存庫にありません。下の「選び直す」のボタンで選んでください。',
  MEDIA_CHANGED: '動画か音の長さや形式が、保存した編集データと合わないため開けません。',
  STORE_LIST_FAILED: '動画の保存庫を読めませんでした。',
  PROJECT_UNSUPPORTED: 'この画面では扱えない編集データです（効果音・画像・変形など）。',
  AUDIO_TRACK_UNSUPPORTED: '効果音や、重なった BGM のある編集データは、まだ扱えません。',
  IMAGE_CLIP_UNSUPPORTED: '画像のある編集データは、まだ扱えません。',
  EXTRA_VIDEO_TRACK_UNSUPPORTED: '映像を 2 段以上重ねた編集データは、まだ扱えません。',
  TRACK_DISABLED_UNSUPPORTED: '映像や文字を隠した編集データは、まだ扱えません。',
  AUDIO_EDIT_UNSUPPORTED: '場面ごとの音量や、左右・BGM の消音などを変えた編集データは、まだ扱えません。',
  TEXT_UNSUPPORTED: 'この画面では出せない文字が入っている編集データです。',
  TEXT_BEHIND_UNSUPPORTED: '文字を映像の後ろに置いた編集データは、まだ扱えません。',
  TRANSFORM_UNSUPPORTED: '大きさや位置を変えた編集データは、まだ扱えません。',
  SPEED_UNSUPPORTED: '速さを変えたクリップは、まだ再生できません。',
  SLOT_EMPTY: '保存した編集がありません。',
  SLOT_UNREADABLE: '保存した編集を読めません（消してはいません）。',
  SLOT_RETRY: '「続きを開く」で、もう一度試せます。',
  SLOT_BROKEN: '保存した編集を読めません（消してはいません）。中身が壊れているため、押し直しても開けません。',
  SLOT_BROKEN_PREVIOUS: '下の「1 つ前の編集を開く」か、書き出しておいたファイルがあれば「ファイルから開く」で続けられます。',
  SLOT_BROKEN_FILE: '書き出しておいたファイルがあれば、下の「ファイルから開く」で続けられます。',
  LAST_EDIT_FAILED: '閉じる直前の編集が残っていますが、端末の空きが足りないなどの理由で、まだ戻せていません。いらない動画を消してから「続きを開く」を押してください。先にほかの編集を始めると、戻せなくなります。',
  LAST_EDIT_GIVE_UP: '閉じる直前の編集を、まだ戻せません（端末の空きが足りないなど）。いらない動画を消してから「続きを開く」を押してください。このままもう一度押すと、閉じる直前の編集を捨てて、その前に保存した内容を開きます。',
  CONFLICT_FIRST: '別の画面でこの編集が保存されています。先に、下のどちらを残すか選んでください。',
  SLOT_CHANGED: '別の画面で保存が変わりました。もう一度押してください。',
  KEEP_MINE_FAILED: 'この画面の内容を、まだ残せていません（端末の保存を読めませんでした）。もう一度押してください。続くときは「編集をファイルに書き出す」で残せます。',
  UNSAVED_CURRENT: '今の編集を保存できないため、取りやめました。ファイルに書き出してから「片付ける」を押してください。',
  // 編集のファイル
  FILE_TOO_LARGE: 'ファイルが大きすぎます（20 MB まで）。編集のファイルではないようです。',
  FILE_READ_FAILED: 'ファイルを読み取れませんでした。',
  FILE_NOT_JSON: '編集のファイルとして読めません（壊れているか、別の種類のファイルです）。',
  FILE_FORMAT: '編集のファイルではないか、対応していない版です。',
  FILE_FIELDS: '編集のファイルの項目が、決まったものと違います。',
  // 動画の取り込み
  WRONG_SIZE: '別の動画です（大きさが違います）。取り込んでいません。',
  WRONG_MEDIA: '別の動画です（中身が違います）。取り込んだ分は消しました。',
  WRONG_MEDIA_LEFT: '別の動画です（中身が違います）。取り込んだ分を消せませんでした。',
  IMPORT_ABORTED: '取り込みを中止しました。',
  IMPORT_NO_SPACE: '空き容量が足りないため、取り込めませんでした。いらない動画を消してから、もう一度取り込んでください。',
  IMPORT_UNSUPPORTED: 'このブラウザーでは、動画を取り込めません。Safari（iPad は iPadOS）を新しくしてから、もう一度開いてください。',
  IMPORT_FAILED: '動画を取り込めませんでした。',
  DUPLICATE_MEDIA: '同じ動画が、もう入っています。前からある方を使います。',
  DUPLICATE_AUDIO: '同じ音が、もう入っています。前からある方を使います。',
  DUPLICATE_MEDIA_LEFT: '同じ動画が、もう入っています。今取り込んだ分を消せませんでした。素材の一覧の「消す」で消せます。',
  // 動画を消す
  OTHER_IMPORTING: '別の画面で動画を取り込んでいる間は消せません。終わってから押してください。',
  OTHER_EXPORTING: '別の画面で動画を書き出している間は消せません。終わってから押してください。',
  OTHER_EDITING: '別の画面で編集を開いている間は、動画を消せません。その画面を閉じるか「片付ける」を押してから、もう一度押してください。',
  DELETE_FAILED: '動画を消せませんでした。',
  // 再生
  AUDIO_STALLED: '音を読み込めませんでした。もう一度再生を押してください。',
  AUDIO_CLOCK_STOPPED: '音を読み込めませんでした。もう一度再生を押してください。',
  NO_AUDIO_CONTEXT: 'このブラウザーでは音を出せません。',
  AUDIO_NOT_RUNNING: '音の準備ができませんでした。もう一度「再生」を押してください。',
  INTERRUPTED: '電話・別のアプリなどで音が止められたため、一時停止しました。',
  PLAYLIST_EMPTY: '再生するクリップがありません。',
  PLAYLIST_INVALID: '再生の準備に失敗しました（並びの情報が正しくありません）。',
  CLIP_INVALID: '再生の準備に失敗しました（クリップの時刻が正しくありません）。',
  DUPLICATE_CLIP_ID: '再生の準備に失敗しました（クリップの番号が重なっています）。',
  DURATION_MISMATCH: '再生の準備に失敗しました（全体の長さが合いません）。',
  SOURCE_KEY_INVALID: '再生の準備に失敗しました（元の動画が分かりません）。',
  LOOKAHEAD_INVALID: '再生の準備に失敗しました（先読みの長さが正しくありません）。',
  NOT_LOADED: '再生の準備ができていません。もう一度押してください。',
  DESTROYED: '再生の部品は、もう片付けられています。ページを開き直してください。',
  UNEXPECTED: '思わぬ問題が起きて、できませんでした。続くときは、ページを閉じて報告してください。',
  DECODE_FAILED: '映像または音の取り出しに失敗しました。異常が続くときは、ページを閉じて報告してください。'
});

/** @param {string} code */
export const messageFor = code => MESSAGES[code] || 'できませんでした。';

/** 例外 → code（形だけ確かめる）。 @param {unknown} e */
export function codeOf(e) {
  const x = /** @type {any} */ (e);
  if (x && typeof x.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(x.code)) return x.code;
  if (x && x.name === 'MediaStoreError' && x.kind === 'not-found') return 'MEDIA_NOT_FOUND';
  if (x && x.name === 'MediaStoreError' && x.kind === 'corrupt') return 'MEDIA_BROKEN';
  return 'UNEXPECTED';
}

/** 保存できなかった理由（edit-store の status）。 */
const SAVE_REASONS = /** @type {Record<string, string>} */ ({ 'quota-exceeded': '端末の空き容量が足りません。いらない動画を消すと、次の編集のときに保存できます', unsupported: 'このブラウザーでは保存できません。Safari（iPad は iPadOS）を新しくするか、プライベートブラウズをやめて開き直してください。それまでは「編集をファイルに書き出す」で残せます', 'invalid-input': '編集データの検査に通りません', 'write-failed': '書き込みに失敗しました' });
/** @param {string|null} status */
export const saveReason = status => SAVE_REASONS[String(status)] || SAVE_REASONS['write-failed'];

/** 取り込みの失敗（MediaStoreError の kind） → code。 @param {unknown} e */
export function importCodeOf(e) {
  const k = e && /** @type {any} */ (e).name === 'MediaStoreError' ? /** @type {any} */ (e).kind : null;
  if (k === null) return codeOf(e) === 'ABORTED' ? 'IMPORT_ABORTED' : codeOf(e); // 取り込む前の確かめの途中で中止した
  const cause = /** @type {any} */ (e).cause, full = !!cause && (cause.name === 'QuotaExceededError' || cause.code === 22); // 書き始め・印を書くときの容量不足は、kind が write-failed で届く
  if (k === 'unsupported') return 'IMPORT_UNSUPPORTED';
  return k === 'aborted' ? 'IMPORT_ABORTED' : k === 'insufficient-space' || k === 'quota-exceeded' || full ? 'IMPORT_NO_SPACE' : 'IMPORT_FAILED';
}
