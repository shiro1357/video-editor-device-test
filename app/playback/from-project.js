// 編集データ（Project Model v1・v1.1）から再生リスト（playlist/1）を作る。純粋な関数。編集データは変えない。
// 対象: active な Sequence の主の映像トラックの映像クリップと、番号 2（v1.1）の文字。番号 1 の結果は、文字を扱う前と同じ。
// 番号 2 の写真の場面（VS-26）は image: true のクリップになる。
// 番号 2 の場面の見せ方（拡大・位置・回転。VS-40）は、既定と違う場面にだけ transform が付く。番号 3 の暗くなる切り替えは、ある場面にだけ fadeInUs・fadeOutUs が付く。番号 4 の混ぜ合わせは、ある場面にだけ crossfadeInUs が付く（その分だけ前の場面に重なる）。
// （このファイルで「番号 2」と書いた扱いは、番号 3 も同じ。）
// 番号 2 の重ねた写真（主でない映像トラックの画像クリップ。D-091）は、overlays に奥 → 手前の順で入る。無ければ項目を付けない。
// 今回の対象外（黙って無視せず、code つきのエラーで止める）: 音声トラック、番号 1 の画像クリップ、2 本目以降の映像トラックの動画と番号 1 のクリップ、
// 番号 1 の無効にした映像トラック、番号 1 の既定以外の変形・番号 2 の透明度と中心の変更、番号 1 の 1 倍以外の速さ。
// 番号 2〜4 の場面の速さは 0.5・1・2・4 倍（D-089）、番号 5 は 10 %〜10000 %（VS-82）。1 倍でない場面は組の音のクリップを持たないが、
// 素材の音を声の高さを保って伸び縮みさせて鳴らす（組の印があるときだけ。playback/speed-audio.js）。
//
// 暫定の決まり（D-051）: 映像クリップの音は、同じ元動画の、同じ区間の埋め込み音声を鳴らす。
// 番号 2 では、音はクリップとして書いてある。扱うのは次の形だけで、違うもの（重なる BGM・上限を超える効果音など）は断る。
// - 音ごとの設定（VS-67）: 音量（gain × gainDb。消音は 0）・フェード・左右（pan）・channel は、動画の音も BGM・効果音も鳴らす。
// - 動画の音: 全部の映像に組の音がある。クリップの設定が既定でない場面には sound が付く。トラックの音量・消音も変えてよい（動画全体で 1 つ）。
// - BGM: 場面に付いて動かない（fixed）トラックの、重ならない音。動画の終わりからはみ出す分は、ここで切る。
// - 効果音（声。D-086）: 場面と一緒に動く（follow-main）トラックの音。音の決まりは BGM と同じ。BGM と重なってよい。
//   効果音どうしは同時に 2 列まで、全部で 100 個まで（edit-v2.js の EFFECT_LIMITS）。超えたら details.reason を分けて断る。
// 動画の音もそのままで、BGM も無ければ、audio の項目は付けない（番号 1・文字だけの編集は、BGM を扱う前と同じ再生リスト）。
// どの動画かは sourceKeyOf(asset) が決める（保存庫の id の取り出し方を、この部品は知らない）。
import { compoundsOf, curveCut, fitFades, isPlayableSpeed, ORIGINAL_AUDIO_TRACK_ID, isBackgroundColor, isSpeedChanged, OVERLAY_LIMIT, speedOf, undrawableFeatures, validateAnyProject, validateProject } from '../project/index.js';
import { effectExcess } from './audio-level.js';
import { tachieOf } from './tachie-list.js';
import { PlaybackError } from './errors.js';
import { validatePlaylist, PLAYLIST_FORMAT } from './playlist.js';
import { splitTextMotion } from './text-check.js';

/** 既定の変形（edit-core・createSingleClipProject が入れる値）。これ以外は今回は扱わない。 */
export const DEFAULT_TRANSFORM = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });

/** @param {any} t */
const isDefaultTransform = t => t && typeof t === 'object' && Object.keys(t).length === Object.keys(DEFAULT_TRANSFORM).length &&
  Object.entries(DEFAULT_TRANSFORM).every(([k, v]) => t[k] === v);

