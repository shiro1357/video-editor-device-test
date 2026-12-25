// 再生リスト（playlist/1）の形と検査。純粋な関数（DOM・Web Audio・Mediabunny に触らない）。
// 時刻はすべて整数マイクロ秒、区間は半開区間 [start, end)。再生速度は 1 倍（sourceOut − sourceIn = timelineEnd − timelineStart）。
// 文字（textTracks）は、あるときだけ付く任意の項目。描ける文字だけを通す（描けないものを黙って落とさない）。
// 音の重ね（audio）も、あるときだけ付く任意の項目: originalGain（動画の音の音量。0 は消音）と、clips（BGM。音量とフェードつき。重なってもよい）。
// 無ければ、動画の音をそのまま鳴らすだけ（前の形と同じ）。
// クリップの重なりは不可、隙間は可（隙間は無音・黒）。sourceKey は「どの動画か」を表す不透明な文字列（中身は解釈しない）。
import { PlaybackError } from './errors.js';
import { checkTextTracks } from './text-check.js';

export const PLAYLIST_FORMAT = 'playlist/1';

/** @typedef {{num: number, den: number}} Rational */
/** @typedef {{clipId: string, sourceKey: string, sourceInUs: number, sourceOutUs: number, timelineStartUs: number, timelineEndUs: number}} PlaylistClip */
/** @typedef {PlaylistClip & {gain: number, fadeInUs: number, fadeOutUs: number}} AudioClip */
/** @typedef {{format: 'playlist/1', frameRate: Rational, width: number, height: number, audioSampleRate: number, durationUs: number, clips: PlaylistClip[], textTracks?: import('./text-at.js').TextTracks, audio?: {originalGain: number, clips: AudioClip[]}}} Playlist */

const TOP_KEYS = ['format', 'frameRate', 'width', 'height', 'audioSampleRate', 'durationUs', 'clips', 'textTracks', 'audio'];
const CLIP_KEYS = ['clipId', 'sourceKey', 'sourceInUs', 'sourceOutUs', 'timelineStartUs', 'timelineEndUs'];
const AUDIO_CLIP_KEYS = [...CLIP_KEYS, 'gain', 'fadeInUs', 'fadeOutUs'];

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const isNonNegInt = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** @param {unknown} v */
const isPosInt = v => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
/** @param {unknown} v */
const isGain = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
/** @param {unknown} v */
const isKey = v => typeof v === 'string' && v.length >= 1 && v.length <= 1024;

/**
 * 再生リストを検査し、クリップを開始時刻の順に並べた、深く freeze した写しを返す。不正なら PlaybackError を投げる。
 * @param {unknown} input
 * @returns {Playlist}
 */
