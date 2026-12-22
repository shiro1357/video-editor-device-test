// 編集データ（Project Model v1）から再生リスト（playlist/1）を作る。純粋な関数。編集データは変えない。
// 対象: active な Sequence の「最初の映像トラック」の映像クリップだけ。
// 今回の対象外（黙って無視せず、code つきのエラーで止める）: 音声トラック、画像クリップ、2 本目以降の映像トラックのクリップ、
// 無効にした映像トラック、既定以外の変形（transform）、1 倍以外の再生速度。
//
// 暫定の決まり（D-051）: 映像クリップの音は、同じ元動画の、同じ区間の埋め込み音声を鳴らす。
// どの動画かは sourceKeyOf(asset) が決める（保存庫の id の取り出し方を、この部品は知らない）。
import { validateProject } from '../project/index.js';
import { PlaybackError } from './errors.js';
import { validatePlaylist, PLAYLIST_FORMAT } from './playlist.js';

/** 既定の変形（edit-core・createSingleClipProject が入れる値）。これ以外は今回は扱わない。 */
export const DEFAULT_TRANSFORM = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });

/** @param {any} t */
const isDefaultTransform = t => t && typeof t === 'object' && Object.keys(t).length === Object.keys(DEFAULT_TRANSFORM).length &&
  Object.entries(DEFAULT_TRANSFORM).every(([k, v]) => t[k] === v);

/**
 * @param {unknown} project 編集データ（Project Model v1）
 * @param {{sourceKeyOf: (asset: any) => string}} opts
 * @returns {import('./playlist.js').Playlist}
 */
export function projectToPlaylist(project, opts) {
  if (!opts || typeof opts.sourceKeyOf !== 'function') throw new PlaybackError('INPUT_INVALID', 'sourceKeyOf（関数）が要る');
  const v = validateProject(project);
  if (!v.valid) throw new PlaybackError('PROJECT_INVALID', '編集データが検査に通らない: ' + v.errors.slice(0, 5).map((/** @type {any} */ e) => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  const p = /** @type {any} */ (project);
  const seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
  if (seq.audioTracks.length > 0) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '音声トラックがある（今回の再生は映像トラックの埋め込み音声だけを鳴らす）', { count: seq.audioTracks.length });
  if (seq.videoTracks.length === 0) throw new PlaybackError('NO_VIDEO_TRACK', '映像トラックが無い');
  const track = seq.videoTracks[0];
  for (const t of seq.videoTracks.slice(1)) {
    if (t.clips.length > 0) throw new PlaybackError('EXTRA_VIDEO_TRACK_UNSUPPORTED', '2 本目以降の映像トラック ' + t.id + ' にクリップがある（今回は最初の映像トラックだけ）', { trackId: t.id });
  }
  if (track.enabled !== true) throw new PlaybackError('TRACK_DISABLED_UNSUPPORTED', '最初の映像トラックが無効になっている', { trackId: track.id });
  const assets = new Map(p.assets.map((/** @type {any} */ a) => [a.id, a]));
  const keys = new Map();
  const clips = track.clips.map((/** @type {any} */ c) => {
    if (c.kind !== 'video') throw new PlaybackError('IMAGE_CLIP_UNSUPPORTED', 'クリップ ' + c.id + ' は ' + c.kind + ' クリップ（今回は映像クリップだけ）', { clipId: c.id });
    if (!isDefaultTransform(c.transform)) throw new PlaybackError('TRANSFORM_UNSUPPORTED', 'クリップ ' + c.id + ' の変形が既定と違う（今回は扱わない）', { clipId: c.id });
    if (c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs) throw new PlaybackError('SPEED_UNSUPPORTED', 'クリップ ' + c.id + ' の再生速度が 1 倍でない', { clipId: c.id });
    if (!keys.has(c.assetId)) {
      const key = opts.sourceKeyOf(assets.get(c.assetId));
      if (typeof key !== 'string' || key.length < 1 || key.length > 1024) throw new PlaybackError('SOURCE_KEY_INVALID', '素材 ' + c.assetId + ' の sourceKey が 1〜1024 文字の文字列でない', { assetId: c.assetId });
      keys.set(c.assetId, key);
    }
    return { clipId: c.id, sourceKey: keys.get(c.assetId), sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs };
  });
  if (clips.length === 0) throw new PlaybackError('PLAYLIST_EMPTY', '最初の映像トラックにクリップが無い');
  const durationUs = Math.max(...clips.map((/** @type {any} */ c) => c.timelineEndUs));
  return validatePlaylist({
    format: PLAYLIST_FORMAT, frameRate: { num: seq.frameRate.num, den: seq.frameRate.den }, width: seq.width, height: seq.height,
    audioSampleRate: seq.audioSampleRate, durationUs, clips
  });
}