/** 番号 2 以降で扱える見せ方（拡大・位置・回転）。不透明度と中心は、既定と違うときだけ付ける（VS-64）。 @param {any} t */
const lookTransform = t => (t && typeof t === 'object' && Object.keys(t).length === Object.keys(DEFAULT_TRANSFORM).length
  ? { positionX: t.positionX, positionY: t.positionY, scaleX: t.scaleX, scaleY: t.scaleY, rotationDeg: t.rotationDeg,
    ...(t.opacity !== 1 ? { opacity: t.opacity } : {}), ...(t.anchorX !== 0.5 ? { anchorX: t.anchorX } : {}), ...(t.anchorY !== 0.5 ? { anchorY: t.anchorY } : {}) } : null);
/** 帯の長さを len に切ったとき（動画の終わりからはみ出す重ねた動画）に使う、元の範囲。逆再生では、見せない「元の始まり側」を切る。 @param {any} c @param {number} len */
function sourceCut(c, len) {
  const { sourceInUs, sourceOutUs } = c, whole = c.timelineEndUs - c.timelineStartUs;
  if (len === whole) return { sourceInUs, sourceOutUs };
  if (c.speedCurve) return curveCut(c, len);
  const n = Math.max(1, Math.round(len * (sourceOutUs - sourceInUs) / whole));
  return c.reversed ? { sourceInUs: sourceOutUs - n, sourceOutUs } : { sourceInUs, sourceOutUs: sourceInUs + n };
}
/** 番号 5 の見た目の項目（あるものだけ）。 @param {any} c */
const pictureExtras = c => Object.fromEntries(['look', 'animation', 'keyframes', 'transitionType', 'reversed', 'cover', 'speedCurve', 'keyframeLoop'].filter(k => c[k] !== undefined).map(k => [k, c[k]]));

/** 映らない場面の見た目の項目。時間と音に関わる項目だけを残す。 @param {any} c */
const unseen = c => ({
  ...(c.reversed ? { reversed: true } : {}), ...(c.speedCurve ? { speedCurve: c.speedCurve } : {}), ...(c.crossfadeInUs > 0 ? { crossfadeInUs: c.crossfadeInUs } : {}),
  transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 0 }
});

/** 主の映像トラック（番号 1 では最初の映像トラック）。無ければ undefined。 @param {any} seq */
export const mainVideoTrack = seq => (seq.primaryVideoTrackId === undefined ? seq.videoTracks[0] : seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId));

/** 鳴らす倍率（音量 × gainDb。消音は 0）。 @param {any} c */
const gainOf = c => (c.muted ? 0 : c.gain * Math.pow(10, (c.gainDb || 0) / 20));
/** 音の加工（あるときだけ）。 @param {any} c */
const effectsOf = c => (c.effects ? { effects: c.effects } : {});
/** ノイズリダクション（あるときだけ。動画の音は、映像のクリップが持つ）。 @param {any} c */
const noiseOf = c => (c.noiseReduction ? { noiseReduction: c.noiseReduction } : {});
/** 左右の項目（既定と違うものだけ）。 @param {any} c */
const sidesOf = c => ({ ...(c.pan ? { pan: c.pan } : {}), ...(c.channel && c.channel !== 'stereo' ? { channel: c.channel } : {}) });
/** 場面の音の設定（組の音のクリップ a から）。全部が既定なら null。 @param {any} a */
function soundOf(a) {
  const gain = gainOf(a), sides = { ...sidesOf(a), ...effectsOf(a) };
  if (gain === 1 && !a.fadeInUs && !a.fadeOutUs && !Object.keys(sides).length) return null;
  return { gain, fadeInUs: a.fadeInUs, fadeOutUs: a.fadeOutUs, lengthUs: a.timelineEndUs - a.timelineStartUs, ...sides };
}

/**
 * 番号 2 の音を、再生リストの audio の形にする。扱えない形は、理由つきで止める。
 * @param {any} seq @param {readonly any[]} videos 主のクリップ @param {Map<string, any>} assets @param {(assetId: string) => string} keyOf @param {number} durationUs
 * @returns {{mix: {originalGain: number, clips: any[]}|null, sounds: Map<string, any>}} mix: 動画の音をそのまま鳴らすだけなら null。sounds: 組の印 → 場面の音の設定
 */