export function validatePlaylist(input) {
  if (!isObj(input)) throw new PlaybackError('PLAYLIST_INVALID', '再生リストがオブジェクトでない');
  for (const k of Object.keys(input)) if (!TOP_KEYS.includes(k)) throw new PlaybackError('PLAYLIST_INVALID', '知らない項目: ' + k);
  if (input.format !== PLAYLIST_FORMAT) throw new PlaybackError('PLAYLIST_INVALID', "format は '" + PLAYLIST_FORMAT + "'");
  const fr = input.frameRate;
  if (!isObj(fr) || !isPosInt(fr.num) || !isPosInt(fr.den) || Object.keys(fr).length !== 2) throw new PlaybackError('PLAYLIST_INVALID', 'frameRate は {num, den}（正の整数）');
  if (!isPosInt(input.width) || !isPosInt(input.height)) throw new PlaybackError('PLAYLIST_INVALID', 'width・height は正の整数');
  if (!isPosInt(input.audioSampleRate)) throw new PlaybackError('PLAYLIST_INVALID', 'audioSampleRate は正の整数');
  if (!isNonNegInt(input.durationUs)) throw new PlaybackError('PLAYLIST_INVALID', 'durationUs は 0 以上の整数マイクロ秒');
  if (!Array.isArray(input.clips)) throw new PlaybackError('PLAYLIST_INVALID', 'clips は配列');
  if (input.clips.length === 0) throw new PlaybackError('PLAYLIST_EMPTY', 'クリップが無い');
  const ids = new Set();
  const clipOf = (/** @type {unknown} */ c, /** @type {number} */ i, /** @type {string[]} */ allowed) => {
    if (!isObj(c)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] がオブジェクトでない', { index: i });
    for (const k of Object.keys(c)) if (!allowed.includes(k)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の知らない項目: ' + k, { index: i });
    if (!isKey(c.clipId)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '].clipId は 1〜1024 文字の文字列', { index: i });
    if (!isKey(c.sourceKey)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '].sourceKey は 1〜1024 文字の文字列', { index: i });
    for (const k of ['sourceInUs', 'sourceOutUs', 'timelineStartUs', 'timelineEndUs']) {
      if (!isNonNegInt(c[k])) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '].' + k + ' は 0 以上の整数マイクロ秒', { index: i });
    }
    if (!(c.timelineStartUs < c.timelineEndUs)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + ']: timelineStartUs < timelineEndUs でない', { index: i });
    if (!(c.sourceInUs < c.sourceOutUs)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + ']: sourceInUs < sourceOutUs でない', { index: i });
    if (c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs) throw new PlaybackError('SPEED_UNSUPPORTED', 'clips[' + i + '] の再生速度が 1 倍でない', { index: i });
    if (ids.has(c.clipId)) throw new PlaybackError('DUPLICATE_CLIP_ID', 'clipId が重複: ' + c.clipId, { index: i });
    ids.add(c.clipId);
    return { clipId: c.clipId, sourceKey: c.sourceKey, sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs };
  };
  const clips = input.clips.map((/** @type {unknown} */ c, /** @type {number} */ i) => clipOf(c, i, CLIP_KEYS));
  clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  for (let i = 1; i < clips.length; i++) {
    if (clips[i].timelineStartUs < clips[i - 1].timelineEndUs) throw new PlaybackError('OVERLAP', 'クリップ ' + clips[i - 1].clipId + ' と ' + clips[i].clipId + ' が重なる', { clipIds: [clips[i - 1].clipId, clips[i].clipId] });
  }
  const end = clips[clips.length - 1].timelineEndUs;
  if (input.durationUs !== end) throw new PlaybackError('DURATION_MISMATCH', 'durationUs（' + input.durationUs + '）が最後のクリップの終わり（' + end + '）と違う');
  /** 音の重ね。並びは、始まり → 渡された順（足す順なので変えない）。 @param {any} a */
  const audioOf = a => {
    if (!isObj(a) || Object.keys(a).some(k => k !== 'originalGain' && k !== 'clips') || !isGain(a.originalGain) || !Array.isArray(a.clips)) throw new PlaybackError('PLAYLIST_INVALID', 'audio は {originalGain, clips}');
    const videoKeys = new Set(clips.map(c => c.sourceKey));
    const list = a.clips.map((/** @type {any} */ c, /** @type {number} */ i) => {
      const base = clipOf(c, i, AUDIO_CLIP_KEYS), len = base.timelineEndUs - base.timelineStartUs;
      if (!isGain(c.gain)) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' の gain は 0 以上の数', { index: i });
      if (!isNonNegInt(c.fadeInUs) || !isNonNegInt(c.fadeOutUs) || c.fadeInUs + c.fadeOutUs > len) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' のフェードが長さに収まらない', { index: i });
      if (base.timelineEndUs > end) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' が動画の終わりより後ろに出ている', { index: i });
      if (videoKeys.has(base.sourceKey)) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' の sourceKey が動画と同じ', { index: i });
      return { ...base, gain: c.gain, fadeInUs: c.fadeInUs, fadeOutUs: c.fadeOutUs };
    });
    return { originalGain: a.originalGain, clips: list.sort((/** @type {any} */ x, /** @type {any} */ y) => x.timelineStartUs - y.timelineStartUs) };
  };
  return deepFreeze({
    format: PLAYLIST_FORMAT, frameRate: { num: fr.num, den: fr.den }, width: input.width, height: input.height,
    audioSampleRate: input.audioSampleRate, durationUs: input.durationUs, clips, ...('textTracks' in input ? { textTracks: checkTextTracks(input.textTracks) } : {}),
    ...('audio' in input ? { audio: audioOf(input.audio) } : {})
  });
}

/**
 * クリップの並び（timelineStartUs を 0 から詰める）から再生リストを作る。確認ページの「開始・終わり（秒）」の入力用。
 * @param {{frameRate: Rational, width: number, height: number, audioSampleRate?: number,
 *   pieces: {clipId: string, sourceKey: string, sourceInUs: number, sourceOutUs: number}[]}} o
 * @returns {Playlist}
 */
export function playlistFromPieces(o) {
  if (!isObj(o) || !Array.isArray(o.pieces)) throw new PlaybackError('INPUT_INVALID', 'pieces は配列');
  let t = 0;
  const clips = o.pieces.map(p => {
    const len = p.sourceOutUs - p.sourceInUs;
    const c = { clipId: p.clipId, sourceKey: p.sourceKey, sourceInUs: p.sourceInUs, sourceOutUs: p.sourceOutUs, timelineStartUs: t, timelineEndUs: t + len };
    t += len;
    return c;
  });
  return validatePlaylist({ format: PLAYLIST_FORMAT, frameRate: o.frameRate, width: o.width, height: o.height, audioSampleRate: o.audioSampleRate ?? 48000, durationUs: t, clips });
}

/** @template T @param {T} o @returns {T} */
function deepFreeze(o) {
  if (o && typeof o === 'object') { for (const v of Object.values(o)) deepFreeze(v); Object.freeze(o); }
  return o;
}
