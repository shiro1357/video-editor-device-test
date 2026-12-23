// 編集の操作（分割・削除・長さ調整・並べ替え・元に戻す・やり直す・追加）と、選択・再生ヘッドの決まり。DOM・再生・タイムラインに触らない。
// 編集データの変更は、必ず edit-core の履歴（createHistory）を通す。できないときは例外を出さず { ok: false, code } を返す（code は EditError の code と、下の EDITOR_CODES）。
// 時刻はコマ番号で受け取り、frameToUs でコマの格子に乗せる。新しいクリップの ID は newClipId（関数）で受け取る。
import { createHistory, EditError, frameToUs } from '../edit-core/index.js';
import { clipAt, cutFrames, frameCountFor } from './frames.js';
import { projectUses } from './stored-media.js';
import { planTrim } from './trim-plan.js';

/** この画面だけの「できない理由」。 */
export const EDITOR_CODES = Object.freeze(['NO_CLIPS', 'NO_SELECTION', 'NO_CLIP_AT_PLAYHEAD', 'REORDER_NEEDS_RIPPLE', 'NO_NEIGHBOR', 'TRIM_LIMIT']);

/** 数える操作の種類（記録に使う）。 */
export const OPERATIONS = Object.freeze(['split', 'delete', 'trim', 'movePrev', 'moveNext', 'undo', 'redo', 'append']);

/**
 * @typedef {{ok: true, kind: string, frame: number} | {ok: false, kind: string, code: string}} OpResult frame: 命令のあとの再生ヘッド
 */

/**
 * @param {{project: any, newClipId: () => string, getRipple: () => boolean, sourceEndUsOf?: (assetId: string) => number|undefined, historyLimit?: number}} o
 *   project: 素材を並べ終えた編集データ（履歴の出発点）。getRipple: 「自動で詰める」の今の値（端末ごとの設定。編集データには入れない）。
 */
export function createEditorSession(o) {
  const history = createHistory(o.project, o.historyLimit === undefined ? {} : { limit: o.historyLimit });
  /** 元に戻す・やり直すで戻りうる編集データ（履歴の件数にそろえる。中身は履歴と同じもの） @type {{past: any[], future: any[]}} */
  const reach = { past: [], future: [] };
  /** @type {string|null} */
  let selectedId = null;
  /** @type {Record<string, number>} */
  const done = Object.fromEntries(OPERATIONS.map(k => [k, 0]));
  /** @type {Record<string, number>} できなかった理由の code → 回数 */
  const refused = {};
  /** @type {any} */
  let cachedFor = null;
  /** @type {{clips: any[], rate: {num: number, den: number}, durationUs: number, frameCount: number, cuts: number[]}} */
  let cache = /** @type {any} */ (null);

  function view() {
    const p = history.project;
    if (cachedFor !== p) {
      const seq = p.sequences.find((/** @type {any} */ s) => s.id === p.activeSequenceId);
      const clips = seq.videoTracks[0].clips.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs);
      const durationUs = clips.reduce((/** @type {number} */ m, /** @type {any} */ c) => Math.max(m, c.timelineEndUs), 0);
      const frameCount = frameCountFor(durationUs, seq.frameRate);
      cache = { clips, rate: seq.frameRate, durationUs, frameCount, cuts: cutFrames(clips, seq.frameRate, frameCount) };
      cachedFor = p;
    }
    return cache;
  }
  const policy = () => (o.getRipple() ? 'ripple' : 'keep');
  const selected = () => view().clips.find(c => c.id === selectedId) || null;
  /** @param {number} frame */
  const clampFrame = frame => Math.max(0, Math.min(view().frameCount - 1, Math.round(frame)));

  /** 命令を実行し、失敗の code を数える。 @param {string} kind @param {number} frame @param {() => void} fn @returns {OpResult} */
  function run(kind, frame, fn) {
    const before = history.project;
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

  return {
    get project() { return history.project; },
    get clips() { return view().clips; },
    get frameRate() { return view().rate; },
    get durationUs() { return view().durationUs; },
    get frameCount() { return view().frameCount; },
    get cuts() { return view().cuts; },
    get selectedId() { return selectedId; },
    get undoCount() { return history.undoCount; },
    selected,
    clampFrame,
    /** @param {string|null} id */
    select(id) { selectedId = id !== null && view().clips.some(c => c.id === id) ? id : null; return selectedId; },
    /** 帯のタップ: そのクリップを選ぶ。選んでいるクリップ・空いた所なら外す。 @param {string|null} id */
    tap(id) { return this.select(id === selectedId ? null : id); },

    /** この動画を、今の編集か、元に戻す・やり直すで戻りうる編集で使っているか。 @param {{size: number, sha256: string}} entry */
    usesMedia: entry => [history.project, ...reach.past, ...reach.future].some(p => projectUses(p, entry)),

    /** 今できること。null ならできる、文字列ならできない理由の code。 @param {number} frame */
    problems: frame => ({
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
      selectedId = r.rightClipId;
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
    /** 素材を末尾に足す（履歴に入る）。 @param {any} assetInput appendClip の入力（clipId を除く） @param {number} frame */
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
