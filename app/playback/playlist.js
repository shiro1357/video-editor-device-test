// 再生リスト（playlist/1）の形と検査。純粋な関数（DOM・Web Audio・Mediabunny に触らない）。
// 時刻はすべて整数マイクロ秒、区間は半開区間 [start, end)。映像の場面の速さは 10 %〜10000 %（区間の長さの比。project/speed.js。1 倍でない場面の音は、伸び縮みさせて鳴らす。noSound: true の場面は鳴らさない）。音（audio）は、fromVideo のほかは 1 倍だけ。
// 文字（textTracks）は、あるときだけ付く任意の項目。描ける文字だけを通す（描けないものを黙って落とさない）。
// 音の重ね（audio）も、あるときだけ付く任意の項目: originalGain（動画の音の音量。0 は消音）と、clips（BGM。音量とフェードつき。重なってもよい）。
// 無ければ、動画の音をそのまま鳴らすだけ（前の形と同じ）。
// 場面の音の設定（sound。VS-67）は、既定でない場面にだけ付く: gain（音量 × gainDb。消音は 0）・fadeInUs・fadeOutUs・lengthUs（組の音の長さ）と、あるときだけ pan・channel。BGM・効果音にも、あるときだけ pan・channel が付く。
// 写真の場面（image: true。VS-26）は、sourceInUs が 0 で、sourceOutUs が長さ。元の時刻は無い（形をそろえるための値）。音は無い。写真の無い再生リストには、この項目は付かない。
// 場面の見せ方（transform。VS-40）は、既定でない場面にだけ付く（位置は編集の画面の画素で中央からのずれ、大きさは収まる大きさが 1、回転は時計回りの度）。
// コンパウンド全体の見せ方（compounds）は、あるときだけ付く: [{ids, transform?, look?}]。ids の物をまとめた絵 1 枚に当てる。
// 重ねた写真と動画（overlays。D-091・VS-76）は、あるときだけ付く任意の項目。並びは奥 → 手前。動画の絵の上、文字の下に描く。同じ時間に重なってよい。
// 動画は video: true と sourceInUs・sourceOutUs を持つ（同じ時刻には OVERLAY_VIDEO_LIMIT 本まで）。主の映像より奥のものは below（主から見た段の番号。負の数）を持つ。
// 主の映像より奥の文字は belowTextTracks（zOrder は主から見た番号。負の数）。
// 重ねた絵より奥の文字（主より手前）も belowTextTracks に正の番号で入れ、そのときは手前の絵に above（正の数）を付けて、番号の順に重ねる。重ねた動画の音は、audio の fromVideo: true のクリップ（動画のファイルから読む）。
// 混ぜ合わせ（crossfadeInUs）がある場面は、その分だけ前の場面に重なる。暗くなる切り替え（fadeInUs・fadeOutUs）も、ある場面にだけ付く。黒からの明るさの変化で、長さの合計は場面の長さまで。
// 番号 5 の見た目（VS-64）は、値のある項目だけが付く: 場面の look・keyframes・animation・transitionType、transform の opacity・anchorX・anchorY、重ねた写真の look・keyframes・animation、全体の fit（cover）・background（transparent）。
// クリップの重なりは不可、隙間は可（隙間は無音・黒）。sourceKey は「どの動画か」を表す不透明な文字列（中身は解釈しない）。
import { PlaybackError } from './errors.js';
import { checkTextTracks } from './text-check.js';
import { tachieListOf } from './tachie-check.js';
import { AUDIO_EFFECT_LIMIT, AUDIO_EFFECTS, KEYFRAME_LOOPS, effectsTooHeavy, curveProblem, noiseProblems, isPlayableSpeed, isSpeedChanged, reverseTooLong, isBackgroundColor } from '../project/index.js';

export const PLAYLIST_FORMAT = 'playlist/1';
/** 同じ時刻に重ねられる動画の本数（主の映像のほかに解読する数。実験的な初期値）。 */
export const OVERLAY_VIDEO_LIMIT = 2;