function audioOf(seq, videos, assets, keyOf, durationUs, overlayVideos) {
  const used = seq.audioTracks.filter((/** @type {any} */ t) => t.clips.length > 0).sort((/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order);
  const own = used.filter((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined)), extra = used.filter((/** @type {any} */ t) => !own.includes(t));
  for (const t of own) {
    if (t.clips.some((/** @type {any} */ c) => c.linkedGroupId === undefined)) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '動画の音のトラックに、別の音がある', { trackId: t.id });
    if (t.gain !== own[0].gain || silentTrack(t) !== silentTrack(own[0])) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', '動画の音の設定が 1 つでない', { trackId: t.id });
  }
  // 組の無い映像は、番号 2 では無音。埋め込み音声を鳴らすと、編集データと違う音になる（組があれば、音の形は検査が確かめている）
  /** @type {any[]} */
  const bgm = [];
  /** @type {any[]} */
  const effects = [];
  /** 動画から分けた音（効果音の数の上限には入れない） @type {any[]} */
  const detached = [];
  for (const t of extra) {
    const effect = t.followMode === 'follow-main', what = effect ? '効果音' : 'BGM';
    if (t.gain !== 1) throw new PlaybackError('AUDIO_EDIT_UNSUPPORTED', what + ' のトラックの設定が変えてある', { trackId: t.id });
    if (silentTrack(t)) continue; // 消音・非表示の段は鳴らさない
    for (const c of t.clips) {
      // 動画から分けた音（VS-84）は、動画の素材の最初の音
      const asset = assets.get(c.assetId);
      if ((asset.kind !== 'audio' && asset.kind !== 'video') || asset.audioStreams[0]?.streamId !== c.streamId) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '音のファイルの最初の音ではない音がある', { clipId: c.id });
      if (c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs) throw new PlaybackError('SPEED_UNSUPPORTED', what + ' の再生速度が 1 倍でない', { clipId: c.id });
      (effect && asset.kind === 'audio' ? effects : effect ? detached : bgm).push(c);
    }
  }
  bgm.sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  for (let i = 1; i < bgm.length; i++) if (bgm[i].timelineStartUs < bgm[i - 1].timelineEndUs) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', 'BGM どうしが重なっている', { clipId: bgm[i].id, reason: 'bgm-overlap' });
  const excess = effectExcess(effects);
  if (excess.tooMany) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '効果音が多すぎる', { reason: 'effect-count', count: effects.length });
  if (excess.overlap) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '効果音が同時に重なりすぎている', { reason: 'effect-overlap' });
  // 並びは始まりの順（効果音が無ければ、BGM だけの今までの並び）
  const items = [...bgm, ...effects, ...detached].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  const clips = items.filter(c => c.timelineStartUs < durationUs).map(c => {
    // 動画の終わりで切り、終わりのフェードを、切った終わりに合わせる
    const timelineEndUs = Math.min(c.timelineEndUs, durationUs), len = timelineEndUs - c.timelineStartUs;
    return { clipId: c.id, sourceKey: keyOf(c.assetId), sourceInUs: c.sourceInUs, sourceOutUs: c.sourceInUs + len, timelineStartUs: c.timelineStartUs, timelineEndUs, gain: gainOf(c), ...fitFades(c.fadeInUs, c.fadeOutUs, len), ...sidesOf(c), ...effectsOf(c), ...noiseOf(c), ...(assets.get(c.assetId).kind === 'video' ? { fromVideo: true } : {}) };
  });
  // 全部の場面の速さを変えると、動画の音の段は空になる。段の音量・消音は、空でも効く
  const base = own[0] || seq.audioTracks.find((/** @type {any} */ t) => t.id === ORIGINAL_AUDIO_TRACK_ID);
  const originalGain = !base ? 1 : silentTrack(base) ? 0 : base.gain;
  /** @type {Map<string, any>} */
  const sounds = new Map();
  for (const t of own) for (const a of t.clips) { const s = soundOf(a); if (s) sounds.set(a.linkedGroupId, s); }
  // 重ねた動画の音（組の音のうち、相手が主でない段の映像のもの）。動画の音の音量・消音も掛ける
  for (const t of own) for (const a of t.clips) {
    const v = overlayVideos.get(a.linkedGroupId);
    if (!v || v.silent || a.timelineStartUs >= durationUs) continue;
    // 逆再生は、映像の元の範囲の後ろから鳴る。素材の音が映像より短いときは、帯の始めの側が無音になる
    const startUs = v.reversed ? Math.max(a.timelineStartUs, v.endUs - (a.sourceOutUs - a.sourceInUs)) : a.timelineStartUs;
    const timelineEndUs = Math.min(v.reversed ? v.endUs : a.timelineEndUs, durationUs), len = timelineEndUs - startUs, gain = gainOf(a) * originalGain;
    // 逆再生は帯の始めに元の範囲の後ろが来るので、帯の終わりで切ると、元の範囲の後ろ側が残る
    if (gain > 0 && len > 0) clips.push({ clipId: a.id, sourceKey: keyOf(a.assetId), sourceInUs: v.reversed ? a.sourceOutUs - len : a.sourceInUs, sourceOutUs: v.reversed ? a.sourceOutUs : a.sourceInUs + len, timelineStartUs: startUs, timelineEndUs, gain, ...fitFades(a.fadeInUs, a.fadeOutUs, len), ...sidesOf(a), ...effectsOf(a), ...noiseOf(v), ...(v.reversed ? { reversed: true } : {}), fromVideo: true });
  }
  // 速さを変えた重ねた動画の音（組の音のクリップは持たないので、映像のクリップから作る。伸び縮みは playback/speed-audio.js）
  for (const t of seq.videoTracks) {
    if (t === mainVideoTrack(seq) || t.enabled === false || t.muted === true || originalGain === 0) continue;
    for (const c of t.clips) {
      if (c.kind !== 'video' || c.linkedGroupId === undefined || !isSpeedChanged(c) || c.timelineStartUs >= durationUs || !assets.get(c.assetId).audioStreams.length) continue;
      const timelineEndUs = Math.min(c.timelineEndUs, durationUs), len = timelineEndUs - c.timelineStartUs;
      clips.push({ clipId: 'speed:' + c.id, sourceKey: keyOf(c.assetId), ...sourceCut(c, len), ...(c.speedCurve ? { speedCurve: c.speedCurve } : {}), timelineStartUs: c.timelineStartUs, timelineEndUs, gain: originalGain, fadeInUs: 0, fadeOutUs: 0, ...noiseOf(c), ...(c.reversed ? { reversed: true } : {}), fromVideo: true });
    }
  }
  return { mix: originalGain === 1 && !clips.length ? null : { originalGain, clips }, sounds };
}

