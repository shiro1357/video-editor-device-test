// 編集データ v1.1（番号 2）・v1.2（番号 3）の編集の命令。画面なしの純粋な関数。仕様: docs/design/project-model-v1.1.md §7、project-model-v1.2.md
// 暗くなる切り替え（場面の fadeInUs・fadeOutUs）が 1 つでもあれば番号 3、1 つも無ければ番号 2 で返す（finish）。番号 5 の項目があれば番号 5（docs/design/project-model-v1.4.md）。
// どの命令も、渡された編集データを書き換えず、検査（validateProjectV2）に通った新しい編集データ（freeze 済み・revision は 1 つ先）を返す。できないときは EditError。
// 場面（主の映像トラック）の命令は、今の命令（edit-core の commands.js）を、主のトラックだけの写しでそのまま動かし、そのあとで音の組と「ついて動く」ものを直す。
//
// 【置き場所】app/project/ の部品は edit-core を import しない決まりなので、EditError と今の命令は createEditV2 の引数で受け取る。
//   呼ぶ側は app/edit-core/index.js から使う（ここを直接使わない）。

import { mediaExcess, REVERSE_MAX_US } from './media-limits.js';
import { SCENE_FADE_KEYS, textProblem } from './validate-project-v2.js';
import { usesLanes, writeLanes } from './lanes.js';
import { validateAnyProject } from './validate-project-v16.js';
import { joinCompound, pruneCompounds, usesCompounds } from './compound.js';
import { pruneKeyframeLoop, usesV11 } from './keyframe-loop.js';
import { pruneVerticalText, usesVerticalText } from './vertical-text.js';
import { usesBackgroundColor } from './background.js';
import { usesSkin } from './skin.js';
import { cleanTextDetails, pruneTextDetails, usesTextDetails } from './text-details.js';
import { PICTURE_EXTRA_KEYS, PROJECT_EXTRA_KEYS, SEQUENCE_EXTRA_KEYS, SPEED_LIMITS, fitAnimation, pruneV5, retimeClip, shiftClipTimes, usesV5 } from './v5.js';
import { usesV6 } from './v6.js';
import { migrateProjectToV2 } from './migrate-to-v2.js';
import { deepFreeze } from './deep-freeze.js';
import { ProjectError } from './errors.js';
import { ORIGINAL_AUDIO_TRACK_ID, addAudioTrack, allClips, fitFades, fitSceneFades, newGroupId, rebuildLinkedAudio, sameValue, sortByStart, splitLinkedAudio } from './linked-audio.js';
import { DEFAULT_TEXT_STYLE, TEXT_DECOR_KEYS } from './text-rules.js';
import { addOverlayTrack, addTextTrack, fits, followMain, followTracks, mainDurationUs, overlayTracks, separateOverlaps } from './follow-main.js';
import { CROSSFADE_US, closeClips, openClips } from './crossfade.js';
import { SPEEDS, speedOf, timelineLengthFor, trimRanges } from './speed.js';
import { usesEffects } from './effects-v9.js';
import { pruneNoiseReduction, usesNoiseReduction } from './noise-reduction.js';
import { contentShift, curveClips, splitWithCurve, trimWithCurve, usesSpeedCurve } from './edit-curve.js';
import { createEditV5 } from './edit-v5.js';
import { guardLocks } from './lock-guard.js';

/** v2 の命令で増えた「できない理由」（EditError の code）。 */
export const EDIT_ERROR_CODES_V2 = Object.freeze([
  'SCHEMA_VERSION_UNSUPPORTED', // 番号 2 でない（追加の命令は migration を渡せば番号 1 から移せる）
  'MIGRATION_FAILED',           // 番号 1 → 2 に移せない（details.migrationErrorCode）
  'OUTSIDE_MAIN',               // 始まりが動画の終わりより後ろ（見えない・聞こえない）
  'LINKED_AUDIO',               // 動画の音は、映像と別に動かせない・消せない（消音はできる）
  'FADE_TOO_LONG',              // フェードの合計がクリップの長さを超える
  'EFFECT_TOO_MANY',            // 効果音（場面と一緒に動く音）が、上限の数を超える（D-086）
  'EFFECT_OVERLAP',             // 効果音が、上限の列の数より多く同時に重なる（D-086）
  'REVERSE_TOO_LONG',           // 逆再生にできる長さを超える（VS-84）
  'AUDIO_EFFECTS_HEAVY',        // 音の加工が重すぎる（VS-84）
  'SPEED_TOO_SHORT',            // その速さにすると、場面が 1 コマより短くなる（D-089）
  'OVERLAY_TOO_MANY',           // 重ねた写真が、上限の数を超える（D-091）
  'SPLIT_IN_CROSSFADE',         // 前後の場面が混ざっている時間の中では分割できない
  'CROSSFADE_NO_PREVIOUS',      // 先頭の場面・前に隙間がある場面は、前と混ぜられない
  'CROSSFADE_TOO_SHORT'         // 混ぜる時間が 1 コマも取れない
]);

/** 暗くなる切り替えの長さ（0.5 秒。実験的な初期値）。場面が短ければ短くする。 */
export const SCENE_FADE_US = 500000;

/**
 * 番号 6 の項目があれば番号 6、番号 5 の項目があれば番号 5、無くて主の映像トラックの場面に混ぜ合わせがあれば番号 4、暗さがあれば番号 3、どれも無ければ番号 2 の形にそろえる（draft を書き換える）。
 * 番号 5 の場面は、番号 4 と同じく、暗さと混ぜ合わせの項目を全部持つ。
 * @param {any} draft
 */
function normalizeFades(draft) {
  const mains = draft.sequences.flatMap((/** @type {any} */ s) => s.videoTracks.filter((/** @type {any} */ t) => t.id === s.primaryVideoTrackId).flatMap((/** @type {any} */ t) => t.clips));
  pruneV5(draft);
  pruneTextDetails(draft);
  pruneKeyframeLoop(draft);
  pruneNoiseReduction(draft);
  pruneVerticalText(draft);
  pruneCompounds(draft);
  const v6 = usesV6(draft);
  // 段の番号を使う編集は、足したトラックにも番号を書いて、前後の順を段にそろえる
  const v7 = usesLanes(draft);
  if (v7) for (const s of draft.sequences) writeLanes(s);
  const v8 = usesSpeedCurve(draft); // 速度カーブ（番号 8）
  const v9 = usesEffects(draft); // 見た目の効果（番号 9）
  const v10 = usesTextDetails(draft); // 文字の字間・影（番号 10）
  const v11 = usesV11(draft); // 動きが終わったあと・フロート・ポップ（番号 11）
  const v12 = usesNoiseReduction(draft); // ノイズリダクション（番号 12）
  const v13 = usesBackgroundColor(draft); // 背景の色（番号 13）
  const v14 = usesVerticalText(draft); // 縦書き（番号 14）
  const v15 = usesSkin(draft); // 美肌（番号 15）
  const v16 = usesCompounds(draft); // コンパウンド（番号 16）
  const v5 = v16 || v15 || v14 || v13 || v12 || v11 || v10 || v9 || v8 || v7 || v6 || usesV5(draft);
  const v4 = v5 || mains.some((/** @type {any} */ c) => c.crossfadeInUs > 0);
  const v3 = v4 || mains.some((/** @type {any} */ c) => c.fadeInUs > 0 || c.fadeOutUs > 0);
  draft.schemaVersion = draft.renderSemanticsVersion = v16 ? 16 : v15 ? 15 : v14 ? 14 : v13 ? 13 : v12 ? 12 : v11 ? 11 : v10 ? 10 : v9 ? 9 : v8 ? 8 : v7 ? 7 : v6 ? 6 : v5 ? 5 : v4 ? 4 : v3 ? 3 : 2;
  for (const c of mains) {
    for (const k of SCENE_FADE_KEYS) { if (v3) c[k] = c[k] || 0; else delete c[k]; }
    if (v4) c.crossfadeInUs = c.crossfadeInUs || 0; else delete c.crossfadeInUs;
  }
}

/** 効果音（声）の上限（D-086）。どちらも実験的な初期値。 */
export const EFFECT_LIMITS = Object.freeze({ count: 100, overlap: 2 });

/** 効果音 = 場面と一緒に動く（follow-main）トラックの、組でない音。 @param {any} seq @returns {any[]} */
export const effectClips = seq => seq.audioTracks.filter((/** @type {any} */ t) => t.followMode === 'follow-main')
  .flatMap((/** @type {any} */ t) => t.clips.filter((/** @type {any} */ c) => c.linkedGroupId === undefined));

/**
 * 効果音が上限を超えているか。動画の長さでは切らない（あとで動画を足して鳴り始めても、超えないように）。
 * @param {readonly {timelineStartUs: number, timelineEndUs: number}[]} clips @returns {{tooMany: boolean, overlap: boolean}}
 */