/** @typedef {{num: number, den: number}} Rational */
/** @typedef {{clipId: string, sourceKey: string, sourceInUs: number, sourceOutUs: number, timelineStartUs: number, timelineEndUs: number, noSound?: true, image?: true, look?: any, keyframes?: any, animation?: any, transitionType?: string, sound?: {gain: number, fadeInUs: number, fadeOutUs: number, lengthUs: number, pan?: number, channel?: string}, transform?: import('./draw-scene.js').SceneTransform, fadeInUs?: number, fadeOutUs?: number, crossfadeInUs?: number}} PlaylistClip */
/** @typedef {PlaylistClip & {gain: number, fadeInUs: number, fadeOutUs: number, pan?: number, channel?: string}} AudioClip */
/** @typedef {{clipId: string, sourceKey: string, timelineStartUs: number, timelineEndUs: number, transform: import('./draw-scene.js').SceneTransform, look?: any, keyframes?: any, animation?: any}} Overlay 重ねた写真 */
/** @typedef {{format: 'playlist/1', frameRate: Rational, width: number, height: number, audioSampleRate: number, durationUs: number, clips: PlaylistClip[], fit?: 'cover', background?: string, overlays?: Overlay[], textTracks?: import('./text-at.js').TextTracks, audio?: {originalGain: number, clips: AudioClip[]}}} Playlist */

const TOP_KEYS = ['format', 'frameRate', 'width', 'height', 'audioSampleRate', 'durationUs', 'clips', 'textTracks', 'belowTextTracks', 'overlays', 'audio', 'fit', 'background', 'tachie', 'compounds'];
const LOOK_KEYS = ['look', 'keyframes', 'animation'];
const OVERLAY_KEYS = ['clipId', 'sourceKey', 'timelineStartUs', 'timelineEndUs', 'transform', 'video', 'sourceInUs', 'sourceOutUs', 'below', 'above', 'reversed', 'speedCurve', 'keyframeLoop', ...LOOK_KEYS];
const CLIP_KEYS = ['clipId', 'sourceKey', 'sourceInUs', 'sourceOutUs', 'timelineStartUs', 'timelineEndUs'];
const AUDIO_CLIP_KEYS = [...CLIP_KEYS, 'gain', 'fadeInUs', 'fadeOutUs', 'pan', 'channel', 'fromVideo', 'effects', 'reversed', 'speedCurve', 'noiseReduction'];
const SOUND_KEYS = ['gain', 'fadeInUs', 'fadeOutUs', 'lengthUs', 'pan', 'channel', 'effects'];
const CHANNELS = ['left', 'right', 'swap'];
const VIDEO_CLIP_KEYS = [...CLIP_KEYS, 'noSound', 'image', 'transform', 'fadeInUs', 'fadeOutUs', 'crossfadeInUs', ...LOOK_KEYS, 'transitionType', 'sound', 'reversed', 'cover', 'speedCurve', 'keyframeLoop', 'noiseReduction'];
const TRANSFORM_KEYS = ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotationDeg'];
/** 既定と違うときだけ付く（0〜1） */
const OPTIONAL_TRANSFORM_KEYS = ['opacity', 'anchorX', 'anchorY'];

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
/** pan・channel があるなら、正しいか。 @param {any} c */
const sidesOk = c => (!('pan' in c) || (Number.isFinite(c.pan) && c.pan >= -1 && c.pan <= 1)) && (!('channel' in c) || CHANNELS.includes(c.channel));
/** 音の加工の並びが、鳴らせる形か（値の範囲は編集データの検査が確かめている）。 @param {any} list */
const isEffects = list => Array.isArray(list) && list.length > 0 && list.length <= AUDIO_EFFECT_LIMIT && list.every(e => isObj(e) && e.type !== 'noise-reduction' && Object.prototype.hasOwnProperty.call(AUDIO_EFFECTS, e.type));
/** 逆再生の印があるなら、true だけで、長すぎないか。 @param {any} c */
const reversedOk = c => !('reversed' in c) || (c.reversed === true && !c.image && !reverseTooLong(c));
/** 速度カーブがあるなら、点の形が正しいか（番号 8）。 @param {any} c */
const curveOk = c => !('speedCurve' in c) || (!c.image && curveProblem(c.speedCurve) === null);
/** @param {any} c */
const copyCurve = c => (c.speedCurve ? { speedCurve: c.speedCurve.map((/** @type {any} */ p) => ({ ...p })) } : {});
/** 場面の音の設定。 @param {any} s @param {number} len 場面の長さ */
const isSound = (s, len) => isObj(s) && Object.keys(s).every(k => SOUND_KEYS.includes(k)) && isGain(s.gain) && isPosInt(s.lengthUs) && s.lengthUs <= len &&
  isNonNegInt(s.fadeInUs) && isNonNegInt(s.fadeOutUs) && s.fadeInUs + s.fadeOutUs <= s.lengthUs && sidesOk(s) && (!('effects' in s) || isEffects(s.effects));