/** 消音か非表示の音の段か。 @param {any} t */
const silentTrack = t => t.muted === true || t.enabled === false;

/** 主でない段の動画の、組の印 → 鳴らさない段か・逆再生か・帯の終わり。 @param {any} seq @param {any} main @returns {Map<string, {silent: boolean, reversed: boolean, endUs: number, noiseReduction?: any}>} */
const overlayVideoGroups = (seq, main) => new Map(seq.videoTracks.filter((/** @type {any} */ t) => t !== main).flatMap((/** @type {any} */ t) =>
  t.clips.filter((/** @type {any} */ c) => c.kind === 'video' && c.linkedGroupId !== undefined).map((/** @type {any} */ c) => [c.linkedGroupId, { silent: t.enabled === false || t.muted === true, reversed: !!c.reversed, endUs: c.timelineEndUs, ...noiseOf(c) }])));

/** 文字の入ったトラック（再生リストの形）。非表示の段は出さない。below: 主の映像より奥の段（zOrder は主から見た番号）。 @param {any} seq @param {any} main */
function textTracksOf(seq, main) {
  const used = seq.textTracks.filter((/** @type {any} */ t) => t.clips.length > 0 && t.enabled !== false);
  // 主より手前で、いちばん手前の重ねた絵。これより奥の文字は、絵と一緒に順に重ねる（below の並びに、正の番号で入れる）
  const front = seq.videoTracks.filter((/** @type {any} */ t) => t !== main && t.clips.length > 0 && t.enabled !== false).reduce((/** @type {number} */ m, /** @type {any} */ t) => Math.max(m, t.zOrder), main.zOrder);
  const of = (/** @type {any} */ t, /** @type {number} */ zOrder) => ({ zOrder, enabled: true, clips: t.clips.map(splitTextMotion) });
  return {
    above: used.filter((/** @type {any} */ t) => t.zOrder > front).map((/** @type {any} */ t) => of(t, t.zOrder)),
    below: used.filter((/** @type {any} */ t) => t.zOrder < front && t.zOrder !== main.zOrder).map((/** @type {any} */ t) => of(t, t.zOrder - main.zOrder))
  };
}

