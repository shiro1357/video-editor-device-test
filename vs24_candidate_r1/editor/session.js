// 編集の操作（分割・削除・長さ調整・並べ替え・元に戻す・やり直す・追加）と、選択・再生ヘッドの決まり。DOM・再生・タイムラインに触らない。
// 編集データの変更は、必ず edit-core の履歴（createProjectHistory）を通す。文字を初めて足す命令が編集データを番号 2 に移し、元に戻すと番号 1 に戻る。できないときは例外を出さず { ok: false, code } を返す（code は EditError の code と、下の EDITOR_CODES）。
// 時刻はコマ番号で受け取り、frameToUs でコマの格子に乗せる。新しいクリップの ID は newClipId（関数）で受け取る。
import { createProjectHistory, EditError, frameToUs } from '../edit-core/index.js';
import { ORIGINAL_AUDIO_TRACK_ID } from '../project/index.js';
import { changeFades, NEW_BGM, planBgmMove, planBgmTrim, roomForBgm, silentPart } from './bgm-plan.js';
import { mainVideoTrack } from '../playback/from-project.js';
import { clipAt, cutFrames, frameCountFor } from './frames.js';
import { projectUses } from './stored-media.js';
import { newTextStyle, newTextTime, planTextMove, planTextTrim, textProblem, NEW_TEXT } from './text-plan.js';
import { planTrim } from './trim-plan.js';

/** この画面だけの「できない理由」。 */
export const EDITOR_CODES = Object.freeze(['NO_CLIPS', 'NO_SELECTION', 'NO_CLIP_AT_PLAYHEAD', 'REORDER_NEEDS_RIPPLE', 'NO_NEIGHBOR', 'TRIM_LIMIT', 'NO_TEXT_SELECTION', 'TEXT_EMPTY', 'TEXT_TOO_LONG', 'TEXT_GLYPH_MISSING', 'TEXT_OVERLAP', 'TEXT_TRIM_LIMIT', 'AUDIO_INFO_MISSING', 'NO_BGM_SELECTION', 'BGM_NO_ROOM', 'BGM_TRIM_LIMIT']);

/** 数える操作の種類（記録に使う）。 */
export const OPERATIONS = Object.freeze(['split', 'delete', 'trim', 'movePrev', 'moveNext', 'undo', 'redo', 'append', 'textAdd', 'textEdit', 'textMove', 'textTrim', 'textDelete', 'bgmAdd', 'bgmEdit', 'bgmMove', 'bgmTrim', 'bgmDelete', 'videoSound']);

/**
 * @typedef {{ok: true, kind: string, frame: number, removedTexts?: number} | {ok: false, kind: string, code: string}} OpResult frame: 命令のあとの再生ヘッド。removedTexts: 場面の操作で、場面と一緒に消えた文字の数（あるときだけ）
 */

/**
 * @param {{project: any, newClipId: () => string, getRipple: () => boolean, sourceEndUsOf?: (assetId: string) => number|undefined, historyLimit?: number}} o
 *   project: 素材を並べ終えた編集データ（履歴の出発点）。getRipple: 「自動で詰める」の今の値（端末ごとの設定。編集データには入れない）。
 */
