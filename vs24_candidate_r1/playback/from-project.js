// 編集データ（Project Model v1・v1.1）から再生リスト（playlist/1）を作る。純粋な関数。編集データは変えない。
// 対象: active な Sequence の主の映像トラックの映像クリップと、番号 2（v1.1）の文字。番号 1 の結果は、文字を扱う前と同じ。
// 今回の対象外（黙って無視せず、code つきのエラーで止める）: 音声トラック、画像クリップ、2 本目以降の映像トラックのクリップ、
// 無効にした映像トラック、既定以外の変形（transform）、1 倍以外の再生速度。
//
// 暫定の決まり（D-051）: 映像クリップの音は、同じ元動画の、同じ区間の埋め込み音声を鳴らす。
// 番号 2 では、音はクリップとして書いてある。扱うのは次の形だけで、違うもの（効果音・重なる BGM・左右・場面ごとの音量など）は断る。
// - 動画の音: 全部の映像に組の音があり、クリップの設定は既定のまま。トラックの音量・消音は変えてよい（動画全体で 1 つ）。
// - BGM: 場面に付いて動かない（fixed）トラックの、重ならない音。音量とフェードを付けられる。動画の終わりからはみ出す分は、ここで切る。
// 動画の音もそのままで、BGM も無ければ、audio の項目は付けない（番号 1・文字だけの編集は、BGM を扱う前と同じ再生リスト）。
// どの動画かは sourceKeyOf(asset) が決める（保存庫の id の取り出し方を、この部品は知らない）。
import { fitFades, validateAnyProject, validateProject } from '../project/index.js';
import { PlaybackError } from './errors.js';
import { validatePlaylist, PLAYLIST_FORMAT } from './playlist.js';

/** 既定の変形（edit-core・createSingleClipProject が入れる値）。これ以外は今回は扱わない。 */
export const DEFAULT_TRANSFORM = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });

/** @param {any} t */
const isDefaultTransform = t => t && typeof t === 'object' && Object.keys(t).length === Object.keys(DEFAULT_TRANSFORM).length &&
  Object.entries(DEFAULT_TRANSFORM).every(([k, v]) => t[k] === v);

/** 主の映像トラック（番号 1 では最初の映像トラック）。無ければ undefined。 @param {any} seq */
export const mainVideoTrack = seq => (seq.primaryVideoTrackId === undefined ? seq.videoTracks[0] : seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId));

/** 音量などが既定のままか。 @param {any} c */
const isPlainAudio = c => c.gain === 1 && c.pan === 0 && c.fadeInUs === 0 && c.fadeOutUs === 0 && c.muted === false;

/**
 * 番号 2 の音を、再生リストの audio の形にする。扱えない形は、理由つきで止める。
 * @param {any} seq @param {readonly any[]} videos 主のクリップ @param {Map<string, any>} assets @param {(assetId: string) => string} keyOf @param {number} durationUs
 * @returns {{originalGain: number, clips: any[]}|null} 動画の音をそのまま鳴らすだけなら null
 */
function audioOf(seq, videos, assets, keyOf, durationUs) {
  const used = seq.audioTracks.filter((/** @type {any} */ t) => t.clips.length > 0).sort((/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order);
  const own = used.filter((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined)), extra = used.filter((/** @type {any} */ t) => !own.includes(t));
  for (const t of own) {
    if (t.clips.some((/** @type {any} */ c) => c.linkedGroupId === undefined)) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '動画の音のトラックに、別の音がある', { trackId: t.id });
    if (t.enabled !== true || !t.clips.every(isPlainAudio)) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', '場面ごとの音の設定が変えてある', { trackId: t.id });
    if (t.gain !== own[0].gain || t.muted !== own[0].muted) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', '動画の音の設定が 1 つでない', { trackId: t.id });
  }
  // 組の無い映像は、番号 2 では無音。埋め込み音声を鳴らすと、編集データと違う音になる（組があれば、音の形は検査が確かめている）
  for (const c of videos) if (c.kind === 'video' && c.linkedGroupId === undefined && assets.get(c.assetId).audioStreams.length > 0) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', '動画の音を外してある', { clipId: c.id });
  /** @type {any[]} */
  const items = [];
  for (const t of extra) {
    if (t.followMode !== 'fixed') throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '効果音がある', { trackId: t.id });
    if (t.enabled !== true || t.muted !== false || t.gain !== 1) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', 'BGM のトラックの設定が変えてある', { trackId: t.id });
    for (const c of t.clips) {
      if (assets.get(c.assetId).kind !== 'audio' || assets.get(c.assetId).audioStreams[0].streamId !== c.streamId) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '音のファイルの最初の音ではない音がある', { clipId: c.id });
      if (c.pan !== 0 || c.muted !== false) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', 'BGM の左右・消音が変えてある', { clipId: c.id });
      if (c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs) throw new PlaybackError('SPEED_UNSUPPORTED', 'BGM の再生速度が 1 倍でない', { clipId: c.id });
      items.push(c);
    }
  }
  items.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  for (let i = 1; i < items.length; i++) if (items[i].timelineStartUs < items[i - 1].timelineEndUs) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', 'BGM どうしが重なっている', { clipId: items[i].id });
  const clips = items.filter(c => c.timelineStartUs < durationUs).map(c => {
    // 動画の終わりで切り、終わりのフェードを、切った終わりに合わせる
    const timelineEndUs = Math.min(c.timelineEndUs, durationUs), len = timelineEndUs - c.timelineStartUs;
    return { clipId: c.id, sourceKey: keyOf(c.assetId), sourceInUs: c.sourceInUs, sourceOutUs: c.sourceInUs + len, timelineStartUs: c.timelineStartUs, timelineEndUs, gain: c.gain, ...fitFades(c.fadeInUs, c.fadeOutUs, len) };
  });
  const originalGain = !own.length ? 1 : own[0].muted ? 0 : own[0].gain;
  return originalGain === 1 && !clips.length ? null : { originalGain, clips };
}

