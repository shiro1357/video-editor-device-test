// 新しい画面のボタンが呼ぶ編集の命令（VS-57）。画面・描画・音は作らない。仕様: docs/design/project-model-v1.4-commands.md
// 決まりは edit-v2.js と同じ: 渡された編集データを書き換えない。検査に通った新しい編集データだけを返し、revision は 1 つだけ進む（元に戻す 1 回で戻る）。
// 番号 1 の編集データは、migration を渡すと番号 2 に移してから変える。新しい ID は呼び出し側が渡す（貼付け・複製・無音の削除は、決まった作り方で作れる）。
// edit-v2.js の内側の部品（開く・しまう・場面の始末）は、引数の kit で受け取る。使うのは createEditV2 だけ。
// 数値は、どれも「実験的な初期値」で、ユーザーの承認済みの値ではない。

import { LANE_LIMIT, laneMap, laneTracks, writeLanes } from './lanes.js';
import { ORIGINAL_AUDIO_TRACK_ID, addAudioTrack, allClips, fitFades, fitSceneFades, newClipIdFor, newGroupId, newTrackId, linkedAudioTimes, originalAudioTrack, rebuildLinkedAudio, sameValue, sortByStart, splitLinkedAudio } from './linked-audio.js';
import { addOverlayTrack, addTextTrack, fits, mainDurationUs, overlayTracks, separateOverlaps } from './follow-main.js';
import { ALL_KEYFRAME_PROPERTIES, AUDIO_EXTRA_KEYS, COLOR_KEYS, KEYFRAME_PROPERTIES, PICTURE_EXTRA_KEYS, TEXT_ONLY_ANIMATION_TYPES, USER_FONT_PREFIX, fitAnimation, retimeClip, retimeCover, sampleKeyframes, shiftClipTimes, userFontOf } from './v5.js';
import { TEXT_DECOR_KEYS } from './text-rules.js';
import { cleanTextDetails, TEXT_DETAIL_KEYS } from './text-details.js';
import { TEXT_FONT_ID } from './text-rules.js';
import { MASK_KEYFRAME_PROPERTIES, PEN_MASK_KEYS, PEN_SHAPE } from './v6.js';
import { contentUsAt, speedOf, timelineLengthFor } from './speed.js';
import { curveSplit } from './speed-curve.js';
import { contentShift, createCurveCommands } from './edit-curve.js';
import { CROSSFADE_US } from './crossfade.js';
import { mergeEffects } from './effects-v9.js';
import { KEYFRAME_LOOPS, canLoop } from './keyframe-loop.js';
import { createReplaceCommands } from './edit-replace.js';
import { createNoiseCommands, moveNoise } from './edit-noise.js';
import { createCompoundCommands } from './edit-compound.js';
import { addCompound, compoundsOf, joinCompound } from './compound.js';

/** この部品で増えた「できない理由」（EditError の code）。 */
export const EDIT_ERROR_CODES_V5 = Object.freeze([
  'TRACK_LOCKED',            // ロックした段は変えられない
  'NO_AUDIO',                // その動画の場面に、組の音が無い（音の無い動画・1 倍でない速さ・分けた音）
  'KEYFRAME_NOT_FOUND',
  'KEYFRAME_EXISTS',         // 動かす先の時刻に、別の点がある
  'ANIMATION_TOO_LONG',      // 始まりと終わりの動きの合計が、クリップより長い
  'VOICE_GROUPED',           // 声と字幕の組は、そのままでは分けられない（先に組を解く）
  'VOICE_GROUP_NOT_FOUND',
  'LINK_MISMATCH',           // その映像と音は、組にできる形でない
  'CHARACTER_NOT_FOUND',
  'MARKER_NOT_FOUND',
  'REVERSED_LINKED',         // 逆再生の場面の音は、分けられない（分けると、音だけ前向きになる）
  'REPLACE_TOO_SHORT',       // 入れ替える動画が、今の長さより短い（details.missingUs）
  'REPLACE_COVER'            // 一部だけのモザイクがある。入れ替えの前に、止めて残すかを選ぶ
]);

/** 新しい編集で選べるコマ数（見本の 24・30・60 と、書き出しにある 25・50）。 */
export const FRAME_RATE_CHOICES = Object.freeze([24, 25, 30, 50, 60]);

/** 無音をまとめて削除するとき、1 回に渡せる区間の数の上限。 */
export const SILENCE_RANGE_LIMIT = 500;
const CLIPBOARD_FORMAT = 'clip-clipboard/1';
const LOOK_OBJECTS = ['crop', 'color', 'mask', 'chromaKey', 'mosaic', 'blur', 'effects'];
const TRANSFORM_PATCH = ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotationDeg', 'opacity'];
const AUDIO_SETTINGS = ['gain', 'pan', 'fadeInUs', 'fadeOutUs', 'muted', ...AUDIO_EXTRA_KEYS, 'effects'];

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @template T @param {T} v @returns {T} */
const copy = v => JSON.parse(JSON.stringify(v));
const lengthOf = (/** @type {any} */ c) => c.timelineEndUs - c.timelineStartUs;

