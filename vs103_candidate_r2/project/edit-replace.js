// 素材の入れ替え（VS-94）。選んだ場面・重ねた動画・写真の「中身」だけを替え、位置・大きさ・見た目・動き・場所・長さは残す。純粋な関数。
// - 速さ・速度カーブ・逆再生は、元の動画の時刻で決まる値なので、付いていれば外す（1 倍・前向き）。外したものは dropped で返す。
// - 一部だけのモザイク（cover）や、マスクの追いかけの動きがある物は、別の絵では隠す場所がずれる。だから cover を渡さなければ断る。
//   'freeze' は、マスクを始まりの場所で止めて残す。'keep' は動きもそのまま（同じ形の図形の色替えのように、絵の中の場所が変わらないときだけ使う）。
import { MASK_KEYFRAME_PROPERTIES } from './v6.js';
import { linkedAudioTimes, newClipIdFor, newGroupId, rebuildLinkedAudio, sameValue } from './linked-audio.js';
import { sampleKeyframes } from './v5.js';
import { contentUsAt, isSpeedChanged } from './speed.js';
import { noiseFor } from './noise-reduction.js';

/** @template T @param {T} v @returns {T} */
const copy = v => JSON.parse(JSON.stringify(v));
const IMAGE_KEYS = ['width', 'height', 'sourceOrientation', 'colorInterpretation', 'hasAlpha'];

/** 入れ替えると隠す場所がずれるもの（一部だけのモザイク・ぼかし、マスクの動き、マスクの中だけのモザイク・ぼかし）があるか。 @param {any} clip */
export const coverAtRisk = clip => !!clip.cover || MASK_KEYFRAME_PROPERTIES.some(k => clip.keyframes?.[k]) || !!(clip.look?.mask && (clip.look.mosaic || clip.look.blur));

/** マスクの動きを、時刻 atUs の値だけにする（止まる）。 @param {any} keyframes @param {number} atUs */
const frozen = (keyframes, atUs) => Object.fromEntries(Object.entries(keyframes).map(([k, points]) => [k, MASK_KEYFRAME_PROPERTIES.includes(k) ? [{ timeUs: 0, ...sampleKeyframes(points, atUs) }] : points]));

