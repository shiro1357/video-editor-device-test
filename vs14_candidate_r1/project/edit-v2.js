// 編集データ v1.1（番号 2）の編集の命令。画面なしの純粋な関数。仕様: docs/design/project-model-v1.1.md §7
// どの命令も、渡された編集データを書き換えず、検査（validateProjectV2）に通った新しい編集データ（freeze 済み・revision は 1 つ先）を返す。できないときは EditError。
// 場面（主の映像トラック）の命令は、今の命令（edit-core の commands.js）を、主のトラックだけの写しでそのまま動かし、そのあとで音の組と「ついて動く」ものを直す。
//
// 【置き場所】app/project/ の部品は edit-core を import しない決まりなので、EditError と今の命令は createEditV2 の引数で受け取る。
//   呼ぶ側は app/edit-core/index.js から使う（ここを直接使わない）。

import { textProblem, validateProjectV2 } from './validate-project-v2.js';
import { migrateProjectToV2 } from './migrate-to-v2.js';
import { deepFreeze } from './deep-freeze.js';
import { ProjectError } from './errors.js';
import { ORIGINAL_AUDIO_TRACK_ID, addAudioTrack, allClips, fitFades, newGroupId, rebuildLinkedAudio, sameValue, sortByStart, splitLinkedAudio } from './linked-audio.js';
import { addTextTrack, fits, followMain, mainDurationUs, separateOverlaps } from './follow-main.js';

/** v2 の命令で増えた「できない理由」（EditError の code）。 */
export const EDIT_ERROR_CODES_V2 = Object.freeze([
  'SCHEMA_VERSION_UNSUPPORTED', // 番号 2 でない（追加の命令は migration を渡せば番号 1 から移せる）
  'MIGRATION_FAILED',           // 番号 1 → 2 に移せない（details.migrationErrorCode）
  'OUTSIDE_MAIN',               // 始まりが動画の終わりより後ろ（見えない・聞こえない）
  'LINKED_AUDIO',               // 動画の音は、映像と別に動かせない・消せない（消音はできる）
  'FADE_TOO_LONG'               // フェードの合計がクリップの長さを超える
]);

const IDENTITY_TRANSFORM = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 1, anchorX: 0.5, anchorY: 0.5 });
/** 文字の設定の初めの値（実験的な初期値。大きさは高さ 1080 の画面のとき）。 */
export const DEFAULT_TEXT_STYLE = Object.freeze({ fontId: 'noto-sans-jp-bold/1', fontSizePx: 80, color: '#ffffff', strokeColor: '#000000', strokeWidthPx: 6, align: 'center', lineHeight: 1.3 });
/** 画像クリップを、今の命令に「とても長い動画」として渡すときの、仮の元の時刻（前にも後ろにも伸ばせる）。 */
const IMAGE_BASE_US = 2 ** 52;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @template T @param {T} v @returns {T} */
const copy = v => JSON.parse(JSON.stringify(v));
/** @param {unknown} v */
const newlines = v => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n') : v);

/**
 * @param {{EditError: new (code: string, message: string, details?: Record<string, unknown>) => Error, commands: Record<string, (project: any, input: any) => any>}} deps
 */