/**
 * 重ねた写真と動画（再生リストの形。奥 → 手前）。動画の終わりからはみ出す分は、ここで切る。非表示の段は出さない。扱えない形は、理由つきで止める。
 * @param {any} seq @param {any} main @param {Map<string, any>} assets @param {(assetId: string) => string} keyOf @param {number} durationUs
 */
function overlaysOf(seq, main, assets, keyOf, durationUs, p5) {
  const used = seq.videoTracks.filter((/** @type {any} */ t) => t !== main && t.clips.length > 0 && t.enabled !== false).sort((/** @type {any} */ a, /** @type {any} */ b) => a.zOrder - b.zOrder);
  // 重ねた絵より奥に、主より手前の文字があるときは、手前の絵にも段の番号（above）を付けて、順に重ねる
  const textZ = seq.textTracks.filter((/** @type {any} */ t) => t.clips.length > 0 && t.enabled !== false && t.zOrder > main.zOrder).reduce((/** @type {number} */ m, /** @type {any} */ t) => Math.min(m, t.zOrder), Infinity);
  const mixed = used.some((/** @type {any} */ t) => t.zOrder > textZ);
  /** @type {any[]} */
  const items = [];
  let count = 0;
  for (const t of used) {
    const below = t.zOrder < main.zOrder ? { below: t.zOrder - main.zOrder } : mixed ? { above: t.zOrder - main.zOrder } : {};
    for (const c of t.clips) {
      const transform = lookTransform(c.transform);
      if (!transform) throw new PlaybackError('TRANSFORM_UNSUPPORTED', 'クリップ ' + c.id + ' の変形は扱えない', { clipId: c.id });
      const video = c.kind === 'video';
      if (video) {
        if (c.fadeInUs > 0 || c.fadeOutUs > 0 || c.crossfadeInUs > 0) throw new PlaybackError('PROJECT_UNSUPPORTED', '重ねた動画の切り替えは、まだ描けない', { clipId: c.id, reason: 'overlay-fade' });
        if (p5 ? !isPlayableSpeed(c) : !speedOf(c)) throw new PlaybackError('SPEED_UNSUPPORTED', 'クリップ ' + c.id + ' の再生速度が扱えない', { clipId: c.id });
      } else {
        if (c.kind !== 'image' || assets.get(c.assetId).kind !== 'image') throw new PlaybackError('EXTRA_VIDEO_TRACK_UNSUPPORTED', '重ねられないクリップがある', { trackId: t.id });
        if (++count > OVERLAY_LIMIT) throw new PlaybackError('OVERLAY_TOO_MANY', '重ねた写真が多すぎる', { count });
      }
      if (c.timelineStartUs >= durationUs) continue;
      const timelineEndUs = Math.min(c.timelineEndUs, durationUs);
      // 終わりで切った分は、元の動画の範囲も同じ割合で切る
      const source = video ? { video: true, ...sourceCut(c, timelineEndUs - c.timelineStartUs) } : {};
      items.push({ clipId: c.id, sourceKey: keyOf(c.assetId), timelineStartUs: c.timelineStartUs, timelineEndUs, transform, ...source, ...below, ...pictureExtras(c) });
    }
  }
  return items;
}