export function createEditorSession(o) {
  const history = createProjectHistory(o.project, o.historyLimit === undefined ? {} : { limit: o.historyLimit });
  /** 元に戻す・やり直すで戻りうる編集データ（履歴の件数にそろえる。中身は履歴と同じもの） @type {{past: any[], future: any[]}} */
  const reach = { past: [], future: [] };
  /** @type {string|null} */
  let selectedId = null;
  /** 選んでいる文字（クリップと文字は、どちらか一方だけ選べる） @type {string|null} */
  let selectedTextId = null;
  /** 選んでいる BGM（クリップ・文字・BGM は、どれか 1 つだけ選べる） @type {string|null} */
  let selectedBgmId = null;
  /** @type {Record<string, number>} */
  const done = Object.fromEntries(OPERATIONS.map(k => [k, 0]));
  /** @type {Record<string, number>} できなかった理由の code → 回数 */
  const refused = {};
  /** @type {any} */
  let cachedFor = null;
  /** @type {{clips: any[], rate: {num: number, den: number}, durationUs: number, frameCount: number, cuts: number[], texts: any[], bgms: any[], videoSound: {trackId: string, gain: number, muted: boolean}, size: {width: number, height: number}}} */
  let cache = /** @type {any} */ (null);

  function view() {
    const p = history.project;
    if (cachedFor !== p) {
      const seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
      const clips = /** @type {any} */ (mainVideoTrack(seq)).clips.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs);
      const durationUs = clips.reduce((/** @type {number} */ m, /** @type {any} */ c) => Math.max(m, c.timelineEndUs), 0);
      const frameCount = frameCountFor(durationUs, seq.frameRate);
      // 文字は、時刻の順に 1 列にする（どのトラックか・重なりの段を添える。中身は編集データのもの）
      const texts = (seq.textTracks || []).flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ clip) => ({ id: clip.id, trackId: t.id, zOrder: t.zOrder, timelineStartUs: clip.timelineStartUs, timelineEndUs: clip.timelineEndUs, clip })))
        .sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs || a.zOrder - b.zOrder);
      // BGM（動画の音ではない音）。帯に見せる終わり（shownEndUs）は、動画の終わりまで。sourceEndUs は元の音の長さ
      const bgms = seq.audioTracks.flatMap((/** @type {any} */ t) => t.clips.filter((/** @type {any} */ c) => c.linkedGroupId === undefined).map((/** @type {any} */ clip) => ({
        id: clip.id, timelineStartUs: clip.timelineStartUs, timelineEndUs: clip.timelineEndUs, sourceInUs: clip.sourceInUs, sourceOutUs: clip.sourceOutUs, clip, silent: silentPart(clip, durationUs),
        sourceEndUs: p.assets.find((/** @type {any} */ a) => a.id === clip.assetId).audioStreams.find((/** @type {any} */ s) => s.streamId === clip.streamId).durationUs
      }))).sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs);
      const own = seq.audioTracks.find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined)) || seq.audioTracks.find((/** @type {any} */ t) => t.id === ORIGINAL_AUDIO_TRACK_ID);
      const videoSound = own ? { trackId: own.id, gain: own.gain, muted: own.muted } : { trackId: ORIGINAL_AUDIO_TRACK_ID, gain: 1, muted: false };
      cache = { clips, rate: seq.frameRate, durationUs, frameCount, cuts: cutFrames(clips, seq.frameRate, frameCount), texts, bgms, videoSound, size: { width: seq.width, height: seq.height } };
      cachedFor = p;
    }
    return cache;
  }
  const policy = () => (o.getRipple() ? 'ripple' : 'keep');
  const selectedText = () => view().texts.find(t => t.id === selectedTextId) || null;
  const selectedBgm = () => view().bgms.find(b => b.id === selectedBgmId) || null;
  const selected = () => view().clips.find(c => c.id === selectedId) || null;
  /** @param {number} frame */
  const clampFrame = frame => Math.max(0, Math.min(view().frameCount - 1, Math.round(frame)));

  /** 命令を実行し、失敗の code を数える。 @param {string} kind @param {number} frame @param {() => void} fn @returns {OpResult} */
  function run(kind, frame, fn) {
    const before = history.project, textsBefore = view().texts;
    try { fn(); } catch (e) {
      const code = e instanceof EditError ? e.code : (e && typeof e === 'object' && typeof /** @type {any} */ (e).editorCode === 'string' ? /** @type {any} */ (e).editorCode : null);
      if (code === null) throw e; // 知らない例外は隠さない
      refused[code] = (refused[code] || 0) + 1;
      return { ok: false, kind, code };
    }
    done[kind]++;
    if (kind === 'undo') { reach.past.pop(); reach.future.push(before); } else { reach.past.push(before); if (kind === 'redo') reach.future.pop(); else reach.future = []; }
    reach.past.splice(0, reach.past.length - history.undoCount); // 上限を超えて履歴から落ちた分
    if (selectedId !== null && !selected()) selectedId = null;
    if (selectedTextId !== null && !selectedText()) selectedTextId = null;
    if (selectedBgmId !== null && !selectedBgm()) selectedBgmId = null;
    const now = new Set(view().texts.map(t => t.id)), gone = ['undo', 'redo', 'textDelete'].includes(kind) ? 0 : textsBefore.filter(t => !now.has(t.id)).length;
    if (gone) return { ok: true, kind, frame: clampFrame(frame), removedTexts: gone };
    return { ok: true, kind, frame: clampFrame(frame) };
  }
  /** @param {string} code */
  const refuse = code => { throw { editorCode: code }; };

  /** 分割できない理由（できるなら null）。 @param {number} frame */
  function splitProblem(frame) {
    const v = view();
    if (!v.clips.length) return 'NO_CLIPS';
    const at = frameToUs(clampFrame(frame), v.rate);
    const c = clipAt(v.clips, at);
    if (!c) return 'NO_CLIP_AT_PLAYHEAD';
    return at === c.timelineStartUs ? 'ZERO_LENGTH' : null;
  }
  /** 並べ替えできない理由。 @param {-1|1} dir */
  function moveProblem(dir) {
    const v = view();
    if (!v.clips.length) return 'NO_CLIPS';
    const i = v.clips.findIndex(c => c.id === selectedId);
    if (i < 0) return 'NO_SELECTION';
    if (!o.getRipple()) return 'REORDER_NEEDS_RIPPLE';
    return i + dir < 0 || i + dir >= v.clips.length ? 'NO_NEIGHBOR' : null;
  }
  const deleteProblem = () => (!view().clips.length ? 'NO_CLIPS' : selected() ? null : 'NO_SELECTION');

  /** @param {-1|1} dir @param {number} frame */
  const move = (dir, frame) => run(dir < 0 ? 'movePrev' : 'moveNext', frame, () => {
    const p = moveProblem(dir);
    if (p) refuse(p);
    const order = view().clips.map(c => c.id);
    const i = order.indexOf(/** @type {string} */ (selectedId));
    [order[i], order[i + dir]] = [order[i + dir], order[i]];
    history.apply('reorderClips', { order });
  });

  /** @param {{clipId: string, edge: 'start'|'end', frames: number}} t */
  const plan = t => {
    const v = view(), c = v.clips.find(x => x.id === t.clipId);
    if (!c) throw new EditError('CLIP_NOT_FOUND', 'クリップが無い');
    const asset = history.project.assets.find((/** @type {any} */ a) => a.id === c.assetId);
    const end = (o.sourceEndUsOf && o.sourceEndUsOf(c.assetId)) ?? asset.videoStreams.find((/** @type {any} */ s) => s.streamId === c.streamId).durationUs;
    return planTrim({ clips: v.clips, clipId: t.clipId, edge: t.edge, frames: t.frames, gapPolicy: policy(), frameRate: v.rate, sourceEndUs: end });
  };

  /** 選んでいる文字に命令を出す。重なりは、文字の言葉で断る。 @param {'textEdit'|'textMove'|'textTrim'|'textDelete'} kind @param {number} frame @param {(t: any) => void} fn */
  const onText = (kind, frame, fn) => run(kind, frame, () => {
    const t = selectedText();
    if (!t) return refuse('NO_TEXT_SELECTION');
    try { fn(t); } catch (e) { if (e instanceof EditError && e.code === 'OVERLAP') refuse('TEXT_OVERLAP'); throw e; }
  });
  /** ドラッグの種類 → 計算。 @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t */
  function planText(t) {
    const v = view(), base = { texts: v.texts, clipId: t.clipId, frames: t.frames, rate: v.rate, durationUs: v.durationUs };
    return t.part === 'body' ? planTextMove(base) : planTextTrim({ ...base, edge: t.part });
  }

  /** 選んでいる BGM に命令を出す。 @param {'bgmEdit'|'bgmMove'|'bgmTrim'|'bgmDelete'} kind @param {number} frame @param {(b: any) => void} fn */
  const onBgm = (kind, frame, fn) => run(kind, frame, () => { const b = selectedBgm(); if (!b) return refuse('NO_BGM_SELECTION'); fn(b); });
  /** ドラッグの種類 → 計算。 @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t */
  function planBgm(t) {
    const v = view(), base = { items: v.bgms, clipId: t.clipId, frames: t.frames, rate: v.rate, durationUs: v.durationUs };
    return t.part === 'body' ? planBgmMove(base) : planBgmTrim({ ...base, edge: t.part });
  }
  /** 番号 1 の編集データなら、番号 2 へ移すための音の情報を付ける。 @param {Record<string, any[]>|null} audioStreamsByAsset */
  function migrationOf(audioStreamsByAsset) {
    if (history.project.schemaVersion !== 1) return {};
    if (!audioStreamsByAsset) refuse('AUDIO_INFO_MISSING');
    return { migration: { audioStreamsByAsset } };
  }
  const bgmProblem = () => { const v = view(); return !v.clips.length ? 'NO_CLIPS' : roomForBgm(v.bgms, v.durationUs) ? null : 'BGM_NO_ROOM'; };

  return {
    get project() { return history.project; },
    get clips() { return view().clips; },
    get frameRate() { return view().rate; },
    get durationUs() { return view().durationUs; },
    get frameCount() { return view().frameCount; },
    get cuts() { return view().cuts; },
    get selectedId() { return selectedId; },
    get undoCount() { return history.undoCount; },
    get texts() { return view().texts; },
    get size() { return view().size; },
    get selectedTextId() { return selectedTextId; },
    get bgms() { return view().bgms; },
    get selectedBgmId() { return selectedBgmId; },
    /** 動画の音の音量・消音（動画全体で 1 つ）。 */
    get videoSound() { return view().videoSound; },
    selected, selectedText, selectedBgm,
    clampFrame,
    /** @param {string|null} id */
    select(id) { selectedId = id !== null && view().clips.some(c => c.id === id) ? id : null; selectedTextId = null; selectedBgmId = null; return selectedId; },
    /** @param {string|null} id */
    selectText(id) { selectedTextId = id !== null && view().texts.some(t => t.id === id) ? id : null; selectedId = null; selectedBgmId = null; return selectedTextId; },
    /** @param {string|null} id */
    selectBgm(id) { selectedBgmId = id !== null && view().bgms.some(b => b.id === id) ? id : null; selectedId = null; selectedTextId = null; return selectedBgmId; },
    /** 帯のタップ: そのクリップを選ぶ。選んでいるクリップ・空いた所なら外す。 @param {string|null} id */
    tap(id) { return this.select(id === selectedId ? null : id); },

    /** この動画を、今の編集か、元に戻す・やり直すで戻りうる編集で使っているか。 @param {{size: number, sha256: string}} entry */
    usesMedia: entry => [history.project, ...reach.past, ...reach.future].some(p => projectUses(p, entry)),

    /** 今できること。null ならできる、文字列ならできない理由の code。 @param {number} frame */
    problems: frame => ({
      textAdd: view().clips.length ? null : 'NO_CLIPS',
      bgmAdd: bgmProblem(),
      play: view().clips.length ? null : 'NO_CLIPS',
      split: splitProblem(frame), delete: deleteProblem(), movePrev: moveProblem(-1), moveNext: moveProblem(1),
      undo: history.canUndo() ? null : 'NOTHING_TO_UNDO', redo: history.canRedo() ? null : 'NOTHING_TO_REDO'
    }),

    /** 再生ヘッドのコマで分割し、右側を選ぶ。 @param {number} frame */
    split: frame => run('split', frame, () => {
      const p = splitProblem(frame);
      if (p) refuse(p);
      const v = view(), atUs = frameToUs(clampFrame(frame), v.rate);
      const r = history.apply('splitClip', { clipId: /** @type {any} */ (clipAt(v.clips, atUs)).id, atUs, newClipId: o.newClipId() });
      selectedId = r.rightClipId; selectedTextId = null; selectedBgmId = null;
    }),
    /** @param {number} frame */
    deleteSelected: frame => run('delete', frame, () => {
      const p = deleteProblem();
      if (p) refuse(p);
      history.apply('deleteClips', { clipIds: [selectedId], gapPolicy: policy() });
    }),
    /** ドラッグ中の計算だけ（編集データは変えない）。 @param {{clipId: string, edge: 'start'|'end', frames: number}} t */
    planTrim: t => ({ ...plan(t), gapPolicy: policy() }),
    /** 長さ調整（指を離したときに 1 回）。 @param {{clipId: string, edge: 'start'|'end', frames: number}} t @param {number} frame */
    trim: (t, frame) => run('trim', frame, () => {
      const r = plan(t);
      if (r.deltaUs === 0) refuse(r.limit ? 'TRIM_LIMIT' : 'NO_CHANGE');
      history.apply('trimClipEdge', { clipId: t.clipId, edge: t.edge, deltaUs: r.deltaUs, gapPolicy: policy() });
    }),
    /** @param {number} frame */
    movePrev: frame => move(-1, frame),
    /** @param {number} frame */
    moveNext: frame => move(1, frame),
    /**
     * 再生ヘッドの所に文字を足して選ぶ。編集データが番号 1 なら、ここで番号 2 に移る。
     * @param {number} frame @param {Record<string, any[]>|null} audioStreamsByAsset 動画の音の情報（番号 1 のときに要る。materials.audioInfoFor）
     */
    textAdd: (frame, audioStreamsByAsset) => run('textAdd', frame, () => {
      const v = view(), first = history.project.schemaVersion === 1;
      if (!v.clips.length) refuse('NO_CLIPS');
      if (first && !audioStreamsByAsset) refuse('AUDIO_INFO_MISSING');
      const r = history.apply('addTextClip', { clipId: o.newClipId(), ...newTextTime(clampFrame(frame), v.rate, v.durationUs), text: NEW_TEXT, style: newTextStyle(v.size), ...(first ? { migration: { audioStreamsByAsset } } : {}) });
      selectedTextId = r.clipId; selectedId = null; selectedBgmId = null;
    }),
    /** 選んでいる文字の文・見た目・位置を変える。 @param {{text?: string, style?: any, transform?: any}} change @param {number} frame */
    textEdit: (change, frame) => onText('textEdit', frame, t => {
      const p = change.text === undefined ? null : textProblem(change.text);
      if (p) refuse(p.code);
      history.apply('setTextClip', { clipId: t.id, ...change });
    }),
    planText,
    /** 選んでいる文字だけを差し替えた、画面の見本（再生リストの textTracks の形）。編集データは変えない。 @param {any} change 文・見た目・位置 */
    previewTracks(change) {
      const id = selectedTextId, p = history.project, seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
      return (seq.textTracks || []).filter((/** @type {any} */ t) => t.clips.length > 0).map((/** @type {any} */ t) => ({ zOrder: t.zOrder, enabled: true, clips: t.clips.map((/** @type {any} */ c) => (c.id === id ? { ...c, ...change } : c)) }));
    },
    /** 帯で動かした（指を離したときに 1 回）。 @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t @param {number} frame */
    textDrag: (t, frame) => onText(t.part === 'body' ? 'textMove' : 'textTrim', frame, () => {
      const r = planText(t);
      if (r.deltaUs === 0) refuse(r.limited ? 'TEXT_TRIM_LIMIT' : 'NO_CHANGE');
      if (t.part === 'body') history.apply('moveItem', { clipId: t.clipId, startUs: r.startUs }); else history.apply('trimItemEdge', { clipId: t.clipId, edge: t.part, deltaUs: r.deltaUs });
    }),
    /** @param {number} frame */
    textDelete: frame => onText('textDelete', frame, t => { history.apply('deleteItems', { clipIds: [t.id] }); }),
    /**
     * BGM を足して選ぶ。動画の最初から（もう BGM があれば、いちばん前の空きに）置く。
     * @param {any} asset 音の素材（materials.openAudio） @param {number} frame @param {Record<string, any[]>|null} audioStreamsByAsset 番号 1 のときに要る
     */
    bgmAdd: (asset, frame, audioStreamsByAsset) => run('bgmAdd', frame, () => {
      const p = bgmProblem(), v = view(), room = roomForBgm(v.bgms, v.durationUs);
      if (p || !room) return refuse(p || 'BGM_NO_ROOM');
      const sourceOutUs = Math.min(asset.audioStreams[0].durationUs, room.lenUs);
      const r = history.apply('addAudioClip', { asset, clipId: o.newClipId(), startUs: room.startUs, sourceInUs: 0, sourceOutUs, gain: NEW_BGM.gain, ...changeFades(NEW_BGM, { fadeOutUs: NEW_BGM.fadeOutUs }, sourceOutUs), followMode: 'fixed', ...migrationOf(audioStreamsByAsset) });
      selectedBgmId = r.clipId; selectedId = null; selectedTextId = null;
    }),
    /** 選んでいる BGM の音量・フェードを変える。 @param {{gain?: number, fadeInUs?: number, fadeOutUs?: number}} change @param {number} frame */
    bgmEdit: (change, frame) => onBgm('bgmEdit', frame, b => {
      const { gain, ...fades } = change;
      history.apply('setAudioClip', { clipId: b.id, ...(gain === undefined ? {} : { gain }), ...(Object.keys(fades).length ? changeFades(b.clip, fades, b.timelineEndUs - b.timelineStartUs) : {}) });
    }),
    planBgm,
    /** 帯で動かした（指を離したときに 1 回）。 @param {{clipId: string, part: 'start'|'end'|'body', frames: number}} t @param {number} frame */
    bgmDrag: (t, frame) => onBgm(t.part === 'body' ? 'bgmMove' : 'bgmTrim', frame, () => {
      const r = planBgm(t);
      if (r.deltaUs === 0) refuse(r.limited ? 'BGM_TRIM_LIMIT' : 'NO_CHANGE');
      if (t.part === 'body') history.apply('moveItem', { clipId: t.clipId, startUs: r.startUs }); else history.apply('trimItemEdge', { clipId: t.clipId, edge: t.part, deltaUs: r.deltaUs });
    }),
    /** 動画の終わりより後ろに出た BGM を、いちばん前の空きへ動かす（隣の BGM に重なるなら断る）。 @param {number} frame */
    bgmToStart: frame => onBgm('bgmMove', frame, b => {
      const v = view(), room = roomForBgm(v.bgms.filter(x => x.id !== b.id), v.durationUs), len = b.timelineEndUs - b.timelineStartUs;
      if (!room || room.lenUs < len) return refuse('BGM_NO_ROOM');
      history.apply('moveItem', { clipId: b.id, startUs: room.startUs });
    }),
    /** @param {number} frame */
    bgmDelete: frame => onBgm('bgmDelete', frame, b => { history.apply('deleteItems', { clipIds: [b.id] }); }),
    /** 動画の音の音量・消音（動画全体で 1 つ）。 @param {{gain?: number, muted?: boolean}} change @param {number} frame @param {Record<string, any[]>|null} audioStreamsByAsset 番号 1 のときに要る */
    setVideoSound: (change, frame, audioStreamsByAsset) => run('videoSound', frame, () => {
      const v = view().videoSound;
      if (!view().clips.length) refuse('NO_CLIPS');
      if ((change.gain ?? v.gain) === v.gain && (change.muted ?? v.muted) === v.muted) refuse('NO_CHANGE'); // 変わらないのに、番号だけを移さない
      history.apply('setAudioTrack', { trackId: v.trackId, ...change, ...migrationOf(audioStreamsByAsset) });
    }),
    /** 素材を末尾に足す（履歴に入る）。 @param {any} assetInput appendClip の入力（clipId を除く。番号 2 では audioStreams も） @param {number} frame */
    append: (assetInput, frame) => run('append', frame, () => { history.apply('appendClip', { ...assetInput, clipId: o.newClipId() }); }),
    /** @param {number} frame */
    undo: frame => run('undo', frame, () => { history.undo(); }),
    /** @param {number} frame */
    redo: frame => run('redo', frame, () => { history.redo(); }),
    /** この画面の外で断ったもの（例: 触っている間の操作）も、同じ数え方に入れる。 @param {string} code */
    countRefusal(code) { refused[code] = (refused[code] || 0) + 1; },
    counts: () => ({ operations: { ...done }, refusals: { ...refused } })
  };
}