export function createEditV2({ EditError, commands }) {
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

  /** 検査して、変更できる写しと Sequence を返す。番号 1 は、migration があるときだけ移す。 @param {any} project @param {any} [migration] */
  function open(project, migration) {
    let p = project;
    if (isObj(p) && p.schemaVersion === 1 && migration !== undefined) {
      try { p = migrateProjectToV2(p, migration); } catch (e) {
        if (e instanceof ProjectError) throw fail('MIGRATION_FAILED', '番号 2 に移せない: ' + e.message, { migrationErrorCode: e.code });
        throw e;
      }
    }
    if (!isObj(p) || p.schemaVersion !== 2) throw fail('SCHEMA_VERSION_UNSUPPORTED', '番号 2 の編集データでない');
    const v = validateProjectV2(p);
    if (!v.valid) throw fail('PROJECT_INVALID', '渡された編集データが検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
    const draft = copy(p);
    const seq = draft.sequences.find((/** @type {any} */ s) => s.id === draft.activeSequenceId);
    return { draft, seq, main: seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId) };
  }

  /** @param {any} draft */
  function finish(draft) {
    const previousRevision = draft.revision;
    draft.revision++;
    const v = validateProjectV2(draft, { previousRevision });
    if (!v.valid) throw fail('PROJECT_INVALID', '命令の結果が検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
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
    const { textTracks: _t, primaryVideoTrackId: _p, ...rest } = seq;
    const images = new Set(draft.assets.filter((/** @type {any} */ a) => a.kind === 'image').map((/** @type {any} */ a) => a.id));
    const assets = draft.assets.map((/** @type {any} */ a) => {
      if (a.kind !== 'image') return a;
      const { width, height, sourceOrientation, hasAlpha: _h, colorInterpretation: _c, kind: _k, ...common } = a;
      return { ...common, kind: 'video', durationUs: Number.MAX_SAFE_INTEGER, audioStreams: [], videoStreams: [{ streamId: 'image', streamIndex: 0, durationUs: Number.MAX_SAFE_INTEGER, width, height, sourceOrientation, colorInterpretation: 'unknown' }] };
    });
    const clips = main.clips.map((/** @type {any} */ c) => (c.kind === 'video' ? c : { ...c, kind: 'video', streamId: 'image', sourceInUs: IMAGE_BASE_US, sourceOutUs: IMAGE_BASE_US + (c.timelineEndUs - c.timelineStartUs) }));
    const project = copy({ ...draft, schemaVersion: 1, renderSemanticsVersion: 1, assets, sequences: [{ ...rest, audioTracks: [], videoTracks: [{ ...main, clips }] }] });
    return { project, isImage: (/** @type {any} */ c) => images.has(c.assetId) };
  }

  /** 写しのクリップを、番号 2 の形へ戻す。 @param {any[]} clips @param {(c: any) => boolean} isImage */
  const fromShadow = (clips, isImage) => clips.map(c => {
    if (!isImage(c)) return copy(c);
    const { streamId: _s, sourceInUs: _i, sourceOutUs: _o, ...rest } = copy(c);
    return { ...rest, kind: 'image' };
  });

  /** 場面が変わったあとの始末: ついて動くもの → 組の音 → 重なりの解消 → 検査。 @param {any} o @param {any[]} after 写しの形のクリップ @param {(s: number) => number} [shiftAt] */
  function settle(o, after, shiftAt) {
    const { draft, seq, main, shadow } = o;
    const followed = followMain(seq, shadow.project.sequences[0].videoTracks[0].clips, after, { isImage: shadow.isImage, shiftAt });
    main.clips = fromShadow(after, shadow.isImage);
    if (o.newVideo) o.newVideo(main.clips);
    const linked = rebuildLinkedAudio(seq, draft.assets);
    const separatedClipIds = separateOverlaps(seq);
    return { project: finish(draft), removedTextClipIds: followed.text, removedAudioClipIds: followed.audio, removedVideoClipIds: followed.video, removedLinkedAudioClipIds: linked.removed, createdLinkedAudioClipIds: linked.created, separatedClipIds };
  }

  /** 今の命令を、主のトラックだけの写しで動かす。 @param {string} name @param {any} project @param {any} input */
  function onMain(name, project, input) {
    if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
    const { draft, seq, main } = open(project);
    if (input.trackId !== undefined && input.trackId !== main.id) throw fail('TRACK_NOT_FOUND', '場面の命令は、主の映像トラックだけに使える');
    const shadow = shadowOf(draft, seq, main);
    return { draft, seq, main, shadow, /** @type {any} */ run: (/** @type {any} */ i) => commands[name](shadow.project, i) };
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
    return { ...r, ...settle(o, clipsOf(r)) };
  }

  /** @param {any} project @param {any} input */
  function splitClip(project, input) {
    const o = onMain('splitClip', project, input);
    requireNewClipId(o.seq, input.newClipId);
    const r = o.run(input);
    // 分割では、何の時刻も変わらない。音も同じ時刻で分ける
    o.main.clips = fromShadow(clipsOf(r), o.shadow.isImage);
    splitLinkedAudio(o.seq, o.draft.assets, o.main.clips.find((/** @type {any} */ c) => c.id === r.rightClipId));
    rebuildLinkedAudio(o.seq, o.draft.assets);
    return { ...r, project: finish(o.draft) };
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
    const { sourceInUs, sourceOutUs, ...rest } = r;
    const image = r.clipId !== undefined && o.main.clips.find((/** @type {any} */ c) => c.id === r.clipId).kind === 'image';
    return { ...(image ? rest : r), ...settle(o, clipsOf(r)) };
  };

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
    const { draft, seq, main } = open(project, input.migration);
    const clipId = requireNewClipId(seq, input.clipId);
    const dur = requireInt(input.durationUs, 'durationUs');
    if (dur <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下');
    const asset = useAsset(draft, input.asset, 'image', ['width', 'height', 'sourceOrientation', 'colorInterpretation', 'hasAlpha']);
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
    return { clipId, assetId: asset.id, startUs: at, ...settle({ draft, seq, main, shadow }, sortByStart(after), s => (s >= at ? dur : 0)) };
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
    for (const track of [...seq.textTracks, ...seq.audioTracks]) {
      const clip = track.clips.find((/** @type {any} */ c) => c.id === id);
      if (clip) return { track, clip };
    }
    if (allClips(seq).some(c => c.id === id)) throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + id + ' は文字・音でない');
    throw fail('CLIP_NOT_FOUND', 'クリップ ' + id + ' が無い');
  }
  /** @param {any} seq @param {unknown} clipId */
  function findFree(seq, clipId) {
    const f = findItem(seq, clipId);
    if (f.clip.linkedGroupId !== undefined) throw fail('LINKED_AUDIO', '動画の音は、映像と別に動かせない（音を消すときは setAudioClip の muted）');
    return f;
  }
  /** 変わっていなければ断る（履歴に積まない）。 @param {any} before @param {any} after */
  const requireChange = (before, after) => { if (before === JSON.stringify(after)) throw fail('NO_CHANGE', '今と同じ'); };

  /**
   * 文字を足す。trackId を省くと、場面より手前の、空いている文字トラックに置き、無ければトラックを足す。
   * @param {any} project
   * @param {{clipId: string, startUs: number, durationUs: number, text: string, style?: any, transform?: any, trackId?: string, followMode?: string, migration?: any}} input
   */
  function addTextClip(project, input) {
    requireKeys(input, ['clipId', 'startUs', 'durationUs', 'text', 'style', 'transform', 'trackId', 'followMode', 'migration']);
    const { draft, seq, main } = open(project, input.migration);
    const id = requireNewClipId(seq, input.clipId);
    const start = requireInt(input.startUs, 'startUs'), dur = requireInt(input.durationUs, 'durationUs');
    if (dur <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下');
    requireInsideMain(seq, start);
    const clip = {
      kind: 'text', id, timelineStartUs: start, timelineEndUs: start + dur, text: newlines(input.text),
      style: { ...DEFAULT_TEXT_STYLE, ...patchOf(input.style, 'style') }, transform: { ...IDENTITY_TRANSFORM, ...patchOf(input.transform, 'transform') }
    };
    requireText(clip);
    const mode = followModeOf(input.followMode, 'follow-main');
    let track;
    if (input.trackId !== undefined) {
      track = pickTrack(seq, 'textTracks', input.trackId);
      if (input.followMode !== undefined && track.followMode !== mode) throw fail('INPUT_INVALID', 'followMode がトラックと違う');
      requireFits(track.clips, clip);
    } else track = seq.textTracks.find((/** @type {any} */ t) => t.followMode === mode && t.enabled && t.zOrder > main.zOrder && fits(t.clips, clip)) || addTextTrack(seq, mode);
    track.clips.push(clip);
    sortByStart(track.clips);
    return { project: finish(draft), clipId: id, trackId: track.id };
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
    const { draft, seq } = open(project, input.migration);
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
    } else track = seq.audioTracks.find((/** @type {any} */ t) => t.followMode === mode && t.enabled && !t.muted && t.gain === 1 && !isOriginal(t)) || addAudioTrack(seq, mode === 'fixed' ? 'track-bgm' : 'track-effect', mode === 'fixed' ? 'BGM' : '効果音', mode);
    track.clips.push(clip);
    sortByStart(track.clips);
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

  /** 音のトラック全体の音量・消音。 @param {any} project @param {{trackId: string, gain?: number, muted?: boolean}} input */
  function setAudioTrack(project, input) {
    requireKeys(input, ['trackId', 'gain', 'muted']);
    const { draft, seq } = open(project);
    const track = seq.audioTracks.find((/** @type {any} */ t) => t.id === input.trackId);
    if (!track) throw fail('TRACK_NOT_FOUND', '音のトラックが無い');
    const before = JSON.stringify(track);
    if (input.gain !== undefined) track.gain = input.gain;
    if (input.muted !== undefined) track.muted = input.muted;
    requireChange(before, track);
    return { project: finish(draft), trackId: track.id };
  }

  /** 文字・BGM・効果音を消す（場面は動かない。素材とトラックは残す）。 @param {any} project @param {{clipIds: string[]}} input */
  function deleteItems(project, input) {
    requireKeys(input, ['clipIds']);
    const { draft, seq } = open(project);
    const ids = input.clipIds;
    if (!Array.isArray(ids) || ids.length < 1 || new Set(ids).size !== ids.length) throw fail('INPUT_INVALID', 'clipIds は、重複の無い 1 つ以上の ID');
    for (const id of ids) {
      const { track, clip } = findFree(seq, id);
      track.clips.splice(track.clips.indexOf(clip), 1);
    }
    return { project: finish(draft), deletedClipIds: ids.slice() };
  }

  /** 文字・BGM・効果音の始まりを動かす。長さは変えない。 @param {any} project @param {{clipId: string, startUs: number}} input */
  function moveItem(project, input) {
    requireKeys(input, ['clipId', 'startUs']);
    const { draft, seq } = open(project);
    const start = requireInt(input.startUs, 'startUs');
    const { track, clip } = findFree(seq, input.clipId);
    if (start === clip.timelineStartUs) throw fail('NO_CHANGE', '開始位置が今と同じ');
    requireInsideMain(seq, start);
    clip.timelineEndUs += start - clip.timelineStartUs;
    clip.timelineStartUs = start;
    return placed(draft, track, clip);
  }

  /** 文字・BGM・効果音の端を動かす。反対の端と、ほかのものは動かない。音は、元の音の範囲の外に出せない。 @param {any} project @param {{clipId: string, edge: 'start'|'end', deltaUs: number}} input */
  function trimItemEdge(project, input) {
    requireKeys(input, ['clipId', 'edge', 'deltaUs']);
    const { draft, seq } = open(project);
    if (input.edge !== 'start' && input.edge !== 'end') throw fail('INPUT_INVALID', "edge は 'start' か 'end'");
    const d = requireInt(input.deltaUs, 'deltaUs');
    if (d === 0) throw fail('NO_CHANGE', 'deltaUs が 0（変化なし）');
    const { track, clip } = findFree(seq, input.clipId);
    const isAudio = clip.kind === 'audio';
    if (isAudio && clip.sourceOutUs - clip.sourceInUs !== clip.timelineEndUs - clip.timelineStartUs) throw fail('UNSUPPORTED_SPEED', '再生速度が 1 倍でない');
    if (input.edge === 'start') { clip.timelineStartUs += d; if (isAudio) clip.sourceInUs += d; } else { clip.timelineEndUs += d; if (isAudio) clip.sourceOutUs += d; }
    const len = clip.timelineEndUs - clip.timelineStartUs;
    if (len <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下になる');
    if (isAudio) {
      const stream = draft.assets.find((/** @type {any} */ a) => a.id === clip.assetId).audioStreams.find((/** @type {any} */ s) => s.streamId === clip.streamId);
      if (clip.sourceInUs < 0 || clip.sourceOutUs > stream.durationUs) throw fail('SOURCE_OUT_OF_RANGE', '元の音の範囲の外に出る');
      Object.assign(clip, fitFades(clip.fadeInUs, clip.fadeOutUs, len));
    }
    if (input.edge === 'start') requireInsideMain(seq, clip.timelineStartUs);
    return placed(draft, track, clip);
  }
  /** @param {any} draft @param {any} track @param {any} clip */
  function placed(draft, track, clip) {
    if (clip.kind === 'text') requireFits(track.clips, clip);
    sortByStart(track.clips);
    return { project: finish(draft), clipId: clip.id, timelineStartUs: clip.timelineStartUs, timelineEndUs: clip.timelineEndUs };
  }

  return Object.freeze({
    appendClip, splitClip, deleteClips, trimClipEdge: plain('trimClipEdge'), moveClip: plain('moveClip'), reorderClips: plain('reorderClips'),
    addImageClip, addTextClip, setTextClip, addAudioClip, setAudioClip, setAudioTrack, deleteItems, moveItem, trimItemEdge
  });
}