/** コンパウンド全体の見せ方（あるまとまりだけ）。再生リストに出る物の id にしぼる。 @param {any} seq @param {Set<string>} shown */
const compoundLooksOf = (seq, shown) => compoundsOf(seq).filter(g => g.transform || g.look).map(g => ({
  ids: g.clipIds.filter((/** @type {string} */ id) => shown.has(id)),
  ...(g.transform ? { transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, ...g.transform } } : {}), ...(g.look ? { look: g.look } : {})
})).filter(g => g.ids.length);

/**
 * 番号 1 だけを受け取る（番号 2 は PROJECT_INVALID）。文字を出せない画面が、番号 2 を文字なしで黙って再生しないための窓口。
 * @param {unknown} project 編集データ（Project Model v1）
 * @param {{sourceKeyOf: (asset: any) => string}} opts
 * @returns {import('./playlist.js').Playlist}
 */
export const projectToPlaylist = (project, opts) => build(project, opts, validateProject);

/**
 * 番号 1〜6 を受け取る（編集画面用。番号 5・6 は、描ける値だけのとき）。番号 2・3 の文字は textTracks に入る。
 * @param {unknown} project 編集データ（Project Model v1・v1.1） @param {{sourceKeyOf: (asset: any) => string}} opts @returns {import('./playlist.js').Playlist}
 */
export const anyProjectToPlaylist = (project, opts) => build(project, opts, validateAnyProject);