/** @param {any} kit createEditV5 の部品と、findPicture・finishInput・mainTrack */
export function createReplaceCommands(kit) {
  const { fail, open, finishInput, requireKeys, findPicture, mainTrack, useAsset, commands, unfold, shadowOf, overlayClips, limits } = kit;

  /** 動画の素材を draft に足し（同じものがあれば使い回し）、全体を使うクリップの形を返す。 @param {any} draft @param {any} seq @param {any} video */
  function useVideo(draft, seq, video) {
    const { audioStreams, ...rest } = video;
    if (!Array.isArray(audioStreams)) throw fail('INPUT_INVALID', 'audioStreams（音のストリームの配列。音が無ければ []）が要る');
    // 末尾に足す命令を写しの上で動かし、素材とクリップの形だけをもらう
    const trial = copy(draft), trialSeq = trial.sequences.find((/** @type {any} */ s) => s.id === seq.id), trialMain = mainTrack(trialSeq);
    unfold(trialSeq, trialMain);
    const id = newClipIdFor(seq, 'replace');
    const made = commands.appendClip(shadowOf(trial, trialSeq, trialMain).project, { ...rest, clipId: id });
    const known = draft.assets.find((/** @type {any} */ a) => a.id === made.assetId);
    if (known) { if (!sameValue(known.audioStreams, audioStreams)) throw fail('ASSET_CONFLICT', '同じ assetId で、音の情報が違う'); }
    else draft.assets.push({ ...copy(made.project.assets.find((/** @type {any} */ a) => a.id === made.assetId)), audioStreams: copy(audioStreams) });
    return made.project.sequences[0].videoTracks[0].clips.find((/** @type {any} */ c) => c.id === id);
  }

  /** 組の音を、新しい素材のものにする（音量・フェードなどの設定は残す）。 @param {any} draft @param {any} seq @param {any} clip @param {any} oldAsset @param {any} asset */
  function relinkAudio(draft, seq, clip, oldAsset, asset) {
    const old = clip.linkedGroupId;
    // 前の動画に音があるのに組の印が無いのは、音を分けた場面。分けた音が鳴り続けるので、新しい動画の音は足さない
    const detached = old === undefined && clip.kind === 'video' && oldAsset.kind === 'video' && oldAsset.audioStreams.length > 0;
    const sounds = clip.kind === 'video' && asset.audioStreams.length > 0 && !detached;
    if (!sounds) delete clip.linkedGroupId;
    else if (old === undefined) clip.linkedGroupId = newGroupId(seq, 'g-' + clip.id);
    else for (const t of seq.audioTracks) for (const a of t.clips) if (a.linkedGroupId === old && linkedAudioTimes(clip, asset)) a.assetId = asset.id;
    rebuildLinkedAudio(seq, draft.assets);
  }

  /**
   * 中身を入れ替える。image（写真の素材）か video（appendClip の入力と audioStreams。clipId は要らない）の、どちらか 1 つを渡す。
   * 新しい動画は 1 倍で、sourceInUs（省略は始め）から、今の長さの分だけ使う。足りなければ REPLACE_TOO_SHORT（details.missingUs が足りない長さ）。
   * @param {any} project @param {{clipId: string, image?: any, video?: any, sourceInUs?: number, cover?: 'freeze'|'keep', migration?: any}} input
   * @returns {any} dropped: 外したもの（'speed'・'reverse'）
   */
  function replaceMedia(project, input) {
    requireKeys(input, ['clipId', 'image', 'video', 'sourceInUs', 'cover', 'migration']);
    if ((input.image === undefined) === (input.video === undefined)) throw fail('INPUT_INVALID', 'image か video の、どちらか 1 つを渡す');
    if (input.cover !== undefined && input.cover !== 'freeze' && input.cover !== 'keep') throw fail('INPUT_INVALID', "cover は 'freeze' か 'keep'");
    if (input.sourceInUs !== undefined && (input.video === undefined || !Number.isSafeInteger(input.sourceInUs))) throw fail('INPUT_INVALID', 'sourceInUs は、動画のときの整数マイクロ秒');
    const { draft, seq } = open(project, input.migration);
    const { kind, clip } = findPicture(seq, input.clipId);
    const oldAsset = draft.assets.find((/** @type {any} */ a) => a.id === clip.assetId), length = clip.timelineEndUs - clip.timelineStartUs;
    /** @type {any} */ let source = {}, asset;
    if (input.image !== undefined) {
      asset = useAsset(draft, input.image, 'image', IMAGE_KEYS);
      if (clip.kind === 'video' && kind !== 'main' && overlayClips(seq).length >= limits.overlay) throw fail('OVERLAY_TOO_MANY', '重ねた写真は ' + limits.overlay + ' 枚まで');
    } else {
      const whole = useVideo(draft, seq, input.video);
      asset = draft.assets.find((/** @type {any} */ a) => a.id === whole.assetId);
      const from = input.sourceInUs ?? whole.sourceInUs, room = whole.sourceOutUs - from;
      if (from < whole.sourceInUs || room <= 0) throw fail('SOURCE_OUT_OF_RANGE', '元の動画の範囲の外');
      if (room < length) throw fail('REPLACE_TOO_SHORT', '新しい動画が短い', { missingUs: length - room });
      source = { streamId: whole.streamId, sourceInUs: from, sourceOutUs: from + length };
    }
    if (asset.id === oldAsset.id && (input.sourceInUs === undefined || input.sourceInUs === clip.sourceInUs)) throw fail('NO_CHANGE', '今と同じ素材');
    if (coverAtRisk(clip) && input.cover === undefined) throw fail('REPLACE_COVER', 'モザイクの場所がずれるので、止めて残すかを選ぶ');

    const dropped = [...(isSpeedChanged(clip) ? ['speed'] : []), ...(clip.reversed ? ['reverse'] : [])];
    if (input.cover === 'freeze') {
      // 速度カーブのある場面の cover の動きは、中身の上の時刻で覚えている。カーブを外す前に、始まりの時刻を求める
      if (clip.cover?.keyframes) clip.cover = { ...clip.cover, keyframes: frozen(clip.cover.keyframes, clip.speedCurve ? contentUsAt(clip, clip.timelineStartUs) : 0) };
      if (clip.keyframes) clip.keyframes = frozen(clip.keyframes, 0);
    }
    for (const k of ['streamId', 'sourceInUs', 'sourceOutUs', 'speedCurve', 'reversed']) delete clip[k];
    Object.assign(clip, { kind: asset.kind, assetId: asset.id }, source);
    relinkAudio(draft, seq, clip, oldAsset, asset);
    if (clip.noiseReduction) { if (clip.linkedGroupId === undefined) delete clip.noiseReduction; else clip.noiseReduction = noiseFor(clip, clip.noiseReduction.strength); }
    return { project: finishInput(draft), clipId: clip.id, assetId: asset.id, dropped };
  }
  return { replaceMedia };
}