/** @param {any} kit */
export function createEditV5(kit) {
  const { EditError, commands, v2, grid, open, finish, settle, unfold, fold, shadowOf, sceneOf, speedInput, resizeScene, linkCrossfade, normalizeFades, requireInt, requireId, requireKeys, requireNewClipId, useAsset, requireInsideMain, guardEffects, overlayClips, limits } = kit;
  /** @param {string} code @param {string} msg @param {Record<string, unknown>} [d] */
  const fail = (code, msg, d) => new EditError(code, msg, d);

  // ---------------------------------------------------------------- 共通

  /** クリップを、どの段からでも探す。kind は 'main'（主の場面）・'video'（重ねた映像）・'text'・'audio'。 @param {any} seq @param {unknown} clipId */
  function findAny(seq, clipId) {
    const id = requireId(clipId, 'clipId');
    for (const [kind, tracks] of /** @type {const} */ ([['video', seq.videoTracks], ['audio', seq.audioTracks], ['text', seq.textTracks]])) {
      for (const track of tracks) {
        const clip = track.clips.find((/** @type {any} */ c) => c.id === id);
        if (clip) return { kind: /** @type {'main'|'video'|'audio'|'text'} */ (track.id === seq.primaryVideoTrackId ? 'main' : kind), track, clip };
      }
    }
    throw fail('CLIP_NOT_FOUND', 'クリップ ' + id + ' が無い');
  }
  /** 絵のあるクリップ（動画・写真）。 @param {any} seq @param {unknown} clipId */
  function findPicture(seq, clipId) {
    const f = findAny(seq, clipId);
    if (f.clip.kind !== 'video' && f.clip.kind !== 'image') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + f.clip.id + ' は映像・写真でない');
    return f;
  }
  /** 絵か文字のクリップ。 @param {any} seq @param {unknown} clipId */
  function findVisual(seq, clipId) {
    const f = findAny(seq, clipId);
    if (f.kind === 'audio') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + f.clip.id + ' は音');
    return f;
  }
  /** @param {any} draft @param {string} before */
  const requireChange = (draft, before) => { if (before === JSON.stringify(draft)) throw fail('NO_CHANGE', '今と同じ'); };
  /** 渡された値が編集データの決まりに合わなければ、INPUT_INVALID で断る。 @param {any} draft */
  const finishInput = draft => finish(draft, 'INPUT_INVALID');
  /** いくつかの命令を続けて使ったあと、revision を 1 つだけ進んだ形にする。 @param {any} start @param {any} project */
  function collapse(start, project) {
    if (project === start) throw fail('NO_CHANGE', '今と同じ');
    const draft = copy(project);
    draft.revision = start.revision;
    return finish(draft);
  }
  /** 続けて命令を使うための始まり（番号 2 以上の形。revision はそのまま）。 @param {any} project @param {any} migration */
  const begin = (project, migration) => open(project, migration).draft;
  /** @param {unknown} v @param {string} name */
  const requireIds = (v, name) => {
    if (!Array.isArray(v) || v.length < 1 || new Set(v).size !== v.length) throw fail('INPUT_INVALID', name + ' は、重複の無い 1 つ以上の ID');
    return v.map(x => requireId(x, name + ' の要素'));
  };

  // ---------------------------------------------------------------- 段へ置く

  /** @param {any} seq */
  const mainTrack = seq => seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId);
  /** @param {any} t */
  const holdsLinked = t => t.id === ORIGINAL_AUDIO_TRACK_ID || t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined);
  /** @param {any} seq */
  const bottomZ = seq => [...seq.videoTracks, ...seq.textTracks].reduce((m, t) => Math.min(m, t.zOrder), 0);

  /**
   * 主でない段へ置く。first があれば、まずそこ。無理なら、同じ種類・同じ側（主より手前か奥か）・同じ動き方の空いている段、無ければ段を足す。
   * ロックした段には置かない。
   * @param {any} seq @param {any} clip @param {{kind: string, followMode: string, below?: boolean, first?: any}} o
   */
  function placeClip(seq, clip, o) {
    const sound = o.kind === 'audio';
    const usable = (/** @type {any} */ t) => !t.locked && (sound || fits(t.clips, clip));
    let track = o.first && usable(o.first) ? o.first : undefined;
    if (!track) {
      const list = o.kind === 'text' ? seq.textTracks : sound ? seq.audioTracks : overlayTracks(seq);
      const z = mainTrack(seq).zOrder;
      track = list.find((/** @type {any} */ t) => usable(t) && t.followMode === o.followMode && t.enabled && (sound ? !t.muted && t.gain === 1 && !holdsLinked(t) : (t.zOrder < z) === !!o.below));
    }
    if (!track) {
      if (sound) track = addAudioTrack(seq, o.followMode === 'fixed' ? 'track-bgm' : 'track-effect', o.followMode === 'fixed' ? 'BGM' : '効果音', o.followMode);
      else {
        track = o.kind === 'text' ? addTextTrack(seq, o.followMode) : addOverlayTrack(seq, o.followMode);
        if (o.kind !== 'text' && clip.kind === 'video') track.name = '重ねた動画';
        if (o.below) track.zOrder = bottomZ(seq) - 1;
      }
    }
    track.clips.push(clip);
    sortByStart(track.clips);
    return track;
  }

  // ---------------------------------------------------------------- 見た目・キーフレーム・アニメーション

  /**
   * 見た目を変える。渡した項目だけ。crop・color・mask などは中の項目ごとに重ねる。項目に null を渡すと解除。look: null は全部解除。
   * 既定の値（反転なし・通常の混ぜ方・色や切り抜きの 0）は、書かずに消す。
   * @param {any} project @param {{clipId: string, look: Record<string, any>|null, migration?: any}} input
   */
  function setLook(project, input) {
    requireKeys(input, ['clipId', 'look', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findPicture(seq, input.clipId);
    const before = JSON.stringify(clip);
    applyLook(clip, input);
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /** 見た目の変更を重ねる（場面・重ねた物と、コンパウンド全体で同じ決まり）。 @param {any} clip look を持つ入れ物 @param {{look: Record<string, any>|null}} input */
  function applyLook(clip, input) {
    if (input.look === null) delete clip.look;
    else {
      requireKeys(input.look, ['flipHorizontal', 'flipVertical', 'blendMode', ...LOOK_OBJECTS]);
      const look = { ...clip.look };
      for (const [k, v] of Object.entries(input.look)) {
        if (v === undefined) continue;
        if (v === null || (k.startsWith('flip') && v === false) || (k === 'blendMode' && v === 'normal')) { delete look[k]; continue; }
        if (!LOOK_OBJECTS.includes(k)) { look[k] = v; continue; }
        if (!isObj(v)) throw fail('INPUT_INVALID', k + ' はオブジェクト');
        const next = k === 'effects' ? mergeEffects(look[k], copy(v)) : { ...look[k], ...copy(v) };
        if (k === 'mask' && look.mask && v.shape !== undefined && (v.shape === PEN_SHAPE) !== (look.mask.shape === PEN_SHAPE)) {
          // ペンの形と図形では持てる項目が違う。前の形だけの項目は、渡されていなければ消す
          const carried = v.shape === PEN_SHAPE ? PEN_MASK_KEYS : Object.keys(next).filter(name => name !== 'points');
          for (const name of Object.keys(next)) if (!carried.includes(name) && !(name in v)) delete next[name];
        }
        if (k === 'color' || k === 'crop') for (const [name, x] of Object.entries(next)) if (x === null || (x === 0 && (k === 'crop' || COLOR_KEYS.includes(name)))) delete next[name];
        if (Object.keys(next).length) look[k] = next; else delete look[k];
      }
      if (Object.keys(look).length) clip.look = look; else delete clip.look;
    }
  }

  /**
   * 変形の中心（アンカー）を変える（VS-77）。値は素材の中の割合（0〜1。0.5 が真ん中）。渡した項目だけ。
   * @param {any} project @param {{clipId: string, anchorX?: number, anchorY?: number, migration?: any}} input
   */
  function setAnchor(project, input) {
    requireKeys(input, ['clipId', 'anchorX', 'anchorY', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findPicture(seq, input.clipId);
    const before = JSON.stringify(clip);
    for (const k of /** @type {const} */ (['anchorX', 'anchorY'])) {
      const v = input[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !(v >= 0 && v <= 1)) throw fail('INPUT_INVALID', k + ' は 0〜1 の数');
      clip.transform = { ...clip.transform, [k]: v };
    }
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /** @param {unknown} property */
  const requireProperty = property => { if (!ALL_KEYFRAME_PROPERTIES.includes(/** @type {string} */ (property))) throw fail('INPUT_INVALID', 'property は ' + ALL_KEYFRAME_PROPERTIES.join('・')); return /** @type {string} */ (property); };
  /** マスクの動きは、マスクのある映像・写真だけ。 @param {any} clip @param {string} property */
  const requireMaskFor = (clip, property) => { if (MASK_KEYFRAME_PROPERTIES.includes(property) && !(clip.look && clip.look.mask)) throw fail('INPUT_INVALID', 'マスクの動きは、マスクを付けてから'); };
  /** その property の点が持つ値の名前。 @param {string} property */
  const valueKeys = property => (['position', 'scale', 'maskPosition', 'maskScale'].includes(property) ? ['x', 'y'] : ['value']);
  /** 点の曲線（ease）と通り道（path）を書き換える。null は解除。 @param {any} point @param {any} input @param {string} property */
  function applyCurve(point, input, property) {
    if (input.ease !== undefined) { if (input.ease === null) delete point.ease; else point.ease = copy(input.ease); }
    if (input.path !== undefined) {
      if (property !== 'position') throw fail('INPUT_INVALID', 'path（通り道）は位置だけ');
      if (input.path === null) delete point.path; else point.path = copy(input.path);
    }
  }
  /** キーフレームを 1 つの命令で直す共通の形。 @param {any} project @param {any} input @param {(points: any[], property: string, find: (t: unknown) => number) => void} change */
  function editKeyframes(project, input, change) {
    const { draft, seq } = open(project, input.migration);
    const { clip } = findVisual(seq, input.clipId);
    const property = requireProperty(input.property);
    requireMaskFor(clip, property);
    const before = JSON.stringify(clip);
    const points = copy((clip.keyframes && clip.keyframes[property]) || []);
    change(points, property, t => points.findIndex((/** @type {any} */ p) => p.timeUs === t));
    points.sort((/** @type {any} */ a, /** @type {any} */ b) => a.timeUs - b.timeUs);
    const keyframes = { ...clip.keyframes };
    if (points.length) keyframes[property] = points; else delete keyframes[property];
    if (Object.keys(keyframes).length) clip.keyframes = keyframes; else delete clip.keyframes;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id, property };
  }
  /** @param {any} input @param {string} name @param {(t: unknown) => number} find */
  const existing = (input, name, find) => {
    const i = find(requireInt(input[name], name));
    if (i < 0) throw fail('KEYFRAME_NOT_FOUND', 'その時刻にキーフレームが無い');
    return i;
  };

  /**
   * キーフレームを打つ。同じ時刻に点があれば、値を書き換える（曲線は、渡したときだけ変わる）。timeUs はクリップの始まりから。
   * position・scale は x と y、rotation・opacity は value。
   * @param {any} project @param {{clipId: string, property: string, timeUs: number, x?: number, y?: number, value?: number, ease?: any, path?: any, migration?: any}} input
   */
  function addKeyframe(project, input) {
    requireKeys(input, ['clipId', 'property', 'timeUs', 'x', 'y', 'value', 'ease', 'path', 'migration']);
    return editKeyframes(project, input, (points, property, find) => {
      const timeUs = requireInt(input.timeUs, 'timeUs'), keys = valueKeys(property);
      for (const k of ['x', 'y', 'value']) if ((input[/** @type {'x'} */ (k)] !== undefined) !== keys.includes(k)) throw fail('INPUT_INVALID', property + ' の値は ' + keys.join(' と '));
      const i = find(timeUs);
      const point = i < 0 ? { timeUs } : points[i];
      for (const k of keys) point[k] = input[/** @type {'x'} */ (k)];
      applyCurve(point, input, property);
      if (i < 0) points.push(point);
    });
  }
  /** 点を動かす（時刻 toTimeUs と値のどちらか、または両方）。 @param {any} project @param {{clipId: string, property: string, timeUs: number, toTimeUs?: number, x?: number, y?: number, value?: number, migration?: any}} input */
  function moveKeyframe(project, input) {
    requireKeys(input, ['clipId', 'property', 'timeUs', 'toTimeUs', 'x', 'y', 'value', 'migration']);
    return editKeyframes(project, input, (points, property, find) => {
      const point = points[existing(input, 'timeUs', find)];
      if (input.toTimeUs !== undefined && requireInt(input.toTimeUs, 'toTimeUs') !== point.timeUs) {
        if (find(input.toTimeUs) >= 0) throw fail('KEYFRAME_EXISTS', '動かす先の時刻に、別の点がある');
        point.timeUs = input.toTimeUs;
      }
      for (const k of ['x', 'y', 'value']) {
        const v = input[/** @type {'x'} */ (k)];
        if (v === undefined) continue;
        if (!valueKeys(property).includes(k)) throw fail('INPUT_INVALID', property + ' に ' + k + ' は無い');
        point[k] = v;
      }
    });
  }
  /** 点を消す。 @param {any} project @param {{clipId: string, property: string, timeUs: number, migration?: any}} input */
  function deleteKeyframe(project, input) {
    requireKeys(input, ['clipId', 'property', 'timeUs', 'migration']);
    return editKeyframes(project, input, (points, _p, find) => { points.splice(existing(input, 'timeUs', find), 1); });
  }
  /** 点の次までの進み方（ease）と、位置の通り道（path）を変える。null は解除。 @param {any} project @param {{clipId: string, property: string, timeUs: number, ease?: any, path?: any, migration?: any}} input */
  function setKeyframeCurve(project, input) {
    requireKeys(input, ['clipId', 'property', 'timeUs', 'ease', 'path', 'migration']);
    return editKeyframes(project, input, (points, property, find) => { applyCurve(points[existing(input, 'timeUs', find)], input, property); });
  }

  /** 動きが終わったあと（最後の点のあと）の動き。'repeat'（くり返す）・'pingpong'（行き来する）・null（止まる）。場面と、重ねた動画・写真だけ。 @param {any} project @param {{clipId: string, loop: 'repeat'|'pingpong'|null, migration?: any}} input */
  function setKeyframeLoop(project, input) {
    requireKeys(input, ['clipId', 'loop', 'migration']);
    if (input.loop !== null && !KEYFRAME_LOOPS.includes(input.loop)) throw fail('INPUT_INVALID', 'loop は ' + KEYFRAME_LOOPS.join('・') + '・null');
    const { draft, seq } = open(project, input.migration);
    const { clip } = findPicture(seq, input.clipId);
    if (input.loop && !canLoop(clip)) throw fail('KEYFRAME_NOT_FOUND', '点が 2 つ以上ある項目が無い');
    const before = JSON.stringify(clip);
    if (input.loop) clip.keyframeLoop = input.loop; else delete clip.keyframeLoop;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /**
   * 時刻を持つ配列を、まとめて置き換える（追いかけの結果を入れる形）。渡した配列だけ。null か空の配列は、その配列を消す。何本渡しても、元に戻す 1 回。
   * loop: null なら、終わったあとの動きも一緒に「止まる」にする（追いかけた動きは、くり返すと物から離れる）。
   * @param {any} project @param {{clipId: string, keyframes: Record<string, any[]|null>, loop?: null, migration?: any}} input
   */
  function setKeyframes(project, input) {
    requireKeys(input, ['clipId', 'keyframes', 'loop', 'migration']);
    if (input.loop !== undefined && input.loop !== null) throw fail('INPUT_INVALID', 'loop は null だけ');
    requireKeys(input.keyframes, ALL_KEYFRAME_PROPERTIES);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findVisual(seq, input.clipId);
    const before = JSON.stringify(clip);
    const keyframes = { ...clip.keyframes };
    for (const [property, points] of Object.entries(input.keyframes)) {
      if (points === undefined) continue;
      if (points !== null && !Array.isArray(points)) throw fail('INPUT_INVALID', property + ' は点の配列か null');
      if (points && points.length) { requireMaskFor(clip, property); keyframes[property] = copy(points); } else delete keyframes[property];
    }
    if (Object.keys(keyframes).length) clip.keyframes = keyframes; else delete clip.keyframes;
    if (input.loop === null) delete clip.keyframeLoop;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /**
   * 逆再生にする（reversed: true）・戻す（false）。動画だけ。使う元の範囲と帯の長さは変えない。
   * @param {any} project @param {{clipId: string, reversed: boolean, migration?: any}} input
   */
  function setReverse(project, input) {
    requireKeys(input, ['clipId', 'reversed', 'migration']);
    if (typeof input.reversed !== 'boolean') throw fail('INPUT_INVALID', 'reversed は true か false');
    const { draft, seq } = open(project, input.migration);
    const { clip } = findPicture(seq, input.clipId);
    if (clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', '逆再生は動画だけ');
    const before = JSON.stringify(clip);
    // 動く cover は、前向きの時刻で覚えている。向きを変えるとずれて隠せなくなるので、先に外してもらう
    if (clip.cover?.keyframes) throw fail('INPUT_INVALID', '動くモザイク・ぼかしがある場面は、先に外してから向きを変える');
    if (input.reversed) clip.reversed = true; else delete clip.reversed;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /** アニメーションを変える。渡した欄（in・loop・out）だけ。null は解除。 @param {any} project @param {{clipId: string, in?: any, loop?: any, out?: any, migration?: any}} input */
  function setAnimation(project, input) {
    requireKeys(input, ['clipId', 'in', 'loop', 'out', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findVisual(seq, input.clipId);
    const before = JSON.stringify(clip);
    if (clip.kind !== 'text' && ['in', 'loop', 'out'].some(k => TEXT_ONLY_ANIMATION_TYPES.includes(/** @type {any} */ (input)[k]?.type))) throw fail('UNSUPPORTED_CLIP_KIND', 'この動きは、文字だけに付けられる');
    const next = { ...clip.animation };
    for (const k of /** @type {const} */ (['in', 'loop', 'out'])) {
      if (input[k] === undefined) continue;
      if (input[k] === null) delete next[k]; else next[k] = copy(input[k]);
    }
    const edge = (/** @type {any} */ a) => (a && Number.isSafeInteger(a.durationUs) ? a.durationUs : 0);
    if (edge(next.in) + edge(next.out) > lengthOf(clip)) throw fail('ANIMATION_TOO_LONG', '始まりと終わりの動きの合計が、クリップより長い');
    if (Object.keys(next).length) clip.animation = next; else delete clip.animation;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /**
   * 前の場面との切り替え。type は種類の名前（null は名前なし = 今の混ぜ合わせ）。混ざっていなければ混ぜる（長さの既定は 0.5 秒。場面が短ければ短く）。
   * remove: true で切り替えを外す。
   * @param {any} project @param {{clipId: string, type?: string|null, durationUs?: number, remove?: boolean, migration?: any}} input
   */
  function setTransition(project, input) {
    requireKeys(input, ['clipId', 'type', 'durationUs', 'remove', 'migration']);
    const { draft, seq, main, excess } = open(project, input.migration);
    const id = requireId(input.clipId, 'clipId');
    if (!main.clips.some((/** @type {any} */ c) => c.id === id)) throw fail('CLIP_NOT_FOUND', '場面が無い');
    if (input.durationUs !== undefined && !(requireInt(input.durationUs, 'durationUs') > 0)) throw fail('INPUT_INVALID', 'durationUs は 1 以上');
    const before = copy(main.clips);
    const links = unfold(seq, main);
    const clip = main.clips.find((/** @type {any} */ c) => c.id === id);
    if (input.remove) {
      if (!links.delete(id)) throw fail('NO_CHANGE', '切り替えは無い');
    } else {
      if (input.durationUs !== undefined || !links.has(id)) linkCrossfade(seq, main, links, id, input.durationUs ?? CROSSFADE_US);
      if (input.type === null) delete clip.transitionType; else if (input.type !== undefined) clip.transitionType = input.type;
    }
    fold(seq, main, links);
    normalizeFades(draft);
    if (sameValue(before, main.clips)) throw fail('NO_CHANGE', '今と同じ');
    rebuildLinkedAudio(seq, draft.assets);
    const separatedClipIds = separateOverlaps(seq);
    guardEffects(seq, excess);
    return { project: finishInput(draft), clipId: id, separatedClipIds };
  }

  // ---------------------------------------------------------------- 音

  /**
   * 音の設定を変える。clipId は、音のクリップか、動画の場面（組の音を変える）。gainDb 0・channel 'stereo'・空の effects（か null）は、書かずに消す。effects（番号 6）は、並びを丸ごと置き換える。
   * 速さを 1 倍でなくすと組の音は無くなり、この設定も消える（今までの決まり）。
   * @param {any} project @param {{clipId: string, gain?: number, gainDb?: number, channel?: string, pan?: number, fadeInUs?: number, fadeOutUs?: number, muted?: boolean, effects?: any[]|null, migration?: any}} input
   */
  function setClipAudio(project, input) {
    requireKeys(input, ['clipId', ...AUDIO_SETTINGS, 'migration']);
    const { draft, seq } = open(project, input.migration);
    let { kind, clip, track } = findAny(seq, input.clipId);
    if (kind !== 'audio') {
      if (clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + clip.id + ' に音は無い');
      const group = clip.linkedGroupId;
      track = seq.audioTracks.find((/** @type {any} */ t) => group !== undefined && t.clips.some((/** @type {any} */ a) => a.linkedGroupId === group));
      if (!track) throw fail('NO_AUDIO', 'この場面に、組の音は無い');
      clip = track.clips.find((/** @type {any} */ a) => a.linkedGroupId === group);
    }
    if (track.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: track.id });
    const before = JSON.stringify(clip);
    for (const k of AUDIO_SETTINGS) {
      const v = input[/** @type {'gain'} */ (k)];
      if (v === undefined) continue;
      const off = (k === 'gainDb' && v === 0) || (k === 'channel' && /** @type {unknown} */ (v) === 'stereo') ||
        (/** @type {string} */ (k) === 'effects' && (v === null || (Array.isArray(v) && !(/** @type {any} */ (v).length))));
      if (off) delete clip[k]; else clip[k] = /** @type {string} */ (k) === 'effects' ? copy(v) : v;
    }
    if (requireInt(clip.fadeInUs, 'fadeInUs') + requireInt(clip.fadeOutUs, 'fadeOutUs') > lengthOf(clip)) throw fail('FADE_TOO_LONG', 'フェードの合計がクリップの長さを超える');
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  // ---------------------------------------------------------------- 段を足す・段の設定

  /**
   * 段を足す。video・text は side で主の手前（'above'。既定）か奥（'below'）。
   * @param {any} project @param {{kind: 'video'|'text'|'audio', side?: 'above'|'below', followMode?: string, name?: string, trackId?: string, migration?: any}} input
   */
  function addTrack(project, input) {
    requireKeys(input, ['kind', 'side', 'followMode', 'name', 'trackId', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { kind } = input, side = input.side ?? 'above', mode = input.followMode ?? (kind === 'audio' ? 'fixed' : 'follow-main');
    if (!['video', 'text', 'audio'].includes(kind)) throw fail('INPUT_INVALID', "kind は 'video'・'text'・'audio'");
    if (side !== 'above' && side !== 'below') throw fail('INPUT_INVALID', "side は 'above' か 'below'");
    if (mode !== 'follow-main' && mode !== 'fixed') throw fail('INPUT_INVALID', "followMode は 'follow-main' か 'fixed'");
    if (input.trackId !== undefined && [...seq.videoTracks, ...seq.audioTracks, ...seq.textTracks].some((/** @type {any} */ t) => t.id === input.trackId)) throw fail('DUPLICATE_ID', '段の ID が使われている');
    const track = kind === 'audio' ? addAudioTrack(seq, newTrackId(seq, 'track-audio'), '音', mode) : kind === 'text' ? addTextTrack(seq, mode) : addOverlayTrack(seq, mode);
    if (kind === 'video') track.name = '重ねた動画';
    if (kind !== 'audio' && side === 'below') track.zOrder = bottomZ(seq) - 1;
    if (input.name !== undefined) track.name = input.name;
    if (input.trackId !== undefined) track.id = requireId(input.trackId, 'trackId');
    return { project: finishInput(draft), trackId: track.id };
  }

  /**
   * 段の消音・表示・ロック・名前。主の映像の段の消音は、動画の音の段の消音にする（今の再生で効く形）。文字の段に消音は無い。
   * @param {any} project @param {{trackId: string, muted?: boolean, visible?: boolean, locked?: boolean, name?: string, migration?: any}} input
   */
  function setTrack(project, input) {
    requireKeys(input, ['trackId', 'muted', 'visible', 'locked', 'name', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const id = requireId(input.trackId, 'trackId');
    const track = [...seq.videoTracks, ...seq.audioTracks, ...seq.textTracks].find((/** @type {any} */ t) => t.id === id);
    if (!track) throw fail('TRACK_NOT_FOUND', '段が無い');
    for (const k of /** @type {const} */ (['muted', 'visible', 'locked'])) if (input[k] !== undefined && typeof input[k] !== 'boolean') throw fail('INPUT_INVALID', k + ' は true か false');
    const before = JSON.stringify(seq);
    const sound = seq.audioTracks.includes(track);
    if (input.muted !== undefined) {
      if (seq.textTracks.includes(track)) throw fail('INPUT_INVALID', '文字の段に消音は無い');
      if (sound) track.muted = input.muted;
      else if (track.id === seq.primaryVideoTrackId) {
        const own = seq.audioTracks.filter(holdsLinked);
        if (!own.length) throw fail('NO_AUDIO', '動画の音の段が無い');
        for (const t of own) { if (t.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: t.id }); t.muted = input.muted; }
      } else if (input.muted) track.muted = true; else delete track.muted;
    }
    if (input.visible !== undefined) track.enabled = input.visible;
    if (input.locked !== undefined) { if (input.locked) track.locked = true; else delete track.locked; }
    if (input.name !== undefined) track.name = input.name;
    requireChange(seq, before);
    return { project: finishInput(draft), trackId: id };
  }

  // ---------------------------------------------------------------- 重ねる動画・主以外の段の分割と速さ

  /**
   * 動画を、主の段の手前に重ねて足す。入力は appendClip と audioStreams に、startUs と、使う範囲・位置と大きさ・段を足したもの。
   * @param {any} project @param {any} input
   */
  function addOverlayVideo(project, input) {
    if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
    const { startUs, sourceInUs, sourceOutUs, transform, trackId, audioStreams, migration, ...rest } = input;
    if (!Array.isArray(audioStreams)) throw fail('INPUT_INVALID', 'audioStreams（音のストリームの配列。音が無ければ []）が要る');
    const { draft, seq, main } = open(project, migration);
    const id = requireNewClipId(seq, rest.clipId);
    const start = requireInt(startUs, 'startUs');
    requireInsideMain(seq, start);
    const links = unfold(seq, main);
    const shadow = shadowOf(draft, seq, main);
    const made = commands.appendClip(shadow.project, rest);
    fold(seq, main, links);
    const known = draft.assets.find((/** @type {any} */ a) => a.id === made.assetId);
    if (known) { if (!sameValue(known.audioStreams, audioStreams)) throw fail('ASSET_CONFLICT', '同じ assetId で、音の情報が違う'); }
    else draft.assets.push({ ...copy(made.project.assets.find((/** @type {any} */ a) => a.id === made.assetId)), audioStreams: copy(audioStreams) });
    const whole = made.project.sequences[0].videoTracks[0].clips.find((/** @type {any} */ c) => c.id === id);
    const si = requireInt(sourceInUs ?? whole.sourceInUs, 'sourceInUs'), so = requireInt(sourceOutUs ?? whole.sourceOutUs, 'sourceOutUs');
    if (so <= si) throw fail('ZERO_LENGTH', '長さが 0 以下');
    if (si < whole.sourceInUs || so > whole.sourceOutUs) throw fail('SOURCE_OUT_OF_RANGE', '元の動画の範囲の外に出る');
    if (transform !== undefined) requireKeys(transform, TRANSFORM_PATCH);
    const clip = { ...copy(whole), timelineStartUs: start, timelineEndUs: start + so - si, sourceInUs: si, sourceOutUs: so, transform: { ...whole.transform, ...copy(transform ?? {}) } };
    delete clip.linkedGroupId;
    if (audioStreams.length) clip.linkedGroupId = newGroupId(seq, 'g-' + id);
    let first;
    if (trackId !== undefined) {
      first = overlayTracks(seq).find((/** @type {any} */ t) => t.id === trackId);
      if (!first) throw fail('TRACK_NOT_FOUND', '重ねる段が無い');
      if (!fits(first.clips, clip)) throw fail('OVERLAP', 'その段の別のクリップと重なる');
    }
    const track = placeClip(seq, clip, { kind: 'video', followMode: first ? first.followMode : 'follow-main', first });
    rebuildLinkedAudio(seq, draft.assets);
    return { project: finishInput(draft), clipId: id, trackId: track.id, assetId: made.assetId };
  }

  /**
   * 場面の一部だけにモザイクかぼかしをかける。場面そのものに持たせる（cover）ので、分割・長さ・速さ・複製に必ず付いてくる。
   * 場面に付けてあったマスクをそのまま使うときは、cover の側へ移す。付けてあった cover は置き換える。1 回で戻る。
   * @param {any} project @param {{clipId: string, look: Record<string, any>, keyframes?: Record<string, any[]>, migration?: any}} input
   */
  function addRegionCover(project, input) {
    requireKeys(input, ['clipId', 'look', 'keyframes', 'migration']);
    requireKeys(input.look, ['mask', 'mosaic', 'blur']);
    if (!isObj(input.look.mask) || (!input.look.mosaic && !input.look.blur)) throw fail('INPUT_INVALID', 'mask と、mosaic か blur が要る');
    if (input.keyframes !== undefined) requireKeys(input.keyframes, MASK_KEYFRAME_PROPERTIES);
    const { draft, seq } = open(project, input.migration);
    const found = findPicture(seq, input.clipId);
    if (found.kind !== 'main') throw fail('UNSUPPORTED_CLIP_KIND', '主の段の場面を選ぶ');
    const clip = found.clip, before = JSON.stringify(clip);
    let keyframes = input.keyframes;
    if (clip.look?.mask && sameValue(clip.look.mask, input.look.mask)) {
      if (keyframes === undefined && clip.keyframes) keyframes = Object.fromEntries(MASK_KEYFRAME_PROPERTIES.filter(k => clip.keyframes[k]).map(k => [k, clip.keyframes[k]]));
      delete clip.look.mask; // 場面の側のマスクの動きは pruneV5 が消す
      if (!Object.keys(clip.look).length) delete clip.look;
    }
    clip.cover = { ...copy(input.look), ...(keyframes && Object.keys(keyframes).length ? { keyframes: copy(keyframes) } : {}) };
    // 速度カーブのある場面では、動きを中身の上の時刻で覚える
    if (clip.speedCurve) retimeCover(clip, t => contentUsAt(clip, clip.timelineStartUs + t));
    if (clip.reversed && clip.cover.keyframes && input.keyframes === undefined) delete clip.cover.keyframes;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /** 場面の一部だけのモザイク・ぼかしを外す。 @param {any} project @param {{clipId: string, migration?: any}} input */
  function removeRegionCover(project, input) {
    requireKeys(input, ['clipId', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findPicture(seq, input.clipId);
    const before = JSON.stringify(clip);
    delete clip.cover;
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  /** 声と字幕の組。 @param {any} seq @param {string} clipId */
  const groupOf = (seq, clipId) => (seq.voiceGroups || []).find((/** @type {any} */ g) => g.textClipId === clipId || g.audioClipId === clipId);

  /** 主でない段のクリップ（重ねた映像・写真、文字、音）を分ける。 @param {any} project @param {{clipId: string, atUs: number, newClipId: string, migration?: any}} input */
  function splitItem(project, input) {
    requireKeys(input, ['clipId', 'atUs', 'newClipId', 'migration']);
    const { draft, seq, excess } = open(project, input.migration);
    const at = requireInt(input.atUs, 'atUs');
    const { kind, track, clip } = findAny(seq, input.clipId);
    if (kind === 'main') throw fail('UNSUPPORTED_CLIP_KIND', '主の段の場面は splitClip で分ける');
    if (kind === 'audio' && clip.linkedGroupId !== undefined) throw fail('LINKED_AUDIO', '動画の音は、映像と別に分けられない');
    if (groupOf(seq, clip.id)) throw fail('VOICE_GROUPED', '声と字幕の組は、先に組を解く');
    const newId = requireNewClipId(seq, input.newClipId);
    const ts = clip.timelineStartUs, te = clip.timelineEndUs;
    if (at < ts || at > te) throw fail('SPLIT_OUT_OF_RANGE', '分割の位置がクリップの外');
    if (at === ts || at === te) throw fail('ZERO_LENGTH', '分けると長さが 0 になる');
    if (clip.kind === 'image' && overlayClips(seq).length >= limits.overlay) throw fail('OVERLAY_TOO_MANY', '重ねた写真は ' + limits.overlay + ' 枚まで');
    const right = copy(clip), whole = copy(clip);
    right.id = newId;
    right.timelineStartUs = at;
    clip.timelineEndUs = at;
    if (clip.sourceInUs !== undefined) {
      const D = BigInt(te - ts), span = BigInt(clip.sourceOutUs - clip.sourceInUs);
      const mid = clip.speedCurve ? curveSplit(whole, at - ts) : clip.sourceInUs + Number((BigInt(at - ts) * span * 2n + D) / (2n * D));
      if (mid <= clip.sourceInUs || mid >= clip.sourceOutUs) throw fail('ZERO_LENGTH', '分けると元の範囲の長さが 0 になる');
      if (clip.reversed) {
        // 帯の左側が、元の動画の後ろの方を使う
        const flipped = clip.sourceOutUs - (mid - clip.sourceInUs);
        right.sourceOutUs = flipped;
        clip.sourceInUs = flipped;
      } else {
        clip.sourceOutUs = mid;
        right.sourceInUs = mid;
      }
    }
    if (clip.kind === 'audio') {
      Object.assign(clip, fitFades(clip.fadeInUs, 0, lengthOf(clip)));
      Object.assign(right, fitFades(0, right.fadeOutUs, lengthOf(right)));
    }
    if (clip.animation) {
      delete clip.animation.out;
      delete right.animation.in;
      for (const c of [clip, right]) if (!Object.keys(c.animation).length) delete c.animation;
    }
    shiftClipTimes(right, at - ts, contentShift(whole, right, at - ts));
    fitAnimation(clip);
    fitAnimation(right);
    track.clips.push(right);
    sortByStart(track.clips);
    joinCompound(seq, clip.id, newId);
    if (right.kind === 'video') {
      splitLinkedAudio(seq, draft.assets, right);
      rebuildLinkedAudio(seq, draft.assets);
    }
    guardEffects(seq, excess);
    return { project: finish(draft), leftClipId: clip.id, rightClipId: newId };
  }

  /** 重ねた動画の速さ（speed か rate。setClipSpeed と同じ値）。始まりは動かさず、ほかのものも動かさない。重なったら別の段へ移す。 @param {any} project @param {{clipId: string, speed?: number, rate?: {num: number, den: number}, migration?: any}} input */
  function setItemSpeed(project, input) {
    requireKeys(input, ['clipId', 'speed', 'rate', 'migration']);
    const speed = speedInput(input);
    const { draft, seq } = open(project, input.migration);
    const { kind, track, clip } = findAny(seq, input.clipId);
    if (kind !== 'video' || clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', '速さを変えられるのは、重ねた動画だけ（主の段は setClipSpeed）');
    const length = timelineLengthFor(clip.sourceOutUs - clip.sourceInUs, speed);
    if (!clip.speedCurve && (speedOf(clip) === speed || length === lengthOf(clip))) throw fail('NO_CHANGE', '今と同じ速さ');
    if (speed.value === 1 && clip.linkedGroupId === undefined && draft.assets.find((/** @type {any} */ a) => a.id === clip.assetId).audioStreams.length > 0) clip.linkedGroupId = newGroupId(seq, 'g-' + clip.id);
    return resizeItem({ draft, seq, track, clip, length, curve: null });
  }

  /** 重ねた動画の帯の長さと速度カーブを変える（始まりと元の範囲は変えない）。重なったら別の段へ移す。 @param {{draft: any, seq: any, track: any, clip: any, length: number, curve: readonly any[]|null}} o */
  function resizeItem({ draft, seq, track, clip, length, curve }) {
    if (length < Math.floor(1e6 * seq.frameRate.den / seq.frameRate.num)) throw fail('SPEED_TOO_SHORT', 'その速さでは、1 コマより短くなる');
    retimeClip(clip, length, curve);
    clip.timelineEndUs = clip.timelineStartUs + length;
    fitAnimation(clip);
    if (!fits(track.clips, clip)) {
      track.clips.splice(track.clips.indexOf(clip), 1);
      placeClip(seq, clip, { kind: 'video', followMode: track.followMode, below: track.zOrder < mainTrack(seq).zOrder });
    }
    rebuildLinkedAudio(seq, draft.assets);
    return { project: finish(draft), clipId: clip.id, timelineStartUs: clip.timelineStartUs, timelineEndUs: clip.timelineEndUs };
  }

  // ---------------------------------------------------------------- リンク・声と字幕の組・キャラクター

  /**
   * リンクを解く。動画の場面（か、その組の音）なら、音を映像と別のクリップにする（場面についていく段へ移す。映像の場面の音は鳴らなくなり、分けた音が鳴る）。
   * 声と字幕の組のクリップなら、組を解く。
   * @param {any} project @param {{clipId: string, migration?: any}} input
   */
  function unlinkClips(project, input) {
    requireKeys(input, ['clipId', 'migration']);
    const { draft, seq, excess } = open(project, input.migration);
    const found = findAny(seq, input.clipId);
    const group = groupOf(seq, found.clip.id);
    if (group) {
      seq.voiceGroups.splice(seq.voiceGroups.indexOf(group), 1);
      return { project: finish(draft), clipIds: [group.textClipId, group.audioClipId] };
    }
    const link = found.clip.linkedGroupId;
    if (link === undefined) throw fail('NO_CHANGE', 'リンクしていない');
    const video = seq.videoTracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.linkedGroupId === link);
    if (video && video.reversed) throw fail('REVERSED_LINKED', '逆再生の場面の音は、分けられない');
    const from = seq.audioTracks.find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId === link));
    if (!from) throw fail('NO_AUDIO', 'この場面に、組の音は無い');
    if (from.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: from.id });
    const audio = from.clips.find((/** @type {any} */ c) => c.linkedGroupId === link);
    from.clips.splice(from.clips.indexOf(audio), 1);
    delete audio.linkedGroupId;
    delete video.linkedGroupId;
    moveNoise(video, audio);
    // 段の音量と消音は、クリップへ移して、聞こえ方を変えない
    audio.gain *= from.gain;
    audio.muted = audio.muted || from.muted;
    placeClip(seq, audio, { kind: 'audio', followMode: 'follow-main' });
    joinCompound(seq, video.id, audio.id);
    guardEffects(seq, excess);
    return { project: finish(draft), clipIds: [video.id, audio.id] };
  }

  /** 分けた映像と音を、もう一度リンクする。同じ素材で、時刻と元の範囲がぴったり同じときだけ。 @param {any} project @param {{clipIds: string[], migration?: any}} input */
  function linkClips(project, input) {
    requireKeys(input, ['clipIds', 'migration']);
    const { draft, seq, excess } = open(project, input.migration);
    const ids = requireIds(input.clipIds, 'clipIds');
    const found = ids.map(id => findAny(seq, id));
    const v = found.find(f => f.clip.kind === 'video'), a = found.find(f => f.clip.kind === 'audio');
    if (ids.length !== 2 || !v || !a) throw fail('INPUT_INVALID', '動画と音を 1 つずつ渡す');
    if (groupOf(seq, a.clip.id)) throw fail('VOICE_GROUPED', '声と字幕の組の音は、動画にリンクできない');
    const times = linkedAudioTimes(v.clip, draft.assets.find((/** @type {any} */ x) => x.id === v.clip.assetId));
    if (v.clip.linkedGroupId !== undefined || a.clip.linkedGroupId !== undefined || a.clip.assetId !== v.clip.assetId || !times ||
      !Object.entries(times).every(([k, x]) => a.clip[k] === x)) throw fail('LINK_MISMATCH', '同じ素材の、同じ時刻・同じ範囲の映像と音だけをリンクできる');
    a.track.clips.splice(a.track.clips.indexOf(a.clip), 1);
    const group = newGroupId(seq, 'g-' + v.clip.id);
    v.clip.linkedGroupId = a.clip.linkedGroupId = group;
    moveNoise(a.clip, v.clip);
    const to = originalAudioTrack(seq);
    if (to.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: to.id });
    to.clips.push(a.clip);
    sortByStart(to.clips);
    rebuildLinkedAudio(seq, draft.assets);
    guardEffects(seq, excess);
    return { project: finish(draft), clipIds: [v.clip.id, a.clip.id] };
  }

  /** @param {any} draft @param {string} id */
  const characterOf = (draft, id) => {
    const c = (draft.characters || []).find((/** @type {any} */ x) => x.id === id);
    if (!c) throw fail('CHARACTER_NOT_FOUND', 'キャラクターが無い');
    return c;
  };
  /** キャラクターの字幕の見た目を、組の文字に当てる。 @param {any} draft @param {any} textClip @param {string} id */
  const applyCharacter = (draft, textClip, id) => { const c = characterOf(draft, id); if (c.subtitleStyle) textClip.style = copy(c.subtitleStyle); };

  /**
   * 声と字幕の組を作る。文字は、音の始まりと終わりに合わせる（重なれば別の段へ）。characterId があれば、そのキャラクターの字幕の見た目にする。
   * @param {any} project @param {{groupId: string, textClipId: string, audioClipId: string, voice: any, characterId?: string, migration?: any}} input
   */
  function createVoiceGroup(project, input) {
    requireKeys(input, ['groupId', 'textClipId', 'audioClipId', 'voice', 'characterId', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const id = requireId(input.groupId, 'groupId');
    if ((seq.voiceGroups || []).some((/** @type {any} */ g) => g.id === id)) throw fail('DUPLICATE_ID', '組の ID が使われている');
    const text = findAny(seq, input.textClipId), audio = findAny(seq, input.audioClipId);
    if (text.kind !== 'text' || audio.kind !== 'audio') throw fail('UNSUPPORTED_CLIP_KIND', '文字と音を 1 つずつ渡す');
    if (audio.clip.linkedGroupId !== undefined) throw fail('LINKED_AUDIO', '動画の音は、組にできない');
    if (groupOf(seq, text.clip.id) || groupOf(seq, audio.clip.id)) throw fail('VOICE_GROUPED', 'もう別の組に入っている');
    if (input.characterId !== undefined) applyCharacter(draft, text.clip, input.characterId);
    text.clip.timelineStartUs = audio.clip.timelineStartUs;
    text.clip.timelineEndUs = audio.clip.timelineEndUs;
    fitAnimation(text.clip);
    if (text.track.followMode !== audio.track.followMode || !fits(text.track.clips, text.clip)) {
      text.track.clips.splice(text.track.clips.indexOf(text.clip), 1);
      placeClip(seq, text.clip, { kind: 'text', followMode: audio.track.followMode });
    } else sortByStart(text.track.clips);
    seq.voiceGroups = [...(seq.voiceGroups || []), { id, textClipId: text.clip.id, audioClipId: audio.clip.id, ...(input.characterId !== undefined ? { characterId: input.characterId } : {}), voice: copy(input.voice) }];
    return { project: finishInput(draft), groupId: id };
  }

  /** 組の声の情報（渡した項目だけ。null は消す）と、キャラクター（null は外す）を変える。 @param {any} project @param {{groupId: string, voice?: any, characterId?: string|null}} input */
  function setVoiceGroup(project, input) {
    requireKeys(input, ['groupId', 'voice', 'characterId']);
    const { draft, seq } = open(project);
    const group = (seq.voiceGroups || []).find((/** @type {any} */ g) => g.id === input.groupId);
    if (!group) throw fail('VOICE_GROUP_NOT_FOUND', '声と字幕の組が無い');
    const before = JSON.stringify(seq);
    if (input.voice !== undefined) {
      if (!isObj(input.voice)) throw fail('INPUT_INVALID', 'voice はオブジェクト');
      for (const [k, v] of Object.entries(input.voice)) if (v === null) delete group.voice[k]; else group.voice[k] = copy(v);
    }
    if (input.characterId === null) delete group.characterId;
    else if (input.characterId !== undefined) {
      const text = findAny(seq, group.textClipId);
      if (text.track.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: text.track.id });
      applyCharacter(draft, text.clip, input.characterId);
      group.characterId = input.characterId;
    }
    requireChange(seq, before);
    return { project: finishInput(draft), groupId: group.id };
  }

  /** @param {any} project @param {{characterId: string, name: string, subtitleStyle?: any, voice?: any, migration?: any}} input */
  function addCharacter(project, input) {
    requireKeys(input, ['characterId', 'name', 'subtitleStyle', 'voice', 'tachie', 'migration']);
    const { draft } = open(project, input.migration);
    const id = requireId(input.characterId, 'characterId');
    if ((draft.characters || []).some((/** @type {any} */ c) => c.id === id)) throw fail('DUPLICATE_ID', 'キャラクターの ID が使われている');
    draft.characters = [...(draft.characters || []), copy({ id, name: input.name, subtitleStyle: input.subtitleStyle, voice: input.voice, ...(input.tachie !== undefined ? { tachie: input.tachie } : {}) })];
    return { project: finishInput(draft), characterId: id };
  }
  /** 名前・字幕の見た目・声を変える（null は消す）。組の文字の見た目は、付け直すまで変わらない。 @param {any} project @param {{characterId: string, name?: string, subtitleStyle?: any, voice?: any, tachie?: any}} input */
  function setCharacter(project, input) {
    requireKeys(input, ['characterId', 'name', 'subtitleStyle', 'voice', 'tachie']);
    const { draft } = open(project);
    const c = characterOf(draft, input.characterId);
    const before = JSON.stringify(c);
    if (input.name !== undefined) c.name = input.name;
    for (const k of /** @type {const} */ (['subtitleStyle', 'voice', 'tachie'])) {
      if (input[k] === null) delete c[k]; else if (input[k] !== undefined) c[k] = copy(input[k]);
    }
    requireChange(c, before);
    return { project: finishInput(draft), characterId: c.id };
  }
  /** キャラクターを消す。組は残り、指していた印だけ外す。 @param {any} project @param {{characterId: string}} input */
  function deleteCharacter(project, input) {
    requireKeys(input, ['characterId']);
    const { draft } = open(project);
    const c = characterOf(draft, input.characterId);
    draft.characters.splice(draft.characters.indexOf(c), 1);
    for (const s of draft.sequences) for (const g of s.voiceGroups || []) if (g.characterId === c.id) delete g.characterId;
    return { project: finish(draft), characterId: c.id };
  }

  // ---------------------------------------------------------------- 画面の形・マーカー

  /**
   * 画面の大きさ（比率）・はめ込み・背景。既定（contain・black）は、書かずに消す。置いてあるものの位置と大きさは変えない。
   * width・height は 2〜8192 の偶数（実験的な初期値）。
   * frameRate（1 秒のコマ数）は、作ったばかりの編集（場面が 1 つだけで、ほかに何も置いていない）でだけ変えられる。場面の終わりは、新しいコマの境目に切り下げる。
   * @param {any} project @param {{width?: number, height?: number, fit?: string, background?: string, frameRate?: number, migration?: any}} input
   */
  function setFormat(project, input) {
    requireKeys(input, ['width', 'height', 'fit', 'background', 'frameRate', 'migration']);
    const { draft, seq, main } = open(project, input.migration);
    const before = JSON.stringify(seq);
    for (const k of /** @type {const} */ (['width', 'height'])) {
      const v = input[k];
      if (v === undefined) continue;
      if (!(Number.isSafeInteger(v) && v >= 2 && v <= 8192 && v % 2 === 0)) throw fail('INPUT_INVALID', k + ' は 2〜8192 の偶数');
      seq[k] = v;
    }
    if (input.fit !== undefined) { if (input.fit === 'contain') delete seq.fit; else seq.fit = input.fit; }
    if (input.background !== undefined) { if (input.background === 'black') delete seq.background; else seq.background = input.background; }
    if (input.frameRate !== undefined) setFrameRate(seq, main, input.frameRate, draft.assets);
    requireChange(seq, before);
    return { project: finishInput(draft) };
  }

  /** @param {any} seq @param {any} main @param {unknown} fps @param {any[]} assets */
  function setFrameRate(seq, main, fps, assets) {
    if (!FRAME_RATE_CHOICES.includes(/** @type {any} */ (fps))) throw fail('INPUT_INVALID', 'コマ数は ' + FRAME_RATE_CHOICES.join('・') + ' のどれか');
    if (seq.frameRate.num === fps && seq.frameRate.den === 1) return;
    const c = main.clips[0];
    const fresh = main.clips.length === 1 && c.timelineStartUs === 0 && !c.speedCurve && c.sourceOutUs - c.sourceInUs === c.timelineEndUs
      && allClips(seq).every(x => x === c || (x.linkedGroupId !== undefined && x.linkedGroupId === c.linkedGroupId)) && !(seq.markers || []).length && !c.keyframes && !c.animation;
    if (!fresh) throw fail('INPUT_INVALID', 'コマ数は、始めたばかりの編集でだけ変えられる');
    seq.frameRate = { num: fps, den: 1 };
    const end = grid.frameToUs(grid.usToFrame(c.timelineEndUs, seq.frameRate), seq.frameRate);
    if (end <= 0) throw fail('INPUT_INVALID', '場面が 1 コマより短くなる');
    c.timelineEndUs = end;
    c.sourceOutUs = c.sourceInUs + end;
    if (c.fadeInUs) c.fadeInUs = Math.min(c.fadeInUs, end);
    if (c.fadeOutUs) c.fadeOutUs = Math.min(c.fadeOutUs, end);
    rebuildLinkedAudio(seq, assets);
  }

  /** @param {any} seq @param {unknown} id */
  const markerOf = (seq, id) => {
    const m = (seq.markers || []).find((/** @type {any} */ x) => x.id === id);
    if (!m) throw fail('MARKER_NOT_FOUND', 'マーカーが無い');
    return m;
  };
  /** マーカーを置く。時刻は編集の先頭から。場面を直しても、マーカーの時刻は動かない。 @param {any} project @param {{markerId: string, timeUs: number, name?: string, color?: string, migration?: any}} input */
  function addMarker(project, input) {
    requireKeys(input, ['markerId', 'timeUs', 'name', 'color', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const id = requireId(input.markerId, 'markerId');
    if ((seq.markers || []).some((/** @type {any} */ m) => m.id === id)) throw fail('DUPLICATE_ID', 'マーカーの ID が使われている');
    seq.markers = [...(seq.markers || []), copy({ id, timeUs: requireInt(input.timeUs, 'timeUs'), name: input.name, color: input.color })].sort((a, b) => a.timeUs - b.timeUs);
    return { project: finishInput(draft), markerId: id };
  }
  /** @param {any} project @param {{markerId: string, timeUs?: number, name?: string|null, color?: string|null}} input */
  function setMarker(project, input) {
    requireKeys(input, ['markerId', 'timeUs', 'name', 'color']);
    const { draft, seq } = open(project);
    const m = markerOf(seq, input.markerId);
    const before = JSON.stringify(m);
    if (input.timeUs !== undefined) m.timeUs = requireInt(input.timeUs, 'timeUs');
    for (const k of /** @type {const} */ (['name', 'color'])) { if (input[k] === null) delete m[k]; else if (input[k] !== undefined) m[k] = input[k]; }
    requireChange(m, before);
    seq.markers.sort((/** @type {any} */ a, /** @type {any} */ b) => a.timeUs - b.timeUs);
    return { project: finishInput(draft), markerId: m.id };
  }
  /** @param {any} project @param {{markerId: string}} input */
  function deleteMarker(project, input) {
    requireKeys(input, ['markerId']);
    const { draft, seq } = open(project);
    seq.markers.splice(seq.markers.indexOf(markerOf(seq, input.markerId)), 1);
    return { project: finish(draft), markerId: input.markerId };
  }

  // ---------------------------------------------------------------- まとめて削除・移動

  /** 選んだ ID を、主の場面とそれ以外に分ける。一緒に選んだ映像の組の音は、映像に任せる。 @param {any} seq @param {unknown} clipIds */
  function selection(seq, clipIds) {
    const found = requireIds(clipIds, 'clipIds').map(id => findAny(seq, id));
    const videoGroups = new Set(found.filter(f => f.clip.kind === 'video').map(f => f.clip.linkedGroupId));
    const rest = found.filter(f => !(f.kind === 'audio' && f.clip.linkedGroupId !== undefined && videoGroups.has(f.clip.linkedGroupId)));
    if (rest.some(f => f.kind === 'audio' && f.clip.linkedGroupId !== undefined)) throw fail('LINKED_AUDIO', '動画の音は、映像と別に動かせない・消せない');
    return { scenes: rest.filter(f => f.kind === 'main'), items: rest.filter(f => f.kind !== 'main') };
  }

  /** 場面も足したものも、まとめて消す。 @param {any} project @param {{clipIds: string[], gapPolicy?: 'ripple'|'keep', migration?: any}} input */
  function deleteSelection(project, input) {
    requireKeys(input, ['clipIds', 'gapPolicy', 'migration']);
    const start = begin(project, input.migration);
    const { seq } = open(start);
    const { scenes, items } = selection(seq, input.clipIds);
    let p = start;
    if (items.length) p = v2.deleteItems(p, { clipIds: items.map(f => f.clip.id) }).project;
    if (scenes.length) p = v2.deleteClips(p, { clipIds: scenes.map(f => f.clip.id), ...(input.gapPolicy === undefined ? {} : { gapPolicy: input.gapPolicy }) }).project;
    const result = collapse(start, p);
    const left = new Set(allClips(open(result).seq).map(c => c.id));
    return { project: result, deletedClipIds: allClips(seq).map(c => c.id).filter(id => !left.has(id)) };
  }

  /**
   * まとめて同じ時間だけ動かす。場面の上にあって場面についていくものは、場面と一緒に動く（2 回は動かさない）。
   * 場面が、選んでいない場面に重なるなら OVERLAP（何も動かない）。
   * @param {any} project @param {{clipIds: string[], deltaUs: number, migration?: any}} input
   */
  function moveSelection(project, input) {
    requireKeys(input, ['clipIds', 'deltaUs', 'migration']);
    const d = requireInt(input.deltaUs, 'deltaUs');
    if (d === 0) throw fail('NO_CHANGE', 'deltaUs が 0');
    const start = begin(project, input.migration);
    const { seq } = open(start);
    const { scenes, items } = selection(seq, input.clipIds);
    const moved = scenes.map(f => f.clip);
    const carried = (/** @type {any} */ f) => f.track.followMode === 'follow-main' && moved.some(s => s.timelineStartUs <= f.clip.timelineStartUs && f.clip.timelineStartUs < s.timelineEndUs);
    const free = items.filter(f => !carried(f)).map(f => f.clip.id);
    let p = start;
    for (const s of moved.slice().sort((a, b) => (d > 0 ? b.timelineStartUs - a.timelineStartUs : a.timelineStartUs - b.timelineStartUs))) {
      p = v2.moveClip(p, { clipId: s.id, startUs: sceneOf(p, s.id).timelineStartUs + d }).project;
    }
    if (free.length) p = shiftItems(p, free, d);
    return { project: collapse(start, p), clipIds: input.clipIds.slice() };
  }

  /** 主でない段のクリップを d だけ動かす（声と字幕の組の相手も）。 @param {any} project @param {string[]} ids @param {number} d */
  function shiftItems(project, ids, d) {
    const { draft, seq, excess } = open(project);
    const all = [...new Set(ids.flatMap(id => { const g = groupOf(seq, id); return g ? [g.textClipId, g.audioClipId] : [id]; }))];
    const found = all.map(id => findAny(seq, id));
    for (const f of found) f.track.clips.splice(f.track.clips.indexOf(f.clip), 1);
    for (const f of found.sort((a, b) => a.clip.timelineStartUs - b.clip.timelineStartUs)) {
      if (f.track.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: f.track.id });
      f.clip.timelineStartUs += d;
      f.clip.timelineEndUs += d;
      requireInsideMain(seq, f.clip.timelineStartUs);
      placeClip(seq, f.clip, { kind: f.kind, followMode: f.track.followMode, below: f.kind !== 'audio' && f.track.zOrder < mainTrack(seq).zOrder, first: f.track });
    }
    rebuildLinkedAudio(seq, draft.assets);
    guardEffects(seq, excess);
    return finish(draft);
  }

  /** atUs に近い方の場面の境目（その場面の前に入れる、の ID。末尾なら undefined）。 @param {any[]} clips @param {number} atUs */
  function boundaryAt(clips, atUs) {
    const list = sortByStart(clips.slice());
    const i = list.findIndex(c => atUs < c.timelineEndUs);
    if (i < 0) return undefined;
    const c = list[i];
    return atUs - c.timelineStartUs < c.timelineEndUs - atUs ? c.id : list[i + 1] && list[i + 1].id;
  }

  /** 主の場面を、atUs に近い境目へ並べ直す（ID と中身はそのまま。選んだ順は今の並び）。 @param {any} project @param {string[]} ids @param {number} atUs */
  function relocate(project, ids, atUs) {
    const { draft, seq, main, excess } = open(project);
    let target = boundaryAt(main.clips.filter((/** @type {any} */ c) => !ids.includes(c.id)), atUs);
    const links = unfold(seq, main);
    const shadow = shadowOf(draft, seq, main);
    const all = sortByStart(copy(shadow.project.sequences[0].videoTracks[0].clips));
    const moving = all.filter((/** @type {any} */ c) => ids.includes(c.id)), rest = all.filter((/** @type {any} */ c) => !ids.includes(c.id));
    let removed = 0;
    for (const c of all) {
      if (ids.includes(c.id)) removed += lengthOf(c);
      else { c.timelineStartUs -= removed; c.timelineEndUs -= removed; }
    }
    let at = target === undefined ? rest.reduce((/** @type {number} */ m, /** @type {any} */ c) => Math.max(m, c.timelineEndUs), 0) : rest.find((/** @type {any} */ c) => c.id === target).timelineStartUs;
    const total = moving.reduce((/** @type {number} */ n, /** @type {any} */ c) => n + lengthOf(c), 0);
    for (const c of rest) if (c.timelineStartUs >= at) { c.timelineStartUs += total; c.timelineEndUs += total; }
    for (const c of moving) { const len = lengthOf(c); c.timelineStartUs = at; c.timelineEndUs = at + len; at += len; }
    return settle({ draft, seq, main, shadow, excess, links }, sortByStart(all)).project;
  }

  /**
   * ヘッドへ移動: 選んだもののうち、いちばん早い始まりを atUs にする。
   * 場面がほかの場面に重なるときは、atUs に近い場面の境目へ入れ直す（並べ替え）。
   * @param {any} project @param {{clipIds: string[], atUs: number, migration?: any}} input
   */
  function moveToHead(project, input) {
    requireKeys(input, ['clipIds', 'atUs', 'migration']);
    const at = requireInt(input.atUs, 'atUs');
    if (at < 0) throw fail('NEGATIVE_TIME', '位置が 0 未満');
    const start = begin(project, input.migration);
    const { seq } = open(start);
    const { scenes, items } = selection(seq, input.clipIds);
    const from = Math.min(...[...scenes, ...items].map(f => f.clip.timelineStartUs));
    if (at === from) throw fail('NO_CHANGE', 'もうその位置にある');
    try {
      return { project: moveSelection(start, { clipIds: input.clipIds, deltaUs: at - from }).project, clipIds: input.clipIds.slice() };
    } catch (e) {
      if (!scenes.length || /** @type {any} */ (e).code !== 'OVERLAP') throw e;
    }
    let p = relocate(start, scenes.map(f => f.clip.id), at);
    const now = open(p).seq;
    const free = items.filter(f => !(f.track.followMode === 'follow-main' && scenes.some(s => s.clip.timelineStartUs <= f.clip.timelineStartUs && f.clip.timelineStartUs < s.clip.timelineEndUs))).map(f => findAny(now, f.clip.id).clip);
    if (free.length) {
      const d = at - Math.min(...free.map(c => c.timelineStartUs));
      if (d !== 0) p = shiftItems(p, free.map(c => c.id), d);
    }
    return { project: collapse(start, p), clipIds: input.clipIds.slice() };
  }

  // ---------------------------------------------------------------- コピー・貼付け・複製

  /** 2 つ以上を写したまとまり（元の ID の一覧と、全体の見せ方）。 @param {any} seq @param {Set<string>} ids */
  function compoundCopy(seq, ids) {
    const list = compoundsOf(seq).map(g => ({ ...copy(g), clipIds: g.clipIds.filter(id => ids.has(id)) })).filter(g => g.clipIds.length > 1).map(({ id: _, ...g }) => g);
    return list.length ? { compounds: list } : {};
  }

  /**
   * コピー。編集データは変えない（命令ではないので、履歴には入れない）。返した値を pasteClips に渡す。
   * @param {any} project @param {{clipIds: string[], migration?: any}} input
   */
  function copyClips(project, input) {
    requireKeys(input, ['clipIds', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { scenes, items } = selection(seq, input.clipIds);
    const picked = [...items];
    // 声と字幕の組は、相手も一緒に写す
    for (const f of items) {
      const g = groupOf(seq, f.clip.id);
      if (g) for (const id of [g.textClipId, g.audioClipId]) if (!picked.some(x => x.clip.id === id)) picked.push(findAny(seq, id));
    }
    const origin = Math.min(...(scenes.length ? scenes : picked).map(f => f.clip.timelineStartUs));
    const soundOf = (/** @type {any} */ c) => c.linkedGroupId === undefined ? undefined : allClips(seq).find(a => a.kind === 'audio' && a.linkedGroupId === c.linkedGroupId);
    const entry = (/** @type {any} */ f) => {
      const sound = f.clip.kind === 'video' ? soundOf(f.clip) : undefined;
      return {
        kind: f.kind, offsetUs: f.clip.timelineStartUs - origin, clip: copy(f.clip),
        followMode: f.track.followMode, below: (f.kind === 'video' || f.kind === 'text') && f.track.zOrder < mainTrack(seq).zOrder,
        ...(sound ? { sound: Object.fromEntries(AUDIO_SETTINGS.filter(k => k in sound).map(k => [k, sound[k]])) } : {})
      };
    };
    const list = [...scenes.sort((a, b) => a.clip.timelineStartUs - b.clip.timelineStartUs), ...picked].map(entry);
    const assetIds = new Set(list.map(e => e.clip.assetId));
    const ids = new Set(list.map(e => e.clip.id));
    const fontIds = new Set(list.map(e => userFontOf(e.clip.style)));
    const fonts = (draft.fonts || []).filter((/** @type {any} */ f) => fontIds.has(f.sha256));
    return copy({
      format: CLIPBOARD_FORMAT, items: list, ...(fonts.length ? { fonts } : {}), // 貼るときに、使わなくなって消えた一覧を戻すため（VS-72）
      assets: draft.assets.filter((/** @type {any} */ a) => assetIds.has(a.id)),
      ...compoundCopy(seq, ids),
      voiceGroups: (seq.voiceGroups || []).filter((/** @type {any} */ g) => ids.has(g.textClipId) && ids.has(g.audioClipId))
    });
  }

  /**
   * 貼付け。場面は atUs に近い場面の境目へ差し込む（後ろは場面の長さだけ動く）。そのほかは、貼った場面（無ければ atUs）からの同じずれの位置の、空いている段へ。
   * newIds（元の ID → 新しい ID）を省くと、決まった作り方で作る。返す idMap は、元の ID → 新しい ID。
   * @param {any} project @param {{clipboard: any, atUs: number, newIds?: Record<string, string>, migration?: any}} input
   */
  function pasteClips(project, input) {
    requireKeys(input, ['clipboard', 'atUs', 'newIds', 'migration']);
    const board = input.clipboard;
    if (!isObj(board) || board.format !== CLIPBOARD_FORMAT || !Array.isArray(board.items) || !board.items.length) throw fail('INPUT_INVALID', 'clipboard（copyClips の戻り値）が要る');
    const at = requireInt(input.atUs, 'atUs');
    if (at < 0) throw fail('NEGATIVE_TIME', '位置が 0 未満');
    const { draft, seq, main, excess } = open(project, input.migration);
    for (const a of board.assets) {
      const known = draft.assets.find((/** @type {any} */ x) => x.id === a.id);
      if (!known) draft.assets.push(copy(a));
      else if (!sameValue(known.fingerprint, a.fingerprint) || known.kind !== a.kind) throw fail('ASSET_CONFLICT', '同じ assetId で、中身の違う素材がある');
    }
    for (const e of board.items) if (userFontOf(e.clip.style)) useFont(draft, e.clip.style.fontId, board.fonts || []);
    /** @type {Record<string, string>} */
    const idMap = {};
    const taken = new Set(allClips(seq).map((/** @type {any} */ c) => c.id));
    for (const e of board.items) {
      const given = input.newIds && input.newIds[e.clip.id];
      let id = given;
      if (given === undefined) { id = e.clip.id; for (let n = 2; taken.has(id); n++) id = [...e.clip.id].slice(0, 240).join('') + '~' + n; }
      requireId(id, '新しいクリップ ID');
      if (taken.has(id)) throw fail('DUPLICATE_ID', 'クリップ ID ' + id + ' は使われている');
      taken.add(id);
      idMap[e.clip.id] = /** @type {string} */ (id);
    }
    for (const g of Array.isArray(board.compounds) ? board.compounds : []) {
      // 前に保存したクリップは、ID の一覧だけを持つ
      const old = Array.isArray(g), next = (old ? g : g.clipIds).map((/** @type {string} */ id) => idMap[id]).filter(Boolean);
      if (next.length < 2) continue;
      const id = addCompound(seq, next);
      if (!old) Object.assign(seq.compounds.find((/** @type {any} */ x) => x.id === id), copy({ ...(g.transform ? { transform: g.transform } : {}), ...(g.look ? { look: g.look } : {}) }));
    }
    const scenes = board.items.filter((/** @type {any} */ e) => e.kind === 'main'), items = board.items.filter((/** @type {any} */ e) => e.kind !== 'main');
    const images = items.filter((/** @type {any} */ e) => e.clip.kind === 'image').length;
    if (images && overlayClips(seq).length + images > limits.overlay) throw fail('OVERLAY_TOO_MANY', '重ねた写真は ' + limits.overlay + ' 枚まで');
    const itemOrigin = scenes.length ? 0 : Math.min(...items.map((/** @type {any} */ e) => e.offsetUs));

    /** 場面以外を置く（base = ずれ 0 の位置）。 @param {number} base */
    const placeItems = base => {
      for (const e of items) {
        const clip = copy(e.clip);
        const len = lengthOf(clip);
        clip.id = idMap[e.clip.id];
        clip.timelineStartUs = Math.max(0, base + e.offsetUs - itemOrigin);
        clip.timelineEndUs = clip.timelineStartUs + len;
        requireInsideMain(seq, clip.timelineStartUs);
        if (clip.linkedGroupId !== undefined) clip.linkedGroupId = newGroupId(seq, 'g-' + clip.id);
        placeClip(seq, clip, { kind: e.kind, followMode: e.followMode, below: e.below });
      }
      rebuildLinkedAudio(seq, draft.assets);
      applySounds(items);
      for (const g of board.voiceGroups) {
        let id = g.id;
        for (let n = 2; (seq.voiceGroups || []).some((/** @type {any} */ x) => x.id === id); n++) id = g.id + '~' + n;
        const group = { ...copy(g), id, textClipId: idMap[g.textClipId], audioClipId: idMap[g.audioClipId] };
        if (group.characterId !== undefined && !(draft.characters || []).some((/** @type {any} */ c) => c.id === group.characterId)) delete group.characterId;
        seq.voiceGroups = [...(seq.voiceGroups || []), group];
      }
    };
    /** 作り直した組の音に、写した設定を付ける。 @param {any[]} entries */
    function applySounds(entries) {
      for (const e of entries) {
        if (!e.sound) continue;
        const video = allClips(seq).find((/** @type {any} */ c) => c.id === idMap[e.clip.id]);
        const audio = allClips(seq).find((/** @type {any} */ c) => c.kind === 'audio' && video.linkedGroupId !== undefined && c.linkedGroupId === video.linkedGroupId);
        if (audio) Object.assign(audio, copy(e.sound), fitFades(e.sound.fadeInUs, e.sound.fadeOutUs, lengthOf(audio)));
      }
    }

    if (!scenes.length) {
      placeItems(at);
      guardEffects(seq, excess);
      return { project: finish(draft), idMap };
    }
    const target = boundaryAt(main.clips, at);
    const links = unfold(seq, main);
    let pos = target === undefined ? mainDurationUs(seq) : main.clips.find((/** @type {any} */ c) => c.id === target).timelineStartUs;
    const insertAt = pos, total = scenes.reduce((/** @type {number} */ n, /** @type {any} */ e) => n + lengthOf(e.clip), 0);
    const shadow = shadowOf(draft, seq, main);
    const after = copy(shadow.project.sequences[0].videoTracks[0].clips);
    for (const c of after) if (c.timelineStartUs >= insertAt) { c.timelineStartUs += total; c.timelineEndUs += total; }
    for (const e of scenes) {
      const len = lengthOf(e.clip), image = e.clip.kind === 'image';
      after.push({
        kind: 'video', id: idMap[e.clip.id], assetId: e.clip.assetId, streamId: image ? 'image' : e.clip.streamId,
        timelineStartUs: pos, timelineEndUs: pos + len,
        sourceInUs: image ? limits.imageBase : e.clip.sourceInUs, sourceOutUs: image ? limits.imageBase + len : e.clip.sourceOutUs,
        transform: copy(e.clip.transform)
      });
      pos += len;
    }
    /** 差し込んだ場面に、写した暗さ・番号 5 の項目・組の印を付ける。 @param {any[]} clips */
    const newVideo = clips => {
      for (const e of scenes) {
        const c = clips.find(x => x.id === idMap[e.clip.id]);
        Object.assign(c, fitSceneFades(e.clip.fadeInUs || 0, e.clip.fadeOutUs || 0, lengthOf(c)));
        for (const k of PICTURE_EXTRA_KEYS) if (k !== 'transitionType' && k in e.clip) c[k] = copy(e.clip[k]);
        if (e.clip.linkedGroupId !== undefined) c.linkedGroupId = newGroupId(seq, 'g-' + c.id);
      }
    };
    const finishItems = () => {
      applySounds(scenes);
      placeItems(seq.videoTracks.flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === idMap[scenes[0].clip.id]).timelineStartUs);
    };
    const settled = settle({ draft, seq, main, shadow, excess, links, newVideo, after: finishItems }, sortByStart(after), (/** @type {number} */ s) => (s >= insertAt ? total : 0));
    return { project: settled.project, idMap };
  }

  /** 複製: 選んだものの直後に貼る（場面の後ろ。足したものだけなら、その終わりの位置。動画の終わりより後ろになるなら、同じ位置の別の段）。 @param {any} project @param {{clipIds: string[], newIds?: Record<string, string>, migration?: any}} input */
  function duplicateClips(project, input) {
    requireKeys(input, ['clipIds', 'newIds', 'migration']);
    const clipboard = copyClips(project, { clipIds: input.clipIds, ...(input.migration === undefined ? {} : { migration: input.migration }) });
    const { seq } = open(project, input.migration);
    const scenes = clipboard.items.filter((/** @type {any} */ e) => e.kind === 'main');
    const list = scenes.length ? scenes : clipboard.items;
    let at = Math.max(...list.map((/** @type {any} */ e) => e.clip.timelineEndUs));
    if (!scenes.length && at >= mainDurationUs(seq)) at = Math.min(...list.map((/** @type {any} */ e) => e.clip.timelineStartUs));
    return pasteClips(project, { clipboard, atUs: at, ...(input.newIds === undefined ? {} : { newIds: input.newIds }), ...(input.migration === undefined ? {} : { migration: input.migration }) });
  }

  // ---------------------------------------------------------------- フリーズ・無音の削除

  /**
   * フリーズ: 場面の atUs の位置に、静止画の場面を差し込む（端なら、場面の前か後ろ）。
   * asset は、呼び出し側がその瞬間の絵を画像にして保存庫に入れたもの（この部品は絵を作らない。大きさ・向きは元の動画の見た目と同じにする）。
   * 見せ方・見た目は写す。キーフレームがあれば、その瞬間の値で止める。
   * @param {any} project @param {{clipId: string, atUs: number, durationUs: number, asset: any, freezeClipId: string, rightClipId?: string, migration?: any}} input
   */
  function freezeFrame(project, input) {
    requireKeys(input, ['clipId', 'atUs', 'durationUs', 'asset', 'freezeClipId', 'rightClipId', 'migration']);
    const at = requireInt(input.atUs, 'atUs');
    const start = begin(project, input.migration);
    const { main } = open(start);
    const clips = sortByStart(main.clips.slice());
    const i = clips.findIndex((/** @type {any} */ c) => c.id === input.clipId);
    if (i < 0) throw fail('CLIP_NOT_FOUND', '場面が無い');
    const clip = clips[i];
    if (clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', 'フリーズできるのは、動画の場面だけ');
    if (at < clip.timelineStartUs || at > clip.timelineEndUs) throw fail('SPLIT_OUT_OF_RANGE', '位置が場面の外');
    let p = start, beforeClipId = at === clip.timelineStartUs ? clip.id : clips[i + 1] && clips[i + 1].id;
    if (at > clip.timelineStartUs && at < clip.timelineEndUs) {
      beforeClipId = requireId(input.rightClipId, 'rightClipId');
      p = v2.splitClip(p, { clipId: clip.id, atUs: at, newClipId: beforeClipId }).project;
    }
    p = v2.addImageClip(p, { asset: input.asset, clipId: input.freezeClipId, durationUs: input.durationUs, ...(beforeClipId === undefined ? {} : { beforeClipId }) }).project;
    const { draft, seq } = open(p);
    const still = findAny(seq, input.freezeClipId).clip;
    joinCompound(seq, clip.id, still.id);
    const local = Math.min(at - clip.timelineStartUs, lengthOf(clip));
    const transform = { ...clip.transform };
    /** @type {Record<string, any[]>} */
    const frozen = {};
    for (const [property, points] of Object.entries(clip.keyframes || {})) {
      const v = sampleKeyframes(/** @type {any[]} */ (points), local, MASK_KEYFRAME_PROPERTIES.includes(property) ? undefined : clip.keyframeLoop);
      if (MASK_KEYFRAME_PROPERTIES.includes(property)) { frozen[property] = [{ timeUs: 0, ...v }]; continue; }
      if (property === 'position') Object.assign(transform, { positionX: v.x, positionY: v.y });
      else if (property === 'scale') Object.assign(transform, { scaleX: v.x, scaleY: v.y });
      else transform[property === 'rotation' ? 'rotationDeg' : 'opacity'] = v.value;
    }
    still.transform = transform;
    if (clip.look) still.look = copy(clip.look);
    if (clip.cover) {
      still.cover = copy(clip.cover);
      const inCover = clip.speedCurve ? contentUsAt(clip, clip.timelineStartUs + local) : local;
      if (clip.cover.keyframes) still.cover.keyframes = Object.fromEntries(Object.entries(clip.cover.keyframes).map(([k, points]) => [k, [{ timeUs: 0, ...sampleKeyframes(/** @type {any[]} */ (points), inCover) }]]));
    }
    if (Object.keys(frozen).length) still.keyframes = frozen;
    return { project: collapse(start, finishInput(draft)), freezeClipId: still.id };
  }

  /**
   * 無音の区間をまとめて削除して詰める。区間（編集の時刻）は呼び出し側が渡す（この部品は音を調べない）。
   * 区間はコマの内側に寄せる（頼まれたより多くは切らない）。前後が混ざっている時間は切らない。切れた部分の上にあった文字・効果音は、場面の削除と同じく一緒に消える。
   * @param {any} project @param {{ranges: {startUs: number, endUs: number}[], migration?: any}} input
   */
  function removeSilence(project, input) {
    requireKeys(input, ['ranges', 'migration']);
    if (!Array.isArray(input.ranges) || input.ranges.length < 1 || input.ranges.length > SILENCE_RANGE_LIMIT) throw fail('INPUT_INVALID', 'ranges は 1〜' + SILENCE_RANGE_LIMIT + ' 個');
    const sorted = input.ranges.map(r => {
      requireKeys(r, ['startUs', 'endUs']);
      const s = requireInt(r.startUs, 'startUs'), e = requireInt(r.endUs, 'endUs');
      if (s < 0 || e <= s) throw fail('INPUT_INVALID', '区間は 0 ≤ startUs < endUs');
      return { s, e };
    }).sort((a, b) => a.s - b.s);
    /** @type {{s: number, e: number}[]} */
    const ranges = [];
    for (const r of sorted) {
      const last = ranges[ranges.length - 1];
      if (last && r.s <= last.e) last.e = Math.max(last.e, r.e); else ranges.push({ ...r });
    }
    const start = begin(project, input.migration);
    const first = open(start);
    const rate = first.seq.frameRate;
    const up = (/** @type {number} */ t) => { const k = grid.usToFrame(t, rate); return grid.frameToUs(k, rate) === t ? t : grid.frameToUs(k + 1, rate); };
    const down = (/** @type {number} */ t) => grid.frameToUs(grid.usToFrame(t, rate), rate);
    let p = start;
    const removed = { text: /** @type {string[]} */ ([]), audio: /** @type {string[]} */ ([]), video: /** @type {string[]} */ ([]) };
    // 後ろの区間から切る（前の区間の時刻が変わらない）
    for (const range of ranges.reverse()) {
      const clips = sortByStart(open(p).main.clips.slice());
      for (let i = clips.length - 1; i >= 0; i--) {
        const c = clips[i], next = clips[i + 1];
        // 混ざっている時間は、境目ちょうどでも分けられないので、1 マイクロ秒内側にする
        const head = c.crossfadeInUs || 0, tail = (next && next.crossfadeInUs) || 0;
        const lo = c.timelineStartUs + (head ? head + 1 : 0), hi = c.timelineEndUs - (tail ? tail + 1 : 0);
        if (Math.max(range.s, lo) >= Math.min(range.e, hi)) continue;
        const from = range.s <= c.timelineStartUs && !head ? c.timelineStartUs : up(Math.max(range.s, lo));
        const to = range.e >= c.timelineEndUs && !tail ? c.timelineEndUs : down(Math.min(range.e, hi));
        if (to - from < Math.floor(1e6 * rate.den / rate.num)) continue;
        const now = open(p).seq;
        let id = c.id, q = p;
        try {
          if (to < c.timelineEndUs) q = v2.splitClip(q, { clipId: id, atUs: to, newClipId: newClipIdFor(now, c.id) }).project;
          if (from > c.timelineStartUs) {
            const middle = newClipIdFor(open(q).seq, c.id);
            q = v2.splitClip(q, { clipId: id, atUs: from, newClipId: middle }).project;
            id = middle;
          }
        } catch (e) {
          // 元の範囲の丸めで長さが 0 になる、ごく短い端は、切らずに残す
          if (/** @type {any} */ (e).code === 'ZERO_LENGTH') continue;
          throw e;
        }
        const r = v2.deleteClips(q, { clipIds: [id] });
        removed.text.push(...r.removedTextClipIds);
        removed.audio.push(...r.removedAudioClipIds);
        removed.video.push(...r.removedVideoClipIds);
        p = r.project;
      }
    }
    return { project: collapse(start, p), removedTextClipIds: removed.text, removedAudioClipIds: removed.audio, removedVideoClipIds: removed.video, removedUs: mainDurationUs(first.seq) - mainDurationUs(open(p).seq) };
  }

  // ---------------------------------------------------------------- 取り込んだフォントと、自分の設定（VS-72）

  const STYLE_PATCH = ['fontId', 'fontSizePx', 'color', 'strokeColor', 'strokeWidthPx', 'align', 'lineHeight', 'vertical', ...TEXT_DECOR_KEYS, ...TEXT_DETAIL_KEYS];
  /** 取り込んだフォントを fonts[] に足す（もうあれば、そのまま）。 @param {any} draft @param {unknown} fontId @param {readonly any[]} fonts 表示名の一覧 */
  function useFont(draft, fontId, fonts) {
    if (fontId === TEXT_FONT_ID) return;
    const sha = userFontOf({ fontId });
    if (!sha || !/^[0-9a-f]{64}$/.test(sha) || fontId !== USER_FONT_PREFIX + sha) throw fail('INPUT_INVALID', '知らない fontId');
    if ((draft.fonts || []).some((/** @type {any} */ f) => f.sha256 === sha)) return;
    const known = fonts.find(f => f && f.sha256 === sha);
    if (!known || typeof known.displayName !== 'string') throw fail('INPUT_INVALID', 'フォントの表示名が要る');
    draft.fonts = [...(draft.fonts || []), { sha256: sha, displayName: known.displayName }];
  }
  /**
   * 文字のフォントを変え、取り込んだフォントは fonts[] に足す（使わなくなったものは、始末が消す）。1 回で戻る。
   * @param {any} project @param {{clipId: string, fontId: string, displayName?: string, migration?: any}} input
   */
  function setTextFont(project, input) {
    requireKeys(input, ['clipId', 'fontId', 'displayName', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findAny(seq, input.clipId);
    if (clip.kind !== 'text') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + clip.id + ' は文字でない');
    const before = JSON.stringify(clip);
    useFont(draft, input.fontId, [{ sha256: userFontOf({ fontId: input.fontId }), displayName: input.displayName }]);
    clip.style = { ...clip.style, fontId: input.fontId };
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }
  /**
   * 自分の設定を当てる（app/presets の presetValuesFor が返す patch）。style・transform は、書いてある項目だけ上書き。look.color と、keyframes の各配列は、丸ごと置き換え。1 回で戻る。
   * @param {any} project @param {{clipId: string, patch: {style?: any, transform?: any, look?: {color: any}, keyframes?: any}, fonts?: {sha256: string, displayName: string}[], migration?: any}} input
   */
  function applyClipPreset(project, input) {
    requireKeys(input, ['clipId', 'patch', 'fonts', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const { clip } = findVisual(seq, input.clipId);
    const patch = input.patch;
    requireKeys(patch, ['style', 'transform', 'look', 'keyframes']);
    const before = JSON.stringify(clip);
    if (patch.style !== undefined) {
      if (clip.kind !== 'text') throw fail('UNSUPPORTED_CLIP_KIND', '文字の見た目は、文字だけ');
      requireKeys(patch.style, STYLE_PATCH);
      if (patch.style.fontId !== undefined) useFont(draft, patch.style.fontId, input.fonts || []);
      clip.style = { ...clip.style, ...copy(patch.style) };
      cleanTextDetails(clip.style);
    }
    if (patch.transform !== undefined) {
      requireKeys(patch.transform, ['positionX', 'positionY', 'scaleX', 'scaleY']);
      clip.transform = { ...clip.transform, ...copy(patch.transform) };
    }
    if (patch.look !== undefined) {
      if (clip.kind !== 'video' && clip.kind !== 'image') throw fail('UNSUPPORTED_CLIP_KIND', '色の調整は、映像・写真だけ');
      requireKeys(patch.look, ['color']);
      const color = Object.fromEntries(Object.entries(patch.look.color || {}).filter(([, v]) => v !== 0));
      const look = { ...clip.look };
      if (Object.keys(color).length) look.color = color; else delete look.color;
      if (Object.keys(look).length) clip.look = look; else delete clip.look;
    }
    if (patch.keyframes !== undefined) {
      requireKeys(patch.keyframes, KEYFRAME_PROPERTIES);
      clip.keyframes = { ...clip.keyframes, ...copy(patch.keyframes) };
    }
    requireChange(clip, before);
    return { project: finishInput(draft), clipId: clip.id };
  }

  // ---------------------------------------------------------------- 隣の段へ（VS-75 の「上へ」「下へ」）

  /**
   * クリップを段 lane に置く（元のトラックからは外してあること）。同じ種類・同じ動き方のトラックが無ければ足し、音の設定は元のトラックから引き継ぐ。
   * @param {any} seq @param {string} kind @param {any} track 元のトラック @param {any} clip @param {number} lane
   */
  function putInLane(seq, kind, track, clip, lane) {
    const mates = laneTracks(seq).map(x => x.track).filter((/** @type {any} */ t) => t.lane === lane);
    const list = kind === 'audio' ? seq.audioTracks : kind === 'text' ? seq.textTracks : overlayTracks(seq);
    let to = mates.find((/** @type {any} */ t) => list.includes(t) && t.followMode === track.followMode && (kind !== 'audio' || (t.gain === track.gain && t.muted === track.muted && t.enabled === track.enabled)));
    if (!to) {
      if (kind === 'audio') {
        to = addAudioTrack(seq, newTrackId(seq, track.followMode === 'fixed' ? 'track-bgm' : 'track-effect'), track.name, track.followMode);
        Object.assign(to, { gain: track.gain, muted: track.muted, enabled: track.enabled });
      } else {
        to = kind === 'text' ? addTextTrack(seq, track.followMode) : addOverlayTrack(seq, track.followMode);
        if (kind === 'video' && clip.kind === 'video') to.name = '重ねた動画';
        // 仮の番号。あとで writeLanes が段の順にそろえる
        if (lane < 0) to.zOrder = bottomZ(seq) - 1;
        // 段の表示の切り替えを引き継ぐ
        if (mates.some((/** @type {any} */ t) => t.enabled === false)) to.enabled = false;
      }
      to.lane = lane;
    }
    to.clips.push(clip);
    sortByStart(to.clips);
    return to;
  }

  /**
   * クリップを、選んだ段へ移す。startUs を渡すと、時刻も一緒に変える（指で上下左右に引っぱる操作。元に戻す 1 回）。
   * 声と字幕の組は、2 つとも同じ数だけ段をずらす。相手の行き先が無い・メイン・ロックなら INPUT_INVALID。
   * 行き先の同じ時間に別の物があれば OVERLAP（何も動かない）。
   * @param {any} project @param {{clipId: string, lane: number, startUs?: number, migration?: any}} input
   */
  function moveToLane(project, input) {
    requireKeys(input, ['clipId', 'lane', 'startUs', 'migration']);
    const { draft, seq, excess } = open(project, input.migration);
    const own = findAny(seq, input.clipId);
    if (own.kind === 'main') throw fail('UNSUPPORTED_CLIP_KIND', '主の段の場面は、段を移せない');
    if (own.kind === 'audio' && own.clip.linkedGroupId !== undefined) throw fail('LINKED_AUDIO', '動画の音は、映像と別に動かせない');
    writeLanes(seq);
    const lanes = laneTracks(seq).map(x => x.track), step = input.lane - own.track.lane;
    const d = (input.startUs === undefined ? own.clip.timelineStartUs : requireInt(input.startUs, 'startUs')) - own.clip.timelineStartUs;
    if (step === 0 && d === 0) throw fail('NO_CHANGE', '段も時刻も今と同じ');
    const pair = groupOf(seq, own.clip.id);
    const found = (pair ? [pair.textClipId, pair.audioClipId] : [own.clip.id]).map(id => findAny(seq, id)).map(f => ({ ...f, lane: f.track.lane + step }));
    for (const f of found) {
      const there = lanes.filter((/** @type {any} */ t) => t.lane === f.lane);
      if (!there.length) throw fail('INPUT_INVALID', '移す先の段が無い');
      if (f.track.locked || there.some((/** @type {any} */ t) => t.locked)) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: f.track.id });
      f.track.clips.splice(f.track.clips.indexOf(f.clip), 1);
      f.clip.timelineStartUs += d;
      f.clip.timelineEndUs += d;
    }
    if (d !== 0) requireInsideMain(seq, own.clip.timelineStartUs);
    for (const f of found) {
      if (lanes.some((/** @type {any} */ t) => t.lane === f.lane && !fits(t.clips, f.clip))) throw fail('OVERLAP', '移す先の同じ時間に、別の物がある');
    }
    for (const f of found) putInLane(seq, f.kind, f.track, f.clip, f.lane);
    if (own.clip.kind === 'video') rebuildLinkedAudio(seq, draft.assets);
    guardEffects(seq, excess);
    return { project: finishInput(draft), clipId: own.clip.id, trackId: findAny(seq, own.clip.id).track.id };
  }

  /**
   * クリップを、すぐ上（手前）か下の段へ移す（時刻は変えない）。段は、文字・声・BGM・重ねる物の区別がない。
   * 同じ時間に別の物がある段と、ロックした段は飛ばす。先に段が無ければ足す（その段にこの物しか無いときは NO_CHANGE）。
   * 主の場面と動画の音は移せない。
   * @param {any} project @param {{clipId: string, direction: 'up'|'down', migration?: any}} input
   */
  function moveToAdjacentTrack(project, input) {
    requireKeys(input, ['clipId', 'direction', 'migration']);
    const { draft, seq, excess } = open(project, input.migration);
    const { kind, track, clip } = findAny(seq, input.clipId);
    const up = input.direction === 'up';
    if (!up && input.direction !== 'down') throw fail('INPUT_INVALID', "direction は 'up' か 'down'");
    if (kind === 'main') throw fail('UNSUPPORTED_CLIP_KIND', '主の段の場面は、段を移せない');
    if (kind === 'audio' && clip.linkedGroupId !== undefined) throw fail('LINKED_AUDIO', '動画の音は、映像と別に動かせない');
    if (track.locked) throw fail('TRACK_LOCKED', 'ロックした段は変えられない', { trackId: track.id });
    writeLanes(seq);
    const from = track.lane, all = laneTracks(seq).map(x => x.track);
    const inLane = (/** @type {number} */ n) => all.filter((/** @type {any} */ t) => t.lane === n);
    const lanes = [...new Set(all.map((/** @type {any} */ t) => t.lane))].filter(n => (up ? n > from : n < from)).sort((a, b) => (up ? a - b : b - a));
    const free = (/** @type {number} */ n) => inLane(n).every((/** @type {any} */ t) => !t.locked && fits(t.clips, clip));
    let lane = lanes.find(free);
    if (lane === undefined) {
      // この段に、この物しか無ければ、もう 1 段足しても同じ見え方になるので移さない
      if (!lanes.length && inLane(from).every((/** @type {any} */ t) => t.clips.every((/** @type {any} */ c) => c === clip))) throw fail('NO_CHANGE', '先に段が無い');
      const ends = all.map((/** @type {any} */ t) => t.lane);
      lane = up ? Math.max(0, ...ends) + 1 : Math.min(0, ...ends) - 1;
      if (Math.abs(lane) > LANE_LIMIT) throw fail('NO_CHANGE', '段はこれ以上増やせない');
    }
    track.clips.splice(track.clips.indexOf(clip), 1);
    const to = putInLane(seq, kind, track, clip, lane);
    if (clip.kind === 'video') rebuildLinkedAudio(seq, draft.assets);
    guardEffects(seq, excess);
    return { project: finishInput(draft), clipId: clip.id, trackId: to.id };
  }

  // ---------------------------------------------------------------- 段（番号 7）

  /** 空の段を、いちばん上か下に足す。空の重ねの段を 1 本置いて覚える。 @param {any} project @param {{side: 'above'|'below', migration?: any}} input */
  function addLane(project, input) {
    requireKeys(input, ['side', 'migration']);
    if (input.side !== 'above' && input.side !== 'below') throw fail('INPUT_INVALID', "side は 'above' か 'below'");
    const { draft, seq } = open(project, input.migration);
    writeLanes(seq);
    const ends = laneTracks(seq).map(x => x.track.lane);
    const lane = input.side === 'above' ? Math.max(0, ...ends) + 1 : Math.min(0, ...ends) - 1;
    if (Math.abs(lane) > LANE_LIMIT) throw fail('INPUT_INVALID', '段はこれ以上増やせない');
    const track = addOverlayTrack(seq, 'follow-main');
    track.name = '段';
    if (lane < 0) track.zOrder = bottomZ(seq) - 1;
    track.lane = lane;
    return { project: finishInput(draft), trackId: track.id, lane };
  }

  /** 何も無い段を消して、番号を詰める。 @param {any} project @param {{lane: number, migration?: any}} input */
  function removeLane(project, input) {
    requireKeys(input, ['lane', 'migration']);
    const { draft, seq } = open(project, input.migration);
    writeLanes(seq);
    const all = laneTracks(seq).map(x => x.track), own = all.filter((/** @type {any} */ t) => t.lane === input.lane);
    if (!own.length) throw fail('TRACK_NOT_FOUND', '段が無い');
    if (own.some((/** @type {any} */ t) => t.clips.length)) throw fail('INPUT_INVALID', '物がある段は消せない');
    if (own.some((/** @type {any} */ t) => t.locked)) throw fail('TRACK_LOCKED', 'ロックした段は変えられない');
    for (const key of ['videoTracks', 'audioTracks', 'textTracks']) seq[key] = seq[key].filter((/** @type {any} */ t) => !own.includes(t));
    for (const t of all) if (!own.includes(t) && Math.sign(t.lane) === Math.sign(input.lane) && Math.abs(t.lane) > Math.abs(input.lane)) t.lane -= Math.sign(t.lane);
    return { project: finishInput(draft) };
  }

  /** 段にある全部のトラックの、消音・表示・ロックをまとめて変える（元に戻す 1 回）。文字のトラックの消音は、とばす。 @param {any} project @param {{lane: number, muted?: boolean, visible?: boolean, locked?: boolean, migration?: any}} input */
  function setLane(project, input) {
    requireKeys(input, ['lane', 'muted', 'visible', 'locked', 'migration']);
    const { draft, seq } = open(project, input.migration);
    for (const k of /** @type {const} */ (['muted', 'visible', 'locked'])) if (input[k] !== undefined && typeof input[k] !== 'boolean') throw fail('INPUT_INVALID', k + ' は true か false');
    const before = JSON.stringify(seq);
    const map = laneMap(seq), own = [...map].filter(([, lane]) => lane === input.lane).map(([t]) => t);
    if (!own.length) throw fail('TRACK_NOT_FOUND', '段が無い');
    for (const t of own) {
      if (input.muted !== undefined && seq.audioTracks.includes(t)) t.muted = input.muted;
      else if (input.muted !== undefined && seq.videoTracks.includes(t)) { if (input.muted) t.muted = true; else delete t.muted; }
      if (input.visible !== undefined) t.enabled = input.visible;
      if (input.locked !== undefined) { if (input.locked) t.locked = true; else delete t.locked; }
    }
    requireChange(seq, before);
    return { project: finishInput(draft) };
  }

  return {
    commands: {
      moveToAdjacentTrack, moveToLane, addLane, removeLane, setLane,
      setLook, setAnchor, addKeyframe, moveKeyframe, deleteKeyframe, setKeyframeCurve, setAnimation, setTransition, setClipAudio,
      addTrack, setTrack, addOverlayVideo, splitItem, setItemSpeed, unlinkClips, linkClips,
      createVoiceGroup, setVoiceGroup, addCharacter, setCharacter, deleteCharacter,
      setFormat, addMarker, setMarker, deleteMarker,
      setTextFont, applyClipPreset,
      deleteSelection, moveSelection, moveToHead, pasteClips, duplicateClips, freezeFrame, removeSilence,
      setKeyframes, setKeyframeLoop, setReverse, addRegionCover, removeRegionCover,
      ...createCurveCommands({ fail, open, requireKeys, findAny, resizeScene, resizeItem, v2, setItemSpeed }),
      ...createCompoundCommands({ fail, open, finishInput, requireKeys, requireChange, findAny, applyLook, v2, setItemSpeed, speedInput, begin, collapse, grid, placeClip, mainTrack }),
      ...createNoiseCommands({ fail, open, finishInput, requireKeys, requireChange, findAny }),
      ...createReplaceCommands({ fail, open, finishInput, requireKeys, findPicture, mainTrack, useAsset, commands, unfold, shadowOf, overlayClips, limits })
    },
    copyClips
  };
}