/** @param {unknown} project @param {{sourceKeyOf: (asset: any) => string}} opts @param {(p: any) => {valid: boolean, errors: any[]}} validate @returns {import('./playlist.js').Playlist} */
function build(project, opts, validate) {
  if (!opts || typeof opts.sourceKeyOf !== 'function') throw new PlaybackError('INPUT_INVALID', 'sourceKeyOf（関数）が要る');
  const v = validate(project);
  if (!v.valid) throw new PlaybackError('PROJECT_INVALID', '編集データが検査に通らない: ' + v.errors.slice(0, 5).map((/** @type {any} */ e) => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  const p = /** @type {any} */ (project);
  // 番号 5 の、まだ描けない値は、黙って無視せず断る。描けるものだけなら、番号 4 までと同じに扱う
  const features = p.schemaVersion >= 5 ? undrawableFeatures(p) : [];
  if (features.length) throw new PlaybackError('PROJECT_UNSUPPORTED', 'まだ再生・書き出しできない値がある: ' + features.join(', '), { reason: 'v5-not-drawable', features });
  const seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
  if (p.schemaVersion === 1) {
    if (seq.audioTracks.length > 0) throw new PlaybackError('AUDIO_TRACK_UNSUPPORTED', '音声トラックがある（今回の再生は映像トラックの埋め込み音声だけを鳴らす）', { count: seq.audioTracks.length });
  }
  if (seq.videoTracks.length === 0) throw new PlaybackError('NO_VIDEO_TRACK', '映像トラックが無い');
  const track = mainVideoTrack(seq);
  for (const t of seq.videoTracks) {
    if (p.schemaVersion === 1 && t !== track && t.clips.length > 0) throw new PlaybackError('EXTRA_VIDEO_TRACK_UNSUPPORTED', '2 本目以降の映像トラック ' + t.id + ' にクリップがある（今回は最初の映像トラックだけ）', { trackId: t.id });
  }
  if (track.enabled !== true && p.schemaVersion === 1) throw new PlaybackError('TRACK_DISABLED_UNSUPPORTED', '最初の映像トラックが無効になっている', { trackId: track.id });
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
  // 主の段を非表示にしたときは、映像だけを透明にする（音はそのまま。音はミュートで消す）
  const hidden = track.enabled !== true;
  const clips = track.clips.map((/** @type {any} */ c) => {
    const image = c.kind === 'image' && p.schemaVersion !== 1; // 写真を足すと番号 2 になる。番号 1 の画像は今までどおり断る
    if (c.kind !== 'video' && !image) throw new PlaybackError('IMAGE_CLIP_UNSUPPORTED', 'クリップ ' + c.id + ' は ' + c.kind + ' クリップ（番号 1 は映像クリップだけ）', { clipId: c.id });
    const plain = isDefaultTransform(c.transform), transform = !plain && p.schemaVersion !== 1 ? lookTransform(c.transform) : null;
    if (!plain && !transform) throw new PlaybackError('TRANSFORM_UNSUPPORTED', 'クリップ ' + c.id + ' の変形は扱えない', { clipId: c.id });
    const look = hidden ? unseen(c) : { ...pictureExtras(c), ...(transform ? { transform } : {}), ...(c.fadeInUs > 0 ? { fadeInUs: c.fadeInUs } : {}), ...(c.fadeOutUs > 0 ? { fadeOutUs: c.fadeOutUs } : {}), ...(c.crossfadeInUs > 0 ? { crossfadeInUs: c.crossfadeInUs } : {}) };
    if (image) return { clipId: c.id, sourceKey: keyOf(c.assetId), sourceInUs: 0, sourceOutUs: c.timelineEndUs - c.timelineStartUs, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs, image: true, ...look };
    // 番号 1 の音は映像の区間そのままなので、番号 1 は 1 倍だけ
    if (p.schemaVersion === 1 ? isSpeedChanged(c) : p.schemaVersion >= 5 ? !isPlayableSpeed(c) : !speedOf(c)) throw new PlaybackError('SPEED_UNSUPPORTED', 'クリップ ' + c.id + ' の再生速度が扱えない', { clipId: c.id });
    // 速さを変えた場面は、組の印があれば、素材の音を伸び縮みさせて鳴らす。印が無い（リンクを解いた）場面は鳴らさない
    // 音を分けた（VS-84）場面も、組の印が無いので、場面の音は鳴らさない（分けた音は、音のクリップとして鳴る）
    const noSound = p.schemaVersion !== 1 && c.linkedGroupId === undefined && assets.get(c.assetId).audioStreams.length > 0;
    return { clipId: c.id, sourceKey: keyOf(c.assetId), sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, timelineStartUs: c.timelineStartUs, timelineEndUs: c.timelineEndUs, ...(noSound ? { noSound: true } : {}), ...noiseOf(c), ...look };
  });
  const texts = p.schemaVersion !== 1 ? textTracksOf(seq, track) : { above: [], below: [] };
  const textTracks = texts.above, belowTextTracks = texts.below;
  // 扱えない音は、場面が 0 個でも断る（だから、PLAYLIST_EMPTY より先に調べる）
  const durationUs = Math.max(0, ...clips.map((/** @type {any} */ c) => c.timelineEndUs));
  const sound = p.schemaVersion !== 1 ? audioOf(seq, track.clips, assets, keyOf, durationUs, overlayVideoGroups(seq, track)) : null, audio = sound && sound.mix;
  // 場面ごとの音の設定は、その場面に付ける（速さを変えた場面には組の音が無いので、付かない）
  if (sound) for (const [i, c] of track.clips.entries()) if (c.kind === 'video' && sound.sounds.has(c.linkedGroupId)) clips[i] = { ...clips[i], sound: sound.sounds.get(c.linkedGroupId) };
  const overlays = p.schemaVersion !== 1 ? overlaysOf(seq, track, assets, keyOf, durationUs, p.schemaVersion >= 5) : [];
  const tachie = p.schemaVersion >= 5 ? tachieOf(p, seq, keyOf, durationUs) : [];
  if (clips.length === 0) throw new PlaybackError('PLAYLIST_EMPTY', '最初の映像トラックにクリップが無い');
  const compounds = compoundLooksOf(seq, new Set([...clips, ...overlays].map((/** @type {any} */ c) => c.clipId).concat([...textTracks, ...belowTextTracks].flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ c) => c.id)))));
  return validatePlaylist({
    ...(compounds.length ? { compounds } : {}),
    format: PLAYLIST_FORMAT, frameRate: { num: seq.frameRate.num, den: seq.frameRate.den }, width: seq.width, height: seq.height,
    audioSampleRate: seq.audioSampleRate, durationUs, clips, ...(seq.fit === 'cover' ? { fit: seq.fit } : {}), ...(seq.background === 'transparent' || isBackgroundColor(seq.background) ? { background: seq.background } : {}), ...(textTracks.length ? { textTracks } : {}), ...(belowTextTracks.length ? { belowTextTracks } : {}), ...(overlays.length ? { overlays } : {}), ...(tachie.length ? { tachie } : {}), ...(audio ? { audio } : {})
  });
}