/** 文字の入ったトラック（再生リストの形）。 @param {any} seq @param {any} main */
function textTracksOf(seq, main) {
  const used = seq.textTracks.filter((/** @type {any} */ t) => t.clips.length > 0);
  for (const t of used) {
    if (t.enabled !== true) throw new PlaybackError('TRACK_DISABLED_UNSUPPORTED', '文字のトラックが無効になっている', { trackId: t.id });
    if (t.zOrder < main.zOrder) throw new PlaybackError('TEXT_BEHIND_UNSUPPORTED', '映像より奥の文字がある', { trackId: t.id });
  }
  return used.map((/** @type {any} */ t) => ({ zOrder: t.zOrder, enabled: true, clips: t.clips }));
}

/**
 * 番号 1 だけを受け取る（番号 2 は PROJECT_INVALID）。文字を出せない画面が、番号 2 を文字なしで黙って再生しないための窓口。
 * @param {unknown} project 編集データ（Project Model v1）
 * @param {{sourceKeyOf: (asset: any) => string}} opts
 * @returns {import('./playlist.js').Playlist}
 */
export const projectToPlaylist = (project, opts) => build(project, opts, validateProject);

/**
 * 番号 1 と 2 の両方を受け取る（編集画面用）。番号 2 の文字は textTracks に入る。
 * @param {unknown} project 編集データ（Project Model v1・v1.1） @param {{sourceKeyOf: (asset: any) => string}} opts @returns {import('./playlist.js').Playlist}
 */
export const anyProjectToPlaylist = (project, opts) => build(project, opts, validateAnyProject);

/** @param {unknown} project @param {{sourceKeyOf: (asset: any) => string}} opts @param {(p: any) => {valid: boolean, errors: any[]}} validate @returns {import('./playlist.js').Playlist} */
function build(project, opts, validate) {
  if (!opts || typeof opts.sourceKeyOf !== 'function') throw new PlaybackError('INPUT_INVALID', 'sourceKeyOf（関数）が要る');
  const v = validate(project);
  if (!v.valid) throw new PlaybackError('PROJECT_INVALID', '編集データが検査に通らない: ' + v.errors.slice(0, 5).map((/** @type {any} */ e) => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  const p = /** @type {any} */ (project);
  const seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
  if (p.schemaVersion === 1) {
    if (seq.audioTracks.length > 0) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '音声トラックがある（今回の再生は映像トラックの埋め込み音声だけを鳴らす）', { count: seq.audioTracks.length });
  }
  if (seq.videoTracks.length === 0) throw new PlaybackError('NO_VIDEO_TRACK', '映像トラックが無い');
  const track = mainVideoTrack(seq);
  for (const t of seq.videoTracks) {
    if (t !== track && t.clips.length > 0) throw new PlaybackError('EXTRA_VIDEO_TRACK_UNSUPPORTED', '2 本目以降の映像トラック ' + t.id + ' にクリップがある（今回は最初の映像トラックだけ）', { trackId: t.id });
  }
  if (track.enabled !== true) throw new PlaybackError('TRACK_DISABLED_UNSUPPORTED', '最初の映像トラックが無効になっている', { trackId: track.id });
  const assets = new Map(p.assets.map((/** @type {any} */ a) => [a.id, a]));
  const keys = new Map();
  /** @param {string} assetId @returns {string} */
  const keyOf = assetId => {
    if (!keys.has(assetId)) {
      const key = opts.sourceKeyOf(assets.get(assetId));
      if (typeof key !== 'string' || key.length < 1 || key.length > 1024) throw new PlaybackError('SOURCE_KEY_INVALID', '素材 ' + assetId + ' の sourceKey が 1〜1024 文字の文字列でない', { assetId });
      keys.set(assetId, key);
    }
    return keys.get(assetId);
  };
  const clips = track.clips.map((/** @type {any} */ c) => {
    if (c.kind !== 'video') throw new PlaybackError('IMAGE_CLIP_UNSUPPORTED', 'クリップ ' + c.id + ' は ' + c.kind + ' クリップ（今回は映像クリップだけ）', { clipId: c.id });
    if (!isDefaultTransform(c.transform)) throw new PlaybackError('TRANSFORM_UNSUPPORTED', 'クリップ ' + c.id + ' の変形が既定と違う（今回は扱わない）', { clipId: c.id });
    if (c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs) throw new PlaybackError('SPEED_UNSUPPORTED', 'クリップ ' + c.id + ' の再生速度が 1 倍でない', { clipId: c.id });
    return { clipId: c.id, sourceKey: keyOf(c.assetId), sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs };
  });
  const textTracks = p.schemaVersion === 2 ? textTracksOf(seq, track) : [];
  // 扱えない音は、場面が 0 個でも断る（だから、PLAYLIST_EMPTY より先に調べる）
  const durationUs = Math.max(0, ...clips.map((/** @type {any} */ c) => c.timelineEndUs));
  const audio = p.schemaVersion === 2 ? audioOf(seq, track.clips, assets, keyOf, durationUs) : null;
  if (clips.length === 0) throw new PlaybackError('PLAYLIST_EMPTY', '最初の映像トラックにクリップが無い');
  return validatePlaylist({
    format: PLAYLIST_FORMAT, frameRate: { num: seq.frameRate.num, den: seq.frameRate.den }, width: seq.width, height: seq.height,
    audioSampleRate: seq.audioSampleRate, durationUs, clips, ...(textTracks.length ? { textTracks } : {}), ...(audio ? { audio } : {})
  });
}