/** @param {any} t */
const isTransform = t => isObj(t) && TRANSFORM_KEYS.every(k => Number.isFinite(t[k])) && t.scaleX > 0 && t.scaleY > 0 &&
  Object.keys(t).every(k => TRANSFORM_KEYS.includes(k) || (OPTIONAL_TRANSFORM_KEYS.includes(k) && Number.isFinite(t[k]) && t[k] >= 0 && t[k] <= 1));
/** @param {any} t */
const copyTransform = t => Object.fromEntries([...TRANSFORM_KEYS, ...OPTIONAL_TRANSFORM_KEYS].filter(k => k in t).map(k => [k, t[k]]));
/** 見た目の項目の写し（形の細かい検査は編集データの検査が、描けない名前は from-project と描く部品が断る）。 @param {any} c @param {(why: string) => never} bad */
function copyLooks(c, bad) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const k of LOOK_KEYS) {
    if (!(k in c)) continue;
    if (!isObj(c[k])) bad(k + ' が正しくない');
    out[k] = JSON.parse(JSON.stringify(c[k]));
  }
  if ('cover' in c) { if (!isObj(c.cover) || !isObj(c.cover.mask)) bad('cover が正しくない'); out.cover = JSON.parse(JSON.stringify(c.cover)); }
  if ('keyframeLoop' in c) { if (!KEYFRAME_LOOPS.includes(c.keyframeLoop) || !out.keyframes) bad('keyframeLoop が正しくない'); out.keyframeLoop = c.keyframeLoop; }
  if (out.keyframes && !Object.values(out.keyframes).every(v => Array.isArray(v) && v.length)) bad('keyframes が正しくない');
  if (out.animation && !Object.values(out.animation).every((/** @type {any} */ a) => isObj(a) && typeof a.type === 'string' && isPosInt(a.durationUs))) bad('animation が正しくない');
  return out;
}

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
    if (!curveOk(c)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の速度カーブが正しくない', { index: i });
    // 音（BGM など）と写真は 1 倍だけ（重ねた動画の音 fromVideo は、映像と同じ速さ）
    if ((allowed === AUDIO_CLIP_KEYS && !c.fromVideo) || c.image ? isSpeedChanged(c) : !isPlayableSpeed(c)) throw new PlaybackError('SPEED_UNSUPPORTED', 'clips[' + i + '] の再生速度が扱えない', { index: i });
    if (ids.has(c.clipId)) throw new PlaybackError('DUPLICATE_CLIP_ID', 'clipId が重複: ' + c.clipId, { index: i });
    ids.add(c.clipId);
    if (!reversedOk(c)) throw new PlaybackError('PROJECT_UNSUPPORTED', 'clips[' + i + '] の逆再生は扱えない（長すぎる場面は逆再生できない）', { index: i, reason: 'reverse' });
    if ('effects' in c && (!isEffects(c.effects) || effectsTooHeavy(c.effects, c.noiseReduction))) throw new PlaybackError('PROJECT_UNSUPPORTED', 'clips[' + i + '] の音の加工は扱えない', { index: i, reason: 'audio-effects' });
    if ('noiseReduction' in c && (c.image || noiseProblems(c.noiseReduction).length)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] のノイズリダクションが正しくない', { index: i });
    if ('image' in c && (c.image !== true || c.sourceInUs !== 0)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + ']: 写真の場面は image: true・sourceInUs 0', { index: i });
    const t = c.transform;
    if ('transform' in c && !isTransform(t))
      throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '].transform が正しくない', { index: i });
    return { clipId: c.clipId, sourceKey: c.sourceKey, sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs, ...(c.image ? { image: /** @type {true} */ (true) } : {}), ...(c.reversed ? { reversed: /** @type {true} */ (true) } : {}), ...copyCurve(c), ...(c.noiseReduction ? { noiseReduction: { ...c.noiseReduction } } : {}),
      ...(t ? { transform: copyTransform(t) } : {}), ...(allowed === AUDIO_CLIP_KEYS ? {} : copyLooks(c, why => { throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の ' + why, { index: i }); })) };
  };
  /** 場面の暗さ（ある項目だけ）。 @param {any} c @param {number} i */
  const videoOf = (c, i) => {
    const base = clipOf(c, i, VIDEO_CLIP_KEYS), len = base.timelineEndUs - base.timelineStartUs;
    let sum = 0;
    /** @type {{fadeInUs?: number, fadeOutUs?: number, crossfadeInUs?: number}} */ const fades = {};
    if ('crossfadeInUs' in c) {
      if (!isPosInt(c.crossfadeInUs)) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の混ぜる長さが正しくない', { index: i });
      fades.crossfadeInUs = c.crossfadeInUs;
    }
    for (const k of /** @type {const} */ (['fadeInUs', 'fadeOutUs'])) {
      if (!(k in c)) continue;
      if (!isPosInt(c[k]) || (sum += c[k]) > len) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の暗くなる長さが正しくない', { index: i });
      fades[k] = c[k];
    }
    if ('transitionType' in c && !(fades.crossfadeInUs && typeof c.transitionType === 'string')) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の切り替えの種類が正しくない', { index: i });
    if ('sound' in c && (c.image || !isSound(c.sound, len))) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の音の設定が正しくない', { index: i });
    if ('noSound' in c && c.noSound !== true) throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '].noSound は true だけ', { index: i });
    return { ...base, ...('noSound' in c ? { noSound: /** @type {true} */ (true) } : {}), ...fades, ...('transitionType' in c ? { transitionType: c.transitionType } : {}), ...('sound' in c ? { sound: JSON.parse(JSON.stringify(c.sound)) } : {}) };
  };
  const clips = input.clips.map(videoOf);
  clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  // 重なりは、後ろのクリップの crossfadeInUs の分だけ（番号 4）。それ以外の重なりは断る
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i], prev = i > 0 ? clips[i - 1] : null, x = c.crossfadeInUs || 0;
    const overlapUs = prev ? prev.timelineEndUs - c.timelineStartUs : 0;
    if (x ? overlapUs !== x : overlapUs > 0) throw new PlaybackError('OVERLAP', 'クリップ ' + (prev ? prev.clipId : '') + ' と ' + c.clipId + ' の重なりが正しくない', { clipIds: prev ? [prev.clipId, c.clipId] : [c.clipId] });
    const len = c.timelineEndUs - c.timelineStartUs, out = i + 1 < clips.length ? clips[i + 1].crossfadeInUs || 0 : 0;
    if ((x || out) && ((x && (c.fadeInUs || (prev && prev.fadeOutUs) || x >= len || !prev || x >= prev.timelineEndUs - prev.timelineStartUs)) || (x || c.fadeInUs || 0) + (out || c.fadeOutUs || 0) > len)) {
      throw new PlaybackError('CLIP_INVALID', 'clips[' + i + '] の混ぜる長さが場面に収まらない', { index: i });
    }
  }
  const end = clips[clips.length - 1].timelineEndUs;
  if (input.durationUs !== end) throw new PlaybackError('DURATION_MISMATCH', 'durationUs（' + input.durationUs + '）が最後のクリップの終わり（' + end + '）と違う');
  /** コンパウンド全体の見せ方。 @param {any} list */
  const compoundsOf = list => {
    if (!Array.isArray(list) || !list.length) throw new PlaybackError('PLAYLIST_INVALID', 'compounds は配列');
    return list.map((/** @type {any} */ c, /** @type {number} */ i) => {
      if (!isObj(c) || Object.keys(c).some(k => !['ids', 'transform', 'look'].includes(k)) || !Array.isArray(c.ids) || !c.ids.length || !c.ids.every(isKey)
        || ('transform' in c && !isTransform(c.transform)) || ('look' in c && !isObj(c.look))) throw new PlaybackError('CLIP_INVALID', 'compounds[' + i + '] が正しくない', { index: i });
      return { ids: [...c.ids], ...(c.transform ? { transform: copyTransform(c.transform) } : {}), ...(c.look ? { look: JSON.parse(JSON.stringify(c.look)) } : {}) };
    });
  };
  /** 音の重ね。並びは、始まり → 渡された順（足す順なので変えない）。 @param {any} a */
  const audioOf = a => {
    if (!isObj(a) || Object.keys(a).some(k => k !== 'originalGain' && k !== 'clips') || !isGain(a.originalGain) || !Array.isArray(a.clips)) throw new PlaybackError('PLAYLIST_INVALID', 'audio は {originalGain, clips}');
    const videoKeys = new Set(clips.map(c => c.sourceKey));
    const overlayKeys = new Set((Array.isArray(input.overlays) ? input.overlays : []).filter((/** @type {any} */ o) => o && o.video).map((/** @type {any} */ o) => o.sourceKey));
    const list = a.clips.map((/** @type {any} */ c, /** @type {number} */ i) => {
      const base = clipOf(c, i, AUDIO_CLIP_KEYS), len = base.timelineEndUs - base.timelineStartUs;
      if (!isGain(c.gain)) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' の gain は 0 以上の数', { index: i });
      if (!isNonNegInt(c.fadeInUs) || !isNonNegInt(c.fadeOutUs) || c.fadeInUs + c.fadeOutUs > len) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' のフェードが長さに収まらない', { index: i });
      if (base.timelineEndUs > end) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' が動画の終わりより後ろに出ている', { index: i });
      // fromVideo は動画のファイルから読む音（重ねた動画の音・分けた音。分けた音の映像は、帯に無いことがある）
      if ('fromVideo' in c ? c.fromVideo !== true : videoKeys.has(base.sourceKey) || overlayKeys.has(base.sourceKey)) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' の sourceKey が動画と同じ', { index: i });
      if (!sidesOk(c)) throw new PlaybackError('CLIP_INVALID', '音 ' + i + ' の左右の設定が正しくない', { index: i });
      return { ...base, gain: c.gain, fadeInUs: c.fadeInUs, fadeOutUs: c.fadeOutUs, ...('pan' in c ? { pan: c.pan } : {}), ...('channel' in c ? { channel: c.channel } : {}), ...(c.fromVideo ? { fromVideo: true } : {}), ...(c.effects ? { effects: c.effects.map((/** @type {any} */ e) => JSON.parse(JSON.stringify(e))) } : {}) };
    });
    return { originalGain: a.originalGain, clips: list.sort((/** @type {any} */ x, /** @type {any} */ y) => x.timelineStartUs - y.timelineStartUs) };
  };
  /** 重ねた写真と動画。並び（奥 → 手前）は変えない。 @param {any} list */
  const overlaysOf = list => {
    if (!Array.isArray(list)) throw new PlaybackError('PLAYLIST_INVALID', 'overlays は配列');
    const out = list.map((/** @type {any} */ c, /** @type {number} */ i) => {
      if (!isObj(c) || Object.keys(c).some(k => !OVERLAY_KEYS.includes(k)) || !isKey(c.clipId) || !isKey(c.sourceKey) || !isNonNegInt(c.timelineStartUs) || !isNonNegInt(c.timelineEndUs)
        || !(c.timelineStartUs < c.timelineEndUs) || c.timelineEndUs > end || !isTransform(c.transform)) throw new PlaybackError('CLIP_INVALID', '重ねた写真 ' + i + ' が正しくない', { index: i });
      if (ids.has(c.clipId)) throw new PlaybackError('DUPLICATE_CLIP_ID', 'clipId が重複: ' + c.clipId, { index: i });
      ids.add(c.clipId);
      const bad = () => { throw new PlaybackError('CLIP_INVALID', '重ねた動画 ' + i + ' が正しくない', { index: i }); };
      if (!curveOk(c) || (c.speedCurve && !c.video)) bad();
      if ('video' in c ? c.video !== true || !isNonNegInt(c.sourceInUs) || !isNonNegInt(c.sourceOutUs) || !(c.sourceInUs < c.sourceOutUs) || !isPlayableSpeed(c) : 'sourceInUs' in c || 'sourceOutUs' in c) bad();
      if ('below' in c && !(Number.isSafeInteger(c.below) && c.below < 0)) bad();
      if ('above' in c && !(Number.isSafeInteger(c.above) && c.above > 0 && !('below' in c))) bad();
      if (!reversedOk(c) || (c.reversed && !c.video)) bad();
      return { ...('above' in c ? { above: c.above } : {}), ...(c.video ? { video: /** @type {true} */ (true), sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs } : {}), ...(c.reversed ? { reversed: /** @type {true} */ (true) } : {}), ...copyCurve(c), ...('below' in c ? { below: c.below } : {}), clipId: c.clipId, sourceKey: c.sourceKey, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs, transform: copyTransform(c.transform), ...copyLooks(c, why => { throw new PlaybackError('CLIP_INVALID', '重ねた写真 ' + i + ' の ' + why, { index: i }); }) };
    });
    // 同じ時刻に解読する動画が多すぎる編集は、黙って落とさず断る
    const videos = out.filter((/** @type {any} */ o) => o.video);
    for (const v of videos) {
      const count = videos.filter((/** @type {any} */ o) => o.timelineStartUs <= v.timelineStartUs && v.timelineStartUs < o.timelineEndUs).length;
      if (count > OVERLAY_VIDEO_LIMIT) throw new PlaybackError('PROJECT_UNSUPPORTED', '同じ時刻に重ねる動画は ' + OVERLAY_VIDEO_LIMIT + ' 本まで', { reason: 'overlay-video-limit', count });
    }
    return out;
  };
  if (('fit' in input && input.fit !== 'cover') || ('background' in input && input.background !== 'transparent' && !isBackgroundColor(input.background))) throw new PlaybackError('PLAYLIST_INVALID', 'fit・background が正しくない');
  return deepFreeze({
    ...('fit' in input ? { fit: input.fit } : {}), ...('background' in input ? { background: input.background } : {}),
    format: PLAYLIST_FORMAT, frameRate: { num: fr.num, den: fr.den }, width: input.width, height: input.height,
    audioSampleRate: input.audioSampleRate, durationUs: input.durationUs, clips, ...('textTracks' in input ? { textTracks: checkTextTracks(input.textTracks) } : {}), ...('belowTextTracks' in input ? { belowTextTracks: checkTextTracks(input.belowTextTracks) } : {}), ...('overlays' in input ? { overlays: overlaysOf(input.overlays) } : {}),
    ...('audio' in input ? { audio: audioOf(input.audio) } : {}), ...('tachie' in input ? { tachie: tachieListOf(input.tachie, bad => { throw new PlaybackError('PLAYLIST_INVALID', bad); }) } : {}), ...('compounds' in input ? { compounds: compoundsOf(input.compounds) } : {})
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