export function effectExcess(clips) {
  // 同じ時刻では、終わりを先に数える（半開区間: つながっているだけの 2 つは、重ならない）
  const marks = clips.flatMap(c => [[c.timelineStartUs, 1], [c.timelineEndUs, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0, max = 0;
  for (const [, d] of marks) { now += d; if (now > max) max = now; }
  return { tooMany: clips.length > EFFECT_LIMITS.count, overlap: max > EFFECT_LIMITS.overlap };
}

/** 重ねた写真の上限（全部で。実験的な初期値。D-091）。 */
export const OVERLAY_LIMIT = 20;

/** 重ねた写真（主でない映像トラックの画像クリップ）。 @param {any} seq @returns {any[]} */
export const overlayClips = seq => overlayTracks(seq).flatMap((/** @type {any} */ t) => t.clips.filter((/** @type {any} */ c) => c.kind === 'image'));

const IDENTITY_TRANSFORM = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });
export { DEFAULT_TEXT_STYLE };
/** 画像クリップを、今の命令に「とても長い動画」として渡すときの、仮の元の時刻（前にも後ろにも伸ばせる）。 */
const IMAGE_BASE_US = 2 ** 52;

/** 項目を外した写し。 @param {Record<string, any>} o @param {readonly string[]} drop */
const without = (o, drop) => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.includes(k)));

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @template T @param {T} v @returns {T} */
const copy = v => JSON.parse(JSON.stringify(v));
/** @param {unknown} v */
const newlines = v => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : v);

/**
 * @param {{EditError: new (code: string, message: string, details?: Record<string, unknown>) => Error, commands: Record<string, (project: any, input: any) => any>,
 *   grid: {frameToUs: (k: number, rate: any) => number, usToFrame: (us: number, rate: any) => number}}} deps
 */
export function createEditV2({ EditError, commands, grid }) {
  /** @param {string} code @param {string} msg @param {Record<string, unknown>} [d] */
  const fail = (code, msg, d) => new EditError(code, msg, d);
  /** @param {unknown} v @param {string} name */
  const requireInt = (v, name) => { if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw fail('INPUT_INVALID', name + ' は整数マイクロ秒（安全な整数）'); return v; };
  /** @param {unknown} v @param {string} name */
  const requireId = (v, name) => { if (typeof v !== 'string' || [...v].length < 1 || [...v].length > 256) throw fail('INPUT_INVALID', name + ' は 1〜256 文字の文字列'); return v; };
  /** @param {any} v @param {string[]} allowed 知らない項目を黙って捨てない */
  const requireKeys = (v, allowed) => {
    if (!isObj(v)) throw fail('INPUT_INVALID', '入力がない');
    for (const k of Object.keys(v)) if (!allowed.includes(k)) throw fail('INPUT_INVALID', '知らない項目 ' + k);
  };

  /** 検査して、変更できる写しと Sequence を返す。番号 2〜12 を受け取る。番号 1 は、migration があるときだけ移す。 @param {any} project @param {any} [migration] */
  function open(project, migration) {
    let p = project;
    if (isObj(p) && p.schemaVersion === 1 && migration !== undefined) {
      try { p = migrateProjectToV2(p, migration); } catch (e) {
        if (e instanceof ProjectError) throw fail('MIGRATION_FAILED', '番号 2 に移せない: ' + e.message, { migrationErrorCode: e.code });
        throw e;
      }
    }
    if (!isObj(p) || ![2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(p.schemaVersion)) throw fail('SCHEMA_VERSION_UNSUPPORTED', '番号 2〜16 の編集データでない');
    const v = validateAnyProject(p);
    if (!v.valid) throw fail('PROJECT_INVALID', '渡された編集データが検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
    const draft = copy(p);
    const seq = draft.sequences.find((/** @type {any} */ s) => s.id === draft.activeSequenceId);
    return { draft, seq, main: seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId), excess: effectExcess(effectClips(seq)) };
  }

  /**
   * 命令の結果、効果音が新しく上限を超えるなら断る（超えた編集データは、再生で断られて開けなくなるため）。
   * もともと超えていた分は断らない（直すための操作を止めない）。
   * @param {any} seq @param {{tooMany: boolean, overlap: boolean}} before
   */
  function guardEffects(seq, before) {
    const after = effectExcess(effectClips(seq));
    if (after.tooMany && !before.tooMany) throw fail('EFFECT_TOO_MANY', '効果音は ' + EFFECT_LIMITS.count + ' 個まで');
    if (after.overlap && !before.overlap) throw fail('EFFECT_OVERLAP', '効果音が同時に重なるのは ' + EFFECT_LIMITS.overlap + ' つまで');
  }

  // ---------------------------------------------------------------- 混ぜ合わせ（重なり）を開く・重ね直す

  /** 主の場面の重なりを開き、場面についていく物も同じだけずらす（seq を書き換える）。組の音は、重ね直したあとで作り直す。 @param {any} seq @param {any} main */
  function unfold(seq, main) {
    const opened = openClips(main.clips);
    shiftFollowers(seq, opened.openTime);
    main.clips = opened.clips;
    return opened.links;
  }
  /** 開いた形を重ね直す（seq を書き換える）。このあとで rebuildLinkedAudio を呼ぶ。 @param {any} seq @param {any} main @param {Map<string, any>} links */
  function fold(seq, main, links) {
    const floorUs = (/** @type {number} */ us) => grid.frameToUs(grid.usToFrame(us, seq.frameRate), seq.frameRate);
    const closed = closeClips(main.clips, links, floorUs);
    shiftFollowers(seq, closed.closeTime);
    main.clips = closed.clips;
  }
  /** @param {any} seq @param {(s: number) => number} to 始まりの時刻の移し方（長さは変えない） */
  function shiftFollowers(seq, to) {
    for (const t of followTracks(seq)) {
      for (const c of t.clips) {
        if (c.kind === 'audio' && c.linkedGroupId !== undefined) continue;
        const d = to(c.timelineStartUs) - c.timelineStartUs;
        c.timelineStartUs += d; c.timelineEndUs += d;
      }
    }
  }

  /** @param {any} draft @param {string} [code] 検査に通らないときの code（渡された値が原因の命令は INPUT_INVALID） */
  function finish(draft, code = 'PROJECT_INVALID') {
    const previousRevision = draft.revision;
    draft.revision++;
    normalizeFades(draft);
    const heavy = mediaExcess(draft);
    if (heavy) throw fail(heavy.code, heavy.code === 'REVERSE_TOO_LONG' ? '逆再生にできるのは、元の動画で ' + REVERSE_MAX_US / 1e6 + ' 秒までの場面' : '音の加工が重すぎる', { clipId: heavy.clipId });
    const v = validateAnyProject(draft, { previousRevision });
    if (!v.valid) throw fail(code, '命令の結果が検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
    return deepFreeze(draft);
  }

  /** @param {any} seq @param {unknown} id */
  function requireNewClipId(seq, id) {
    const s = requireId(id, '新しいクリップ ID');
    if (allClips(seq).some(c => c.id === s)) throw fail('DUPLICATE_ID', 'クリップ ID ' + s + ' は既に使われている');
    return s;
  }

  // ---------------------------------------------------------------- 場面（主の映像トラック）

  /** 主のトラックだけを持つ番号 1 の写し。画像は、とても長い動画として入れる。 @param {any} draft @param {any} seq @param {any} main */
  function shadowOf(draft, seq, main) {
    const { textTracks: _t, primaryVideoTrackId: _p, ...rest } = without(seq, [...SEQUENCE_EXTRA_KEYS, 'compounds']);
    const images = new Set(draft.assets.filter((/** @type {any} */ a) => a.kind === 'image').map((/** @type {any} */ a) => a.id));
    const assets = draft.assets.map((/** @type {any} */ a) => {
      if (a.kind !== 'image') return a;
      const { width, height, sourceOrientation, hasAlpha: _h, colorInterpretation: _c, kind: _k, ...common } = a;
      return { ...common, kind: 'video', durationUs: Number.MAX_SAFE_INTEGER, audioStreams: [], videoStreams: [{ streamId: 'image', streamIndex: 0, durationUs: Number.MAX_SAFE_INTEGER, width, height, sourceOrientation, colorInterpretation: 'unknown' }] };
    });
    const clips = main.clips.map((/** @type {any} */ c) => (c.kind === 'video' ? { ...c } : { ...c, kind: 'video', streamId: 'image', sourceInUs: IMAGE_BASE_US, sourceOutUs: IMAGE_BASE_US + (c.timelineEndUs - c.timelineStartUs) }));
    // 逆再生の場面は、元の時刻を裏返して渡す（分割・長さ調整・ついて動くものが、同じ計算で正しくなる。戻すときに unmirror でもう一度裏返す）
    for (const c of clips) if (c.reversed) mirror(draft.assets, c);
    // 番号 1 の形に暗さ・番号 5 の項目は無いので外す（戻すときに keepFades で付け直す）
    for (const c of clips) for (const k of [...SCENE_FADE_KEYS, ...PICTURE_EXTRA_KEYS]) delete /** @type {any} */ (c)[k];
    const project = copy({ ...without(draft, PROJECT_EXTRA_KEYS), schemaVersion: 1, renderSemanticsVersion: 1, assets, sequences: [{ ...rest, audioTracks: [], videoTracks: [{ ...without(main, ['muted', 'locked']), clips }] }] });
    return { project, isImage: (/** @type {any} */ c) => images.has(c.assetId), curves: curveClips(main.clips, draft.assets) };
  }

  /** 元の範囲を、ストリームの長さの中で裏返す（2 回で元に戻る）。 @param {any[]} assets @param {any} c */
  function mirror(assets, c) {
    const asset = assets.find((/** @type {any} */ a) => a.id === c.assetId);
    const total = asset.videoStreams.find((/** @type {any} */ v) => v.streamId === c.streamId).durationUs;
    const { sourceInUs, sourceOutUs } = c;
    c.sourceInUs = total - sourceOutUs;
    c.sourceOutUs = total - sourceInUs;
  }

  /** 写しのクリップを、番号 2 の形へ戻す。 @param {any[]} clips @param {(c: any) => boolean} isImage */
  const fromShadow = (clips, isImage) => clips.map(c => {
    if (!isImage(c)) return copy(c);
    const { streamId: _s, sourceInUs: _i, sourceOutUs: _o, ...rest } = copy(c);
    return { ...rest, kind: 'image' };
  });

  /** 命令のあとの場面に、命令の前の暗さと番号 5・6 の項目を付け直す（長さが変わったら収める）。 @param {any[]} clips @param {any[]} before @param {any[]} assets */
  function keepFades(clips, before, assets) {
    const byId = new Map(before.map(c => [c.id, c]));
    for (const c of clips) {
      const b = byId.get(c.id);
      if (!b) continue;
      Object.assign(c, fitSceneFades(b.fadeInUs || 0, b.fadeOutUs || 0, c.timelineEndUs - c.timelineStartUs));
      for (const k of PICTURE_EXTRA_KEYS) if (k in b) c[k] = copy(b[k]);
      if (c.reversed) mirror(assets, c);
      fitAnimation(c);
    }
    return clips;
  }

  /** 場面が変わったあとの始末: ついて動くもの → 組の音 → 重なりの解消 → 検査。 @param {any} o @param {any[]} after 写しの形のクリップ @param {(s: number) => number} [shiftAt] */
  function settle(o, after, shiftAt) {
    const { draft, seq, main, shadow } = o;
    const curves = curveClips(main.clips, draft.assets), curved = (/** @type {readonly any[]} */ clips, /** @type {Map<string, any>} */ by) => clips.map(c => (by.has(c.id) ? { ...c, speedCurve: by.get(c.id) } : c));
    const followed = followMain(seq, curved(shadow.project.sequences[0].videoTracks[0].clips, shadow.curves), curved(after, curves), { isImage: shadow.isImage, shiftAt });
    main.clips = keepFades(fromShadow(after, shadow.isImage), main.clips, draft.assets);
    if (o.newVideo) o.newVideo(main.clips);
    fold(seq, main, o.links);
    const linked = rebuildLinkedAudio(seq, draft.assets);
    if (o.after) o.after();
    const separatedClipIds = separateOverlaps(seq);
    guardEffects(seq, o.excess);
    return { project: finish(draft), removedTextClipIds: followed.text, removedAudioClipIds: followed.audio, removedVideoClipIds: followed.video, removedLinkedAudioClipIds: linked.removed, createdLinkedAudioClipIds: linked.created, separatedClipIds };
  }

  /** 今の命令を、主のトラックだけの写しで動かす。 @param {string} name @param {any} project @param {any} input */
  function onMain(name, project, input) {
    if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
    const { draft, seq, main, excess } = open(project);
    if (input.trackId !== undefined && input.trackId !== main.id) throw fail('TRACK_NOT_FOUND', '場面の命令は、主の映像トラックだけに使える');
    const links = unfold(seq, main);
    const shadow = shadowOf(draft, seq, main);
    return { draft, seq, main, shadow, excess, links, /** @type {any} */ run: (/** @type {any} */ i) => {
      // 速度カーブのある場面の長さ調整と分割は、元の時刻の求め方だけが違う（写しは番号 1 の形で、カーブを持てない）
      const curve = shadow.curves.get(i && i.clipId);
      if (curve && name === 'trimClipEdge') return trimWithCurve(shadow.project, i, curve, { fail, requireInt });
      const r = commands[name](shadow.project, i, { anySpeed: draft.schemaVersion >= 5 });
      return curve && name === 'splitClip' ? splitWithCurve(shadow.project, r, i, curve, fail) : r;
    } };
  }
  /** @param {any} result */
  const clipsOf = result => result.project.sequences[0].videoTracks[0].clips;

  /**
   * 動画を足して末尾に置く。今の appendClip の入力に、audioStreams（音のストリームの情報。音が無ければ []）を足したもの。
   * @param {any} project @param {any} input
   */
  function appendClip(project, input) {
    const o = onMain('appendClip', project, input);
    const { audioStreams, ...rest } = input;
    if (!Array.isArray(audioStreams)) throw fail('INPUT_INVALID', 'audioStreams（音のストリームの配列。音が無ければ []）が要る');
    requireNewClipId(o.seq, input.clipId);
    const r = o.run(rest);
    const known = o.draft.assets.find((/** @type {any} */ a) => a.id === r.assetId);
    if (known) {
      if (!sameValue(known.audioStreams, audioStreams)) throw fail('ASSET_CONFLICT', '同じ assetId ' + r.assetId + ' で、音の情報が違う');
    } else o.draft.assets.push({ ...copy(r.project.assets.find((/** @type {any} */ a) => a.id === r.assetId)), audioStreams: copy(audioStreams) });
    /** @type {any} */ (o).newVideo = (/** @type {any[]} */ clips) => { if (audioStreams.length) clips.find(c => c.id === r.clipId).linkedGroupId = newGroupId(o.seq, 'g-' + r.clipId); };
    const settled = settle(o, clipsOf(r));
    return { ...r, ...settled, startUs: startOf(settled.project, r.clipId) };
  }
  /** 主の場面の、重ね直したあとの位置。 @param {any} project @param {string} id */
  const sceneOf = (project, id) => project.sequences.flatMap((/** @type {any} */ s) => s.videoTracks).flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id);
  /** @param {any} project @param {string} id */
  const startOf = (project, id) => sceneOf(project, id).timelineStartUs;

  /** @param {any} project @param {any} input 分割の位置 atUs は、保存の形（重なりのある形）の時刻 */
  function splitClip(project, input) {
    const o = onMain('splitClip', project, input);
    requireNewClipId(o.seq, input.newClipId);
    let { atUs } = input;
    const stored = sceneOf(project, input.clipId);
    if (stored && Number.isSafeInteger(atUs)) {
      const next = [...o.links].find(([, l]) => l.prevId === stored.id);
      const head = stored.crossfadeInUs || 0, tail = next ? next[1].us : 0;
      if ((head > 0 && atUs > stored.timelineStartUs && atUs <= stored.timelineStartUs + head) || (tail > 0 && atUs < stored.timelineEndUs && atUs >= stored.timelineEndUs - tail)) {
        throw fail('SPLIT_IN_CROSSFADE', '前後の場面が混ざっている時間の中では分割できない', { atUs });
      }
      atUs += o.main.clips.find((/** @type {any} */ c) => c.id === stored.id).timelineStartUs - stored.timelineStartUs;
    }
    const r = o.run({ ...input, atUs });
    // 後ろの場面との混ぜ合わせは、右側との間に残す
    for (const l of o.links.values()) if (l.prevId === r.leftClipId) l.prevId = r.rightClipId;
    joinCompound(o.seq, r.leftClipId, r.rightClipId);
    // 分割では、何の時刻も変わらない。音も同じ時刻で分ける。始まりの暗さは左、終わりの暗さは右に残す
    const whole = o.main.clips.find((/** @type {any} */ c) => c.id === r.leftClipId);
    const boundaryUs = atUs - whole.timelineStartUs;
    const fadeIn = whole.fadeInUs || 0, fadeOut = whole.fadeOutUs || 0;
    o.main.clips = keepFades(fromShadow(clipsOf(r), o.shadow.isImage), o.main.clips.filter((/** @type {any} */ c) => c !== whole), o.draft.assets);
    for (const c of o.main.clips) {
      if (c.id === r.leftClipId) Object.assign(c, fitSceneFades(fadeIn, 0, c.timelineEndUs - c.timelineStartUs));
      if (c.id === r.rightClipId) Object.assign(c, fitSceneFades(0, fadeOut, c.timelineEndUs - c.timelineStartUs));
      if (c.id !== r.leftClipId && c.id !== r.rightClipId) continue;
      // 番号 5 の項目は両方に写す。始まりの動きは左、終わりの動きは右。右はキーフレームの時刻を分割の位置の分ずらす
      for (const k of PICTURE_EXTRA_KEYS) if (k in whole) c[k] = copy(whole[k]);
      if (c.reversed) mirror(o.draft.assets, c);
      if (c.animation) {
        delete c.animation[c.id === r.leftClipId ? 'out' : 'in'];
        if (!Object.keys(c.animation).length) delete c.animation;
      }
      if (c.id === r.rightClipId) { delete c.transitionType; shiftClipTimes(c, boundaryUs, contentShift(whole, c, boundaryUs)); }
      fitAnimation(c);
    }
    fold(o.seq, o.main, o.links);
    const right = o.main.clips.find((/** @type {any} */ c) => c.id === r.rightClipId);
    splitLinkedAudio(o.seq, o.draft.assets, right);
    rebuildLinkedAudio(o.seq, o.draft.assets);
    // 逆再生では、写しで得た境目の時刻を、元の動画の時刻に直す（右側の元の範囲の終わりが境目）
    return { ...r, ...(right.reversed ? { sourceBoundaryUs: right.sourceOutUs } : {}), project: finish(o.draft) };
  }

  /**
   * 場面を消す。その場面の上で始まる、ついて動くもの（文字・効果音など）も消し、消した ID を返す。
   * @param {any} project @param {any} input
   */
  function deleteClips(project, input) {
    const o = onMain('deleteClips', project, input);
    const r = o.run(input);
    const gone = input.gapPolicy === 'keep' ? [] : o.main.clips.filter((/** @type {any} */ c) => r.deletedClipIds.includes(c.id));
    const shiftAt = (/** @type {number} */ s) => -gone.reduce((/** @type {number} */ n, /** @type {any} */ g) => (g.timelineStartUs < s ? n + g.timelineEndUs - g.timelineStartUs : n), 0);
    return { ...r, ...settle(o, clipsOf(r), shiftAt) };
  }

  /** 長さ調整・移動・並べ替え。 @param {string} name @returns {(project: any, input: any) => any} */
  const plain = name => (project, input) => {
    const o = onMain(name, project, input);
    const r = o.run(input);
    // 始まりの端を動かしたときは、残る絵の見え方が変わらないように、中の時刻をずらす
    if (name === 'trimClipEdge' && input.edge === 'start') {
      const own = o.main.clips.find((/** @type {any} */ c) => c.id === r.clipId), was = o.shadow.project.sequences[0].videoTracks[0].clips.find((/** @type {any} */ c) => c.id === r.clipId);
      shiftClipTimes(own, input.deltaUs, own.speedCurve ? r.sourceInUs - was.sourceInUs : input.deltaUs);
    }
    const { sourceInUs, sourceOutUs, ...rest } = r;
    const image = r.clipId !== undefined && o.main.clips.find((/** @type {any} */ c) => c.id === r.clipId).kind === 'image';
    const settled = settle(o, clipsOf(r));
    const at = r.clipId === undefined ? null : sceneOf(settled.project, r.clipId);
    const source = at && at.reversed && sourceInUs !== undefined ? { sourceInUs: at.sourceInUs, sourceOutUs: at.sourceOutUs } : {};
    return { ...(image ? rest : r), ...source, ...settled, ...(at ? { timelineStartUs: at.timelineStartUs, timelineEndUs: at.timelineEndUs } : {}) };
  };

  /** 速さの指定（speed は 4 つの値。rate は元の長さ ÷ 帯の長さの分数で、10 %〜10000 %）。 @param {any} input @returns {{value: number, num: number, den: number}} */
  function speedInput(input) {
    if ((input.speed === undefined) === (input.rate === undefined)) throw fail('INPUT_INVALID', 'speed か rate の、どちらか 1 つを渡す');
    if (input.rate === undefined) {
      const known = SPEEDS.find(x => x.value === input.speed);
      if (!known) throw fail('INPUT_INVALID', 'speed は 0.5・1・2・4');
      return known;
    }
    requireKeys(input.rate, ['num', 'den']);
    const { num, den } = input.rate;
    if (![num, den].every(v => Number.isSafeInteger(v) && v >= 1)) throw fail('INPUT_INVALID', 'rate は正の整数の num・den');
    const value = num / den;
    if (value < SPEED_LIMITS.min || value > SPEED_LIMITS.max) throw fail('INPUT_INVALID', '速さは 10 %〜10000 %');
    return SPEEDS.find(x => x.value === value) || { value, num, den };
  }

  /**
   * 場面（動画）の速さを 0.5・1・2・4 倍にする（D-089）。rate なら 10 %〜10000 %（番号 5 になる）。元の範囲は変えず、帯の長さを変える。後ろの場面・ついて動くものは、長さ調整と同じ規則。
   * 1 倍でない場面は、組の音のクリップを持たない。1 倍に戻すと、既定の設定（音量 1・フェードなし）の音が戻る。
   * 番号 1 の編集に migration を渡すと、移してから変える。
   * @param {any} project @param {{clipId: string, speed?: number, rate?: {num: number, den: number}, gapPolicy?: 'ripple'|'keep', migration?: any}} input
   */
  function setClipSpeed(project, input) {
    requireKeys(input, ['clipId', 'speed', 'rate', 'gapPolicy', 'migration']);
    const speed = speedInput(input);
    const policy = input.gapPolicy ?? 'ripple';
    if (policy !== 'ripple' && policy !== 'keep') throw fail('INPUT_INVALID', "gapPolicy は 'ripple' か 'keep'");
    const { draft, seq, main, excess } = open(project, input.migration);
    const id = requireId(input.clipId, 'clipId');
    const clip = main.clips.find((/** @type {any} */ c) => c.id === id);
    if (!clip) throw fail('CLIP_NOT_FOUND', '場面が無い');
    if (clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', '速さを変えられるのは、動画の場面だけ');
    const length = timelineLengthFor(clip.sourceOutUs - clip.sourceInUs, speed);
    if (!clip.speedCurve && (speedOf(clip) === speed || length === clip.timelineEndUs - clip.timelineStartUs)) throw fail('NO_CHANGE', '今と同じ速さ');
    const newVideo = (/** @type {any[]} */ clips) => {
      const c = clips.find(x => x.id === id), asset = draft.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
      if (speed.value === 1 && c.linkedGroupId === undefined && asset.audioStreams.length > 0) c.linkedGroupId = newGroupId(seq, 'g-' + id);
    };
    return resizeScene({ draft, seq, main, excess, clip, length, curve: null, policy, newVideo });
  }

  /**
   * 場面（動画）の帯の長さと速度カーブを変える（元の範囲は変えない）。後ろの場面・ついて動くものは、長さ調整と同じ規則。
   * @param {{draft: any, seq: any, main: any, excess: any, clip: any, length: number, curve: readonly any[]|null, policy: 'ripple'|'keep', newVideo?: (clips: any[]) => void}} o
   */
  function resizeScene({ draft, seq, main, excess, clip, length, curve, policy, newVideo }) {
    const id = clip.id;
    const oneFrame = Math.floor(1e6 * seq.frameRate.den / seq.frameRate.num);
    if (length < oneFrame) throw fail('SPEED_TOO_SHORT', 'その速さでは、場面が 1 コマより短くなる', { timelineLengthUs: length });
    const links = unfold(seq, main);
    const shadow = shadowOf(draft, seq, main);
    const after = copy(shadow.project.sequences[0].videoTracks[0].clips);
    const target = after.find((/** @type {any} */ c) => c.id === id);
    retimeClip(main.clips.find((/** @type {any} */ c) => c.id === id), length, curve);
    const oldEnd = target.timelineEndUs, diff = target.timelineStartUs + length - oldEnd;
    target.timelineEndUs += diff;
    for (const c of after) {
      if (c === target || c.timelineStartUs < oldEnd) continue;
      if (policy === 'ripple') { c.timelineStartUs += diff; c.timelineEndUs += diff; }
      else if (c.timelineStartUs < target.timelineEndUs) throw fail('OVERLAP', '隣の場面に重なる');
    }
    return { clipId: id, ...settle({ draft, seq, main, shadow, excess, links, newVideo }, sortByStart(after)) };
  }

  /** 音・画像の素材を足す。同じ ID があれば、中身（指紋と sameKeys）が同じときだけ使い回す。 @param {any} draft @param {any} asset @param {string} kind @param {string[]} sameKeys */
  function useAsset(draft, asset, kind, sameKeys) {
    if (!isObj(asset) || asset.kind !== kind) throw fail('INPUT_INVALID', 'asset（kind: ' + kind + '）が要る');
    requireId(asset.id, 'asset.id');
    const a = copy(asset);
    const known = draft.assets.find((/** @type {any} */ x) => x.id === a.id);
    if (!known) { draft.assets.push(a); return a; }
    if (known.kind !== kind || ['fingerprint', ...sameKeys].some(k => !sameValue(known[k], a[k]))) throw fail('ASSET_CONFLICT', '同じ assetId ' + a.id + ' で、中身の違う素材が既にある');
    return known;
  }

  /**
   * 画像を、画面いっぱいの 1 つの場面として足す。beforeClipId があればその場面の前に差し込み（後ろは画像の長さだけ動く）、無ければ末尾。
   * @param {any} project
   * @param {{asset: any, clipId: string, durationUs: number, beforeClipId?: string, migration?: any}} input
   */
  function addImageClip(project, input) {
    requireKeys(input, ['asset', 'clipId', 'durationUs', 'beforeClipId', 'migration']);
    const { draft, seq, main, excess } = open(project, input.migration);
    const clipId = requireNewClipId(seq, input.clipId);
    const dur = requireInt(input.durationUs, 'durationUs');
    if (dur <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下');
    const asset = useAsset(draft, input.asset, 'image', ['width', 'height', 'sourceOrientation', 'colorInterpretation', 'hasAlpha']);
    const links = unfold(seq, main);
    let at = mainDurationUs(seq);
    if (input.beforeClipId !== undefined) {
      const b = main.clips.find((/** @type {any} */ c) => c.id === input.beforeClipId);
      if (!b) throw fail('CLIP_NOT_FOUND', '差し込む先の場面が無い');
      at = b.timelineStartUs;
    }
    const shadow = shadowOf(draft, seq, main);
    const after = copy(shadow.project.sequences[0].videoTracks[0].clips);
    for (const c of after) if (c.timelineStartUs >= at) { c.timelineStartUs += dur; c.timelineEndUs += dur; }
    after.push({ kind: 'video', id: clipId, assetId: asset.id, streamId: 'image', timelineStartUs: at, timelineEndUs: at + dur, sourceInUs: IMAGE_BASE_US, sourceOutUs: IMAGE_BASE_US + dur, transform: { ...IDENTITY_TRANSFORM } });
    const settled = settle({ draft, seq, main, shadow, excess, links }, sortByStart(after), s => (s >= at ? dur : 0));
    return { clipId, assetId: asset.id, ...settled, startUs: startOf(settled.project, clipId) };
  }

  // ---------------------------------------------------------------- 足したもの（文字・BGM・効果音）

  /** 足したものの始まりは、動画の中に限る。 @param {any} seq @param {number} startUs */
  function requireInsideMain(seq, startUs) {
    if (startUs < 0) throw fail('NEGATIVE_TIME', '開始位置が 0 未満', { startUs });
    if (startUs >= mainDurationUs(seq)) throw fail('OUTSIDE_MAIN', '開始位置が動画の終わりより後ろ', { startUs });
  }
  /** @param {any} seq @param {'textTracks'|'audioTracks'} list @param {unknown} trackId */
  function pickTrack(seq, list, trackId) {
    const t = seq[list].find((/** @type {any} */ x) => x.id === trackId);
    if (!t) throw fail('TRACK_NOT_FOUND', 'トラックが無い');
    if (list === 'audioTracks' && isOriginal(t)) throw fail('LINKED_AUDIO', '動画の音のトラックには足せない');
    return t;
  }
  /** @param {any} t */
  const isOriginal = t => t.id === ORIGINAL_AUDIO_TRACK_ID || t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined);
  /** @param {unknown} v @param {string} dflt */
  const followModeOf = (v, dflt) => { if (v === undefined) return dflt; if (v !== 'follow-main' && v !== 'fixed') throw fail('INPUT_INVALID', "followMode は 'follow-main' か 'fixed'"); return v; };
  /** @param {any[]} clips @param {any} c */
  const requireFits = (clips, c) => { if (!fits(clips, c)) throw fail('OVERLAP', '同じトラックの別の文字と重なる', { clipIds: [c.id] }); };

  /** 文字・音のクリップを探す。 @param {any} seq @param {unknown} clipId */
  function findItem(seq, clipId) {
    const id = requireId(clipId, 'clipId');
    for (const track of [...seq.textTracks, ...seq.audioTracks, ...overlayTracks(seq)]) {
      const clip = track.clips.find((/** @type {any} */ c) => c.id === id);
      if (clip) return { track, clip };
    }
    if (allClips(seq).some(c => c.id === id)) throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + id + ' は文字・音でない');
    throw fail('CLIP_NOT_FOUND', 'クリップ ' + id + ' が無い');
  }
  /** 動かす・切る・消すことができるもの（動画の音は、映像と別にはできない。重ねた動画は、音ごと扱う）。 @param {any} seq @param {unknown} clipId */
  function findFree(seq, clipId) {
    const f = findItem(seq, clipId);
    if (f.clip.linkedGroupId !== undefined && f.clip.kind === 'audio') throw fail('LINKED_AUDIO', '動画の音は、映像と別に動かせない（音を消すときは setAudioClip の muted）');
    return f;
  }
  /** 変わっていなければ断る（履歴に積まない）。 @param {any} before @param {any} after */
  const requireChange = (before, after) => { if (before === JSON.stringify(after)) throw fail('NO_CHANGE', '今と同じ'); };

  /**
   * 文字を足す。trackId を省くと、場面より手前の、空いている文字トラックに置き、無ければトラックを足す。
   * @param {any} project
   * @param {{clipId: string, startUs: number, durationUs: number, text: string, style?: any, transform?: any, animation?: any, trackId?: string, followMode?: string, migration?: any}} input
   */
  function addTextClip(project, input) {
    requireKeys(input, ['clipId', 'startUs', 'durationUs', 'text', 'style', 'transform', 'animation', 'trackId', 'followMode', 'migration']);
    const { draft, seq, main } = open(project, input.migration);
    const id = requireNewClipId(seq, input.clipId);
    const start = requireInt(input.startUs, 'startUs'), dur = requireInt(input.durationUs, 'durationUs');
    if (dur <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下');
    requireInsideMain(seq, start);
    const clip = {
      kind: 'text', id, timelineStartUs: start, timelineEndUs: start + dur, text: newlines(input.text),
      style: { ...DEFAULT_TEXT_STYLE, ...patchOf(input.style, 'style') }, transform: { ...IDENTITY_TRANSFORM, ...patchOf(input.transform, 'transform') },
      ...(input.animation === undefined ? {} : { animation: patchOf(input.animation, 'animation') })
    };
    fitAnimation(clip);
    requireText(clip);
    const mode = followModeOf(input.followMode, 'follow-main');
    let track;
    if (input.trackId !== undefined) {
      track = pickTrack(seq, 'textTracks', input.trackId);
      if (input.followMode !== undefined && track.followMode !== mode) throw fail('INPUT_INVALID', 'followMode がトラックと違う');
      requireFits(track.clips, clip);
    } else track = seq.textTracks.find((/** @type {any} */ t) => !t.locked && t.followMode === mode && t.enabled && t.zOrder > main.zOrder && fits(t.clips, clip) && !overlayTracks(seq).some((/** @type {any} */ o) => o.zOrder > t.zOrder && !fits(o.clips, clip))) || addTextTrack(seq, mode);
    track.clips.push(clip);
    sortByStart(track.clips);
    return { project: finish(draft), clipId: id, trackId: track.id };
  }
  /**
   * 文字をまとめて足す（自動字幕。「元に戻す」1 回）。1 つずつの決まりは addTextClip と同じ。
   * @param {any} project @param {{clips: any[], migration?: any}} input
   */
  function addTextClips(project, input) {
    requireKeys(input, ['clips', 'migration']);
    if (!Array.isArray(input.clips) || !input.clips.length || input.clips.length > 500) throw fail('INPUT_INVALID', 'clips は 1〜500 個');
    let next = project;
    for (const [i, clip] of input.clips.entries()) next = addTextClip(next, { ...clip, ...(i === 0 && input.migration !== undefined ? { migration: input.migration } : {}) }).project;
    const draft = copy(next);
    draft.revision = project.revision; // 途中で進んだ分は数えない（finish が 1 つ進める）
    return { project: finish(draft), count: input.clips.length };
  }
  /** @param {unknown} v @param {string} name @returns {Record<string, any>} */
  const patchOf = (v, name) => { if (v === undefined) return {}; if (!isObj(v)) throw fail('INPUT_INVALID', name + ' はオブジェクト'); return copy(v); };
  /** 画面で直せる誤り（空の文字など）を、検査より先に分かる形で断る。 @param {any} c */
  function requireText(c) {
    const reason = textProblem(c.text);
    if (reason) throw fail('INPUT_INVALID', '文字の中身が正しくない: ' + reason, { reason });
  }

  /** 文字の中身・見た目を変える（渡した項目だけ）。 @param {any} project @param {{clipId: string, text?: string, style?: any, transform?: any}} input */
  function setTextClip(project, input) {
    requireKeys(input, ['clipId', 'text', 'style', 'transform']);
    const { draft, seq } = open(project);
    const { clip } = findItem(seq, input.clipId);
    if (clip.kind !== 'text') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + clip.id + ' は文字でない');
    const before = JSON.stringify(clip);
    if (input.text !== undefined) clip.text = newlines(input.text);
    Object.assign(clip.style, patchOf(input.style, 'style'));
    for (const k of TEXT_DECOR_KEYS) if (clip.style[k] === null) delete clip.style[k]; // null は、飾りを外す
    cleanTextDetails(clip.style);
    Object.assign(clip.transform, patchOf(input.transform, 'transform'));
    requireText(clip);
    requireChange(before, clip);
    return { project: finish(draft), clipId: clip.id };
  }

  /** @param {any} clip @param {any} input */
  function applyAudioSettings(clip, input) {
    for (const k of ['gain', 'pan', 'fadeInUs', 'fadeOutUs', 'muted']) if (input[k] !== undefined) clip[k] = input[k];
    if (requireInt(clip.fadeInUs, 'fadeInUs') + requireInt(clip.fadeOutUs, 'fadeOutUs') > clip.timelineEndUs - clip.timelineStartUs) throw fail('FADE_TOO_LONG', 'フェードの合計がクリップの長さを超える');
  }

  /**
   * 音のファイル（BGM・効果音）を足す。followMode の既定は 'fixed'（BGM は動かない）。効果音は 'follow-main' を渡す。
   * sourceInUs・sourceOutUs を省くと、ストリーム全体。
   * @param {any} project
   * @param {{asset: any, clipId: string, startUs: number, streamId?: string, sourceInUs?: number, sourceOutUs?: number, gain?: number, pan?: number, fadeInUs?: number, fadeOutUs?: number, muted?: boolean, trackId?: string, followMode?: string, migration?: any}} input
   */
  function addAudioClip(project, input) {
    requireKeys(input, ['asset', 'clipId', 'startUs', 'streamId', 'sourceInUs', 'sourceOutUs', 'gain', 'pan', 'fadeInUs', 'fadeOutUs', 'muted', 'trackId', 'followMode', 'migration']);
    const { draft, seq, excess } = open(project, input.migration);
    const id = requireNewClipId(seq, input.clipId);
    const start = requireInt(input.startUs, 'startUs');
    requireInsideMain(seq, start);
    const asset = useAsset(draft, input.asset, 'audio', ['durationUs', 'audioStreams']);
    const streams = Array.isArray(asset.audioStreams) ? asset.audioStreams : [];
    const stream = input.streamId === undefined ? streams[0] : streams.find((/** @type {any} */ s) => s && s.streamId === input.streamId);
    if (!stream) throw fail('INPUT_INVALID', '音のストリームが無い');
    const si = requireInt(input.sourceInUs ?? 0, 'sourceInUs'), so = requireInt(input.sourceOutUs ?? stream.durationUs, 'sourceOutUs');
    if (so <= si) throw fail('ZERO_LENGTH', '長さが 0 以下');
    if (si < 0 || so > stream.durationUs) throw fail('SOURCE_OUT_OF_RANGE', '元の音の範囲の外に出る', { sourceInUs: si, sourceOutUs: so });
    const clip = { kind: 'audio', id, assetId: asset.id, streamId: stream.streamId, timelineStartUs: start, timelineEndUs: start + (so - si), sourceInUs: si, sourceOutUs: so, gain: 1, pan: 0, fadeInUs: 0, fadeOutUs: 0, muted: false };
    applyAudioSettings(clip, input);
    const mode = followModeOf(input.followMode, 'fixed');
    let track;
    if (input.trackId !== undefined) {
      track = pickTrack(seq, 'audioTracks', input.trackId);
      if (input.followMode !== undefined && track.followMode !== mode) throw fail('INPUT_INVALID', 'followMode がトラックと違う');
    } else track = seq.audioTracks.find((/** @type {any} */ t) => !t.locked && t.followMode === mode && t.enabled && !t.muted && t.gain === 1 && !isOriginal(t)) || addAudioTrack(seq, mode === 'fixed' ? 'track-bgm' : 'track-effect', mode === 'fixed' ? 'BGM' : '効果音', mode);
    track.clips.push(clip);
    sortByStart(track.clips);
    guardEffects(seq, excess);
    return { project: finish(draft), clipId: id, trackId: track.id, assetId: asset.id };
  }

  /** 音の設定を変える（渡した項目だけ）。動画の音にも使える。 @param {any} project @param {{clipId: string, gain?: number, pan?: number, fadeInUs?: number, fadeOutUs?: number, muted?: boolean}} input */
  function setAudioClip(project, input) {
    requireKeys(input, ['clipId', 'gain', 'pan', 'fadeInUs', 'fadeOutUs', 'muted']);
    const { draft, seq } = open(project);
    const { clip } = findItem(seq, input.clipId);
    if (clip.kind !== 'audio') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + clip.id + ' は音でない');
    const before = JSON.stringify(clip);
    applyAudioSettings(clip, input);
    requireChange(before, clip);
    return { project: finish(draft), clipId: clip.id };
  }

  /** 音のトラック全体の音量・消音。 番号 1 の編集データなら、migration（音の情報）を渡すと番号 2 に移してから変える。 @param {any} project @param {{trackId: string, gain?: number, muted?: boolean, migration?: any}} input */
  function setAudioTrack(project, input) {
    requireKeys(input, ['trackId', 'gain', 'muted', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const track = seq.audioTracks.find((/** @type {any} */ t) => t.id === input.trackId);
    if (!track) throw fail('TRACK_NOT_FOUND', '音のトラックが無い');
    const before = JSON.stringify(track);
    if (input.gain !== undefined) track.gain = input.gain;
    if (input.muted !== undefined) track.muted = input.muted;
    requireChange(before, track);
    return { project: finish(draft), trackId: track.id };
  }

  /** 声と字幕の組の相手の ID（番号 5。組でなければ空）。 @param {any} seq @param {string} id @returns {string[]} */
  const partnersOf = (seq, id) => (seq.voiceGroups || []).flatMap((/** @type {any} */ g) => (g.textClipId === id ? [g.audioClipId] : g.audioClipId === id ? [g.textClipId] : []));

  /** 文字・BGM・効果音を消す（場面は動かない。素材とトラックは残す）。 @param {any} project @param {{clipIds: string[]}} input */
  function deleteItems(project, input) {
    requireKeys(input, ['clipIds']);
    const { draft, seq } = open(project);
    const ids = input.clipIds;
    if (!Array.isArray(ids) || ids.length < 1 || new Set(ids).size !== ids.length) throw fail('INPUT_INVALID', 'clipIds は、重複の無い 1 つ以上の ID');
    for (const id of ids) findFree(seq, id);
    // 声と字幕の組は、片方を消せば相手も消す
    const all = [...new Set(ids.flatMap((/** @type {string} */ id) => [id, ...partnersOf(seq, id)]))];
    for (const id of all) {
      const { track, clip } = findFree(seq, id);
      track.clips.splice(track.clips.indexOf(clip), 1);
    }
    rebuildLinkedAudio(seq, draft.assets); // 消した重ねた動画の音も消える
    return { project: finish(draft), deletedClipIds: all };
  }

  /** 文字・BGM・効果音の始まりを動かす。長さは変えない。 @param {any} project @param {{clipId: string, startUs: number}} input */
  function moveItem(project, input) {
    requireKeys(input, ['clipId', 'startUs']);
    const { draft, seq, excess } = open(project);
    const start = requireInt(input.startUs, 'startUs');
    const { track, clip } = findFree(seq, input.clipId);
    if (start === clip.timelineStartUs) throw fail('NO_CHANGE', '開始位置が今と同じ');
    requireInsideMain(seq, start);
    for (const id of partnersOf(seq, clip.id)) {
      const other = findFree(seq, id);
      other.clip.timelineEndUs += start - other.clip.timelineStartUs;
      other.clip.timelineStartUs = start;
      settlePartner(other);
    }
    clip.timelineEndUs += start - clip.timelineStartUs;
    clip.timelineStartUs = start;
    if (clip.kind === 'video') rebuildLinkedAudio(seq, draft.assets);
    guardEffects(seq, excess);
    return placed(draft, track, clip);
  }

  /** 文字・BGM・効果音の端を動かす。反対の端と、ほかのものは動かない。音は、元の音の範囲の外に出せない。 @param {any} project @param {{clipId: string, edge: 'start'|'end', deltaUs: number}} input */
  function trimItemEdge(project, input) {
    requireKeys(input, ['clipId', 'edge', 'deltaUs']);
    const { draft, seq, excess } = open(project);
    if (input.edge !== 'start' && input.edge !== 'end') throw fail('INPUT_INVALID', "edge は 'start' か 'end'");
    const d = requireInt(input.deltaUs, 'deltaUs');
    if (d === 0) throw fail('NO_CHANGE', 'deltaUs が 0（変化なし）');
    const { track, clip } = findFree(seq, input.clipId);
    for (const id of partnersOf(seq, clip.id)) {
      const other = findFree(seq, id);
      trimOne(draft, other.clip, input.edge, d);
      settlePartner(other);
    }
    trimOne(draft, clip, input.edge, d);
    if (clip.kind === 'video') rebuildLinkedAudio(seq, draft.assets);
    if (input.edge === 'start') requireInsideMain(seq, clip.timelineStartUs);
    guardEffects(seq, excess);
    return placed(draft, track, clip);
  }
  /** 組の相手を動かしたあと: 文字は重なれない。並びを直す。 @param {{track: any, clip: any}} item */
  function settlePartner({ track, clip }) {
    if (clip.kind === 'text') requireFits(track.clips, clip);
    sortByStart(track.clips);
  }
  /** 1 つのクリップの端を動かす。動画（重ねた動画）は、速さを保って元の範囲も動かす。 @param {any} draft @param {any} clip @param {'start'|'end'} edge @param {number} d */
  function trimOne(draft, clip, edge, d) {
    const isAudio = clip.kind === 'audio', isVideo = clip.kind === 'video';
    if (isAudio && clip.sourceOutUs - clip.sourceInUs !== clip.timelineEndUs - clip.timelineStartUs) throw fail('UNSUPPORTED_SPEED', '再生速度が 1 倍でない');
    const was = { ...clip };
    if (isVideo) Object.assign(clip, trimRanges(clip, edge, d, 'keep'));
    else if (edge === 'start') { clip.timelineStartUs += d; if (isAudio) clip.sourceInUs += d; } else { clip.timelineEndUs += d; if (isAudio) clip.sourceOutUs += d; }
    const len = clip.timelineEndUs - clip.timelineStartUs;
    if (len <= 0 || (isVideo && clip.sourceOutUs <= clip.sourceInUs)) throw fail('ZERO_LENGTH', '長さが 0 以下になる');
    if (isAudio || isVideo) {
      const asset = draft.assets.find((/** @type {any} */ a) => a.id === clip.assetId);
      const stream = (isVideo ? asset.videoStreams : asset.audioStreams).find((/** @type {any} */ s) => s.streamId === clip.streamId);
      if (clip.sourceInUs < 0 || clip.sourceOutUs > stream.durationUs) throw fail('SOURCE_OUT_OF_RANGE', '元の素材の範囲の外に出る');
    }
    if (isAudio) Object.assign(clip, fitFades(clip.fadeInUs, clip.fadeOutUs, len));
    if (edge === 'start') shiftClipTimes(clip, d, contentShift(was, clip, d));
    fitAnimation(clip);
  }
  /**
   * 重ねた写真を入れるトラック: 同じ時間に重なる写真より手前で、空いている、いちばん奥のトラック。無ければ手前に足す（新しく置く写真が、隠れないように）。
   * @param {any} seq @param {any} clip @param {string} followMode
   */
  function overlayTrackFor(seq, clip, followMode) {
    const tracks = overlayTracks(seq).sort((a, b) => a.zOrder - b.zOrder);
    const under = tracks.reduce((m, t) => (fits(t.clips, clip) ? m : Math.max(m, t.zOrder)), -Infinity);
    const main = seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId);
    return tracks.find(t => !t.locked && t.followMode === followMode && t.enabled && t.zOrder > main.zOrder && t.zOrder > under && fits(t.clips, clip)) || addOverlayTrack(seq, followMode);
  }
  /** @param {any} draft @param {any} track @param {any} clip */
  function placed(draft, track, clip) {
    if (clip.kind === 'text') requireFits(track.clips, clip);
    if ((clip.kind === 'image' || clip.kind === 'video') && !fits(track.clips, clip)) { // 同じトラックの別の写真・動画に重なったら、別のトラックへ移す（断らない）
      const seq = draft.sequences.find((/** @type {any} */ s) => s.id === draft.activeSequenceId);
      const main = seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId);
      const below = track.zOrder < main.zOrder;
      track.clips.splice(track.clips.indexOf(clip), 1);
      track = overlayTrackFor(seq, clip, track.followMode);
      if (below) track.zOrder = [...seq.videoTracks, ...seq.textTracks].reduce((/** @type {number} */ m, /** @type {any} */ t) => Math.min(m, t.zOrder), 0) - 1;
      track.clips.push(clip);
    }
    sortByStart(track.clips);
    return { project: finish(draft), clipId: clip.id, timelineStartUs: clip.timelineStartUs, timelineEndUs: clip.timelineEndUs };
  }

  /**
   * 声（効果音）と、その文字・クレジットを、まとめて足す。全部で 1 回の操作（revision は 1 つだけ進み、元に戻すと全部消える）。
   * 1 つでも足せなければ、何も足さない。声は場面と一緒に動く音、文字は場面と一緒に動く文字で、始まりと長さを声とちょうど同じにする
   * （同じでないと、場面の端を削ったときに、始まりがずれる）。
   * @param {any} project
   * @param {{items: {asset: any, clipId: string, startUs: number, text?: {clipId: string, text: string, style?: any, transform?: any}}[],
   *   credit?: {clipId: string, startUs: number, durationUs: number, text: string, style?: any, transform?: any}, migration?: any}} input
   */
  function addVoices(project, input) {
    requireKeys(input, ['items', 'credit', 'migration']);
    if (!Array.isArray(input.items) || input.items.length < 1) throw fail('INPUT_INVALID', 'items は 1 つ以上');
    let p = project, migration = input.migration;
    /** @type {string[]} */ const audioClipIds = [];
    /** @type {string[]} */ const textClipIds = [];
    /** @param {(p: any, i: any) => any} command @param {any} i */
    const step = (command, i) => { const r = command(p, migration === undefined ? i : { ...i, migration }); p = r.project; migration = undefined; return r; };
    for (const item of input.items) {
      requireKeys(item, ['asset', 'clipId', 'startUs', 'text']);
      const added = step(addAudioClip, { asset: item.asset, clipId: item.clipId, startUs: item.startUs, followMode: 'follow-main' });
      audioClipIds.push(added.clipId);
      if (item.text === undefined) continue;
      requireKeys(item.text, ['clipId', 'text', 'style', 'transform']);
      const audio = open(p).seq.audioTracks.find((/** @type {any} */ t) => t.id === added.trackId).clips.find((/** @type {any} */ c) => c.id === added.clipId);
      textClipIds.push(step(addTextClip, { ...item.text, startUs: audio.timelineStartUs, durationUs: audio.timelineEndUs - audio.timelineStartUs }).clipId);
    }
    if (input.credit !== undefined) {
      requireKeys(input.credit, ['clipId', 'startUs', 'durationUs', 'text', 'style', 'transform']);
      textClipIds.push(step(addTextClip, input.credit).clipId);
    }
    const draft = copy(p);
    draft.revision = project.revision; // 途中で進んだ分は数えない（finish が 1 つ進める）
    return { project: finish(draft), audioClipIds, textClipIds };
  }

  /**
   * 開いた形の場面 id と、前の場面の混ぜ合わせを、長さ wantUs で入れる（links を書き換える）。収まらなければ短くする。
   * 同じ境目の暗くなる切り替えは消す。
   * @param {any} seq @param {any} main @param {Map<string, any>} links @param {string} id @param {number} wantUs
   */
  function linkCrossfade(seq, main, links, id, wantUs) {
    const i = main.clips.findIndex((/** @type {any} */ c) => c.id === id);
    const clip = main.clips[i], prev = main.clips[i - 1], next = main.clips[i + 1];
    const len = clip.timelineEndUs - clip.timelineStartUs;
    if (!prev || prev.timelineEndUs !== clip.timelineStartUs) throw fail('CROSSFADE_NO_PREVIOUS', '前の場面が、すぐ前に無い');
    clip.fadeInUs = 0; prev.fadeOutUs = 0;
    const tailUs = next && links.has(next.id) ? links.get(next.id).us : 0;
    const prevLen = prev.timelineEndUs - prev.timelineStartUs, prevHead = links.has(prev.id) ? links.get(prev.id).us : prev.fadeInUs || 0;
    const room = Math.min(wantUs, len - (tailUs || clip.fadeOutUs || 0), len - 1, prevLen - prevHead, prevLen - 1);
    const us = room > 0 ? grid.frameToUs(grid.usToFrame(room, seq.frameRate), seq.frameRate) : 0;
    if (!(us > 0)) throw fail('CROSSFADE_TOO_SHORT', '混ぜる時間が取れない（場面が短い）');
    links.set(id, { prevId: prev.id, us });
  }

  /**
   * 場面の見せ方を変える（VS-40）。transform は、変える項目だけを渡す（位置・大きさ・回転）。reset なら既定の形に戻す。
   * fadeIn・fadeOut は「始まりを暗くから」「終わりを暗く」の有り無し。有りの側は SCENE_FADE_US（場面が短ければ短く。両方なら半分ずつまで）。
   * crossfade は「前の場面とだんだん混ぜる」の有り無し。有りは CROSSFADE_US（収まらなければ短くする）。同じ境目の暗くなる切り替えとは、後から入れた方が残る。
   * reset は暗さと混ぜ合わせを変えない。番号 1 の編集に migration を渡すと、移してから変える。
   * @param {any} project
   * @param {{clipId: string, transform?: any, reset?: boolean, fadeIn?: boolean, fadeOut?: boolean, crossfade?: boolean, migration?: any}} input
   */
  function setSceneLook(project, input) {
    requireKeys(input, ['clipId', 'transform', 'reset', 'fadeIn', 'fadeOut', 'crossfade', 'migration']);
    const { draft, seq, main, excess } = open(project, input.migration);
    const id = requireId(input.clipId, 'clipId');
    if (!main.clips.some((/** @type {any} */ c) => c.id === id)) throw fail('CLIP_NOT_FOUND', '場面が無い');
    for (const k of /** @type {const} */ (['fadeIn', 'fadeOut', 'crossfade'])) if (input[k] !== undefined && typeof input[k] !== 'boolean') throw fail('INPUT_INVALID', k + ' は true か false');
    if (input.crossfade && input.fadeIn) throw fail('INPUT_INVALID', 'fadeIn と crossfade は、同じ境目で併用しない');
    const before = copy(main.clips);
    const links = unfold(seq, main);
    const i = main.clips.findIndex((/** @type {any} */ c) => c.id === id);
    const clip = main.clips[i], prev = main.clips[i - 1], next = main.clips[i + 1];
    const len = clip.timelineEndUs - clip.timelineStartUs;
    /** この場面の始まり側・終わり側の混ぜ合わせの長さ */
    const headUs = () => (links.has(id) ? links.get(id).us : 0);
    const tailUs = () => (next && links.has(next.id) ? links.get(next.id).us : 0);
    if (input.reset) clip.transform = { ...IDENTITY_TRANSFORM };
    if (input.transform !== undefined) {
      requireKeys(input.transform, ['positionX', 'positionY', 'scaleX', 'scaleY', 'rotationDeg']);
      clip.transform = { ...clip.transform, ...input.transform };
    }
    if (input.fadeIn !== undefined || input.fadeOut !== undefined) {
      const fadeIn = input.fadeIn ?? clip.fadeInUs > 0, fadeOut = input.fadeOut ?? clip.fadeOutUs > 0;
      // 有り無しが変わらなければ、長さも変えない
      if (fadeIn !== clip.fadeInUs > 0 || fadeOut !== clip.fadeOutUs > 0) {
        if (input.fadeIn) links.delete(id);
        if (input.fadeOut && next) links.delete(next.id);
        const us = Math.min(SCENE_FADE_US, fadeIn && fadeOut ? Math.floor(len / 2) : len - headUs() - tailUs());
        clip.fadeInUs = fadeIn ? us : 0; clip.fadeOutUs = fadeOut ? us : 0;
      }
    }
    if (input.crossfade === false) links.delete(id);
    else if (input.crossfade && !links.has(id)) linkCrossfade(seq, main, links, id, CROSSFADE_US);
    fold(seq, main, links);
    normalizeFades(draft);
    if (sameValue(before, main.clips)) throw fail('NO_CHANGE', '今と同じ');
    rebuildLinkedAudio(seq, draft.assets);
    const separatedClipIds = separateOverlaps(seq);
    guardEffects(seq, excess);
    return { project: finish(draft), clipId: id, separatedClipIds };
  }

  /** 重ねた写真の位置と大きさ（渡した項目だけ）。回転・透明度・中心は変えない。 @param {unknown} v @returns {Record<string, any>} */
  const overlayPatch = v => {
    if (v === undefined) return {};
    requireKeys(v, ['positionX', 'positionY', 'scaleX', 'scaleY']);
    return copy(/** @type {any} */ (v));
  };

  /**
   * 写真を、動画の上に重ねて足す（D-091）。主でない映像トラックの画像クリップで、場面に「ついて動く」。番号 1 の編集に migration を渡すと、移してから足す。
   * @param {any} project
   * @param {{asset: any, clipId: string, startUs: number, durationUs: number, transform?: any, migration?: any}} input
   */
  function addOverlayImage(project, input) {
    requireKeys(input, ['asset', 'clipId', 'startUs', 'durationUs', 'transform', 'migration']);
    const { draft, seq } = open(project, input.migration);
    const id = requireNewClipId(seq, input.clipId);
    const start = requireInt(input.startUs, 'startUs'), dur = requireInt(input.durationUs, 'durationUs');
    if (dur <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下');
    requireInsideMain(seq, start);
    if (overlayClips(seq).length >= OVERLAY_LIMIT) throw fail('OVERLAY_TOO_MANY', '重ねた写真は ' + OVERLAY_LIMIT + ' 枚まで');
    const asset = useAsset(draft, input.asset, 'image', ['width', 'height', 'sourceOrientation', 'colorInterpretation', 'hasAlpha']);
    const clip = { kind: 'image', id, assetId: asset.id, timelineStartUs: start, timelineEndUs: start + dur, transform: { ...IDENTITY_TRANSFORM, ...overlayPatch(input.transform) } };
    const track = overlayTrackFor(seq, clip, 'follow-main');
    track.clips.push(clip);
    sortByStart(track.clips);
    return { project: finish(draft), clipId: id, trackId: track.id, assetId: asset.id };
  }

  /** 重ねた写真と重ねた動画の位置・大きさを変える。 @param {any} project @param {{clipId: string, transform: any}} input */
  function setOverlayClip(project, input) {
    requireKeys(input, ['clipId', 'transform']);
    const { draft, seq } = open(project);
    const id = requireId(input.clipId, 'clipId');
    const clip = overlayTracks(seq).flatMap((/** @type {any} */ t) => t.clips).find((/** @type {any} */ c) => c.id === id && (c.kind === 'image' || c.kind === 'video'));
    if (!clip) throw fail('CLIP_NOT_FOUND', '重ねた写真・動画が無い');
    const before = JSON.stringify(clip);
    Object.assign(clip.transform, overlayPatch(input.transform));
    requireChange(before, clip);
    return { project: finish(draft), clipId: id };
  }

  const v2 = {
    addOverlayImage, setOverlayClip,
    setSceneLook,
    setClipSpeed,
    addVoices,
    appendClip, splitClip, deleteClips, trimClipEdge: plain('trimClipEdge'), moveClip: plain('moveClip'), reorderClips: plain('reorderClips'),
    addImageClip, addTextClip, addTextClips, setTextClip, addAudioClip, setAudioClip, setAudioTrack, deleteItems, moveItem, trimItemEdge
  };
  const extra = createEditV5({
    EditError, commands, v2, grid, open, finish, settle, unfold, fold, shadowOf, sceneOf, speedInput, resizeScene, linkCrossfade, normalizeFades,
    requireInt, requireId, requireKeys, requireNewClipId, useAsset, requireInsideMain, guardEffects, overlayClips,
    limits: { overlay: OVERLAY_LIMIT, imageBase: IMAGE_BASE_US }
  });
  /** ロックした段を守る形にする（setTrack はロックを外すので、そのまま）。 @param {Record<string, any>} table @returns {Record<string, any>} */
  const guarded = table => Object.fromEntries(Object.entries(table).map(([name, fn]) => [name, name === 'setTrack' ? fn : guardLocks(fn, EditError)]));
  const second = guarded(v2);
  return { commands: Object.freeze(second), all: Object.freeze({ ...second, ...guarded(extra.commands) }), copyClips: extra.copyClips };
}
