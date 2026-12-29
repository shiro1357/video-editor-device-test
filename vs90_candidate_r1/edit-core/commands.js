// 編集の命令。画面なしの純粋な関数。
// どの命令も、渡された編集データ（Project Model v1）を書き換えず、検査（validateProject）を通った新しい編集データ（深く freeze 済み）を返す。
// 検査に通らない結果は返さず、EditError（code つき）を投げる。成功したら revision を 1 つ上げる。
// 時刻はすべて整数マイクロ秒で受け取る（コマの格子への丸めは frame-grid.js の snapToFrame を呼び出し側が使う）。
// 速さは区間の長さの比（0.5・1・2・4 倍。project/speed.js）。速さを変える命令は番号 2 の側（edit-v2.js の setClipSpeed）にある。区間は半開区間 [start, end)。
// 範囲: active な Sequence の映像トラックの映像クリップだけ。音声・画像・複数トラックの編集は扱わない。
// 時刻・乱数・DOM・通信には触れない（新しい ID は呼び出し側が渡す）。

import { createSingleClipProject, ProjectError, validateProject, deepFreeze, speedOf, trimRanges } from '../project/index.js';
import { EditError } from './errors.js';

/** @typedef {'ripple'|'keep'} GapPolicy */

const GAP_POLICIES = ['ripple', 'keep'];

/** @param {string} code @param {string} msg @param {Record<string, unknown>} [d] */
const fail = (code, msg, d) => new EditError(code, msg, d);

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {unknown} v @param {string} name */
function requireInt(v, name) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw fail('INPUT_INVALID', name + ' は整数マイクロ秒（安全な整数）');
  return /** @type {number} */ (v);
}

/** @param {unknown} v @param {string} name */
function requireId(v, name) {
  if (typeof v !== 'string' || [...v].length < 1 || [...v].length > 256) throw fail('INPUT_INVALID', name + ' は 1〜256 文字の文字列');
  return /** @type {string} */ (v);
}

/** @param {unknown} v @param {GapPolicy[]} [allowed] @returns {GapPolicy} */
function gapPolicyOf(v, allowed = /** @type {GapPolicy[]} */ (GAP_POLICIES)) {
  if (v === undefined) return 'ripple';
  if (typeof v !== 'string' || !GAP_POLICIES.includes(v)) throw fail('INPUT_INVALID', "gapPolicy は 'ripple' か 'keep'");
  if (!allowed.includes(/** @type {GapPolicy} */ (v))) throw fail('GAP_POLICY_UNSUPPORTED', 'この命令では gapPolicy ' + v + ' は使えない');
  return /** @type {GapPolicy} */ (v);
}

/** 入力を検査し、変更できる写しと、active な Sequence を返す。 @param {unknown} project */
function open(project) {
  const v = validateProject(project);
  if (!v.valid) throw fail('PROJECT_INVALID', '渡された編集データが検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  const draft = JSON.parse(JSON.stringify(project));
  const seq = draft.sequences.find((/** @type {any} */ s) => s.id === draft.activeSequenceId);
  return { draft, seq, before: /** @type {any} */ (project) };
}

/** 映像トラックを探す（trackId なしなら最初のトラック）。 @param {any} seq @param {unknown} trackId */
function pickTrack(seq, trackId) {
  if (trackId === undefined) {
    if (!seq.videoTracks.length) throw fail('NO_VIDEO_TRACK', '映像トラックが無い');
    return seq.videoTracks[0];
  }
  const t = seq.videoTracks.find((/** @type {any} */ x) => x.id === trackId);
  if (!t) throw fail('TRACK_NOT_FOUND', '映像トラック ' + String(trackId) + ' が無い');
  return t;
}

/** クリップを探す（映像トラックの映像クリップだけ）。 @param {any} seq @param {unknown} clipId */
function findClip(seq, clipId) {
  const id = requireId(clipId, 'clipId');
  for (const track of seq.videoTracks) {
    const clip = track.clips.find((/** @type {any} */ c) => c.id === id);
    if (clip) {
      if (clip.kind !== 'video') throw fail('UNSUPPORTED_CLIP_KIND', 'クリップ ' + id + ' は ' + clip.kind + ' クリップ（映像クリップだけを編集できる）');
      return { track, clip };
    }
  }
  throw fail('CLIP_NOT_FOUND', 'クリップ ' + id + ' が無い');
}

/** Sequence 全体（映像・音声）で ID が使われているか。 @param {any} seq @param {string} id */
function clipIdInUse(seq, id) {
  return [...seq.videoTracks, ...seq.audioTracks].some((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.id === id));
}

/** @param {any} c */
const requireKnownSpeed = c => {
  if (!speedOf(c)) throw fail('UNSUPPORTED_SPEED', 'クリップ ' + c.id + ' の再生速度が 0.5・1・2・4 倍のどれでもない');
};

/** トラックのクリップを開始時刻順（同じなら ID 順）に並べ直す。 @param {any} track */
function sortClips(track) {
  track.clips.sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 同じトラックで重なっていれば OVERLAP。 @param {any} track */
function assertNoOverlap(track) {
  const cs = track.clips.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs || a.timelineEndUs - b.timelineEndUs);
  for (let i = 1; i < cs.length; i++) {
    if (cs[i].timelineStartUs < cs[i - 1].timelineEndUs) throw fail('OVERLAP', 'クリップ ' + cs[i - 1].id + ' と ' + cs[i].id + ' が重なる', { clipIds: [cs[i - 1].id, cs[i].id] });
  }
}

/** クリップのストリームの長さ（元の動画の範囲の上限）。 @param {any} draft @param {any} clip */
function streamDurationUs(draft, clip) {
  const a = draft.assets.find((/** @type {any} */ x) => x.id === clip.assetId);
  const s = a && a.videoStreams.find((/** @type {any} */ x) => x.streamId === clip.streamId);
  return s ? s.durationUs : 0;
}

/** revision を上げ、検査を通して freeze する。最後の砦（命令ごとの個別の検査が先に働く）。 @param {any} before @param {any} draft */
function finish(before, draft) {
  draft.revision = before.revision + 1;
  const v = validateProject(draft, { previousRevision: before.revision });
  if (!v.valid) throw fail('PROJECT_INVALID', '命令の結果が検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  return deepFreeze(draft);
}

/** @param {bigint} n @param {bigint} d d > 0。最も近い整数、同点は偶数側 */
function divRoundHalfEven(n, d) {
  let q = n / d;
  if (n < 0n && q * d !== n) q -= 1n; // 切り捨て（床）に揃える
  const r2 = (n - q * d) * 2n;
  if (r2 < d) return q;
  if (r2 > d) return q + 1n;
  return q % 2n === 0n ? q : q + 1n;
}

// ---------------------------------------------------------------- appendClip

/**
 * 素材を足して、トラックの末尾にクリップを置く（素材の全体: sourceIn 0 〜 使える終わり）。
 * 素材情報は createSingleClipProject と同じ（index・diagnostics・displayName・originalFileName・sizeBytes・storageRef・mediaIndexRef・mimeType・frameRate）。
 * 同じ assetId の素材が既にあれば、中身（指紋・ストリーム）が同じときに限り、素材は足さずクリップだけ足す。
 * @param {any} project
 * @param {Record<string, any> & {clipId: string, trackId?: string}} input
 * @returns {{project: any, clipId: string, assetId: string, startUs: number}}
 */
export function appendClip(project, input) {
  if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
  const { draft, seq, before } = open(project);
  const clipId = requireId(input.clipId, 'clipId');
  const track = pickTrack(seq, input.trackId);
  if (clipIdInUse(seq, clipId)) throw fail('DUPLICATE_ID', 'クリップ ID ' + clipId + ' は既に使われている');

  // 素材と最初のクリップは createSingleClipProject に作らせる（時刻表・向き・コマの速さの検査を同じにする）
  const { clipId: _c, trackId: _t, ...assetInput } = input;
  let made;
  try {
    made = createSingleClipProject(/** @type {any} */ ({ ...assetInput, ids: { projectId: 'edit-core-tmp', sequenceId: 'edit-core-tmp-seq', videoTrackId: 'edit-core-tmp-track', videoClipId: clipId } }));
  } catch (e) {
    if (e instanceof ProjectError) throw fail('INPUT_INVALID', '素材を編集データにできない: ' + e.message, { projectErrorCode: e.code });
    throw e;
  }
  const newAsset = made.project.assets[0];
  const proto = made.project.sequences[0].videoTracks[0].clips[0];

  const existing = draft.assets.find((/** @type {any} */ a) => a.id === newAsset.id);
  if (existing) {
    const same = JSON.stringify(existing.fingerprint) === JSON.stringify(newAsset.fingerprint) && existing.durationUs === newAsset.durationUs &&
      JSON.stringify(existing.videoStreams) === JSON.stringify(newAsset.videoStreams);
    if (!same) throw fail('ASSET_CONFLICT', '同じ assetId ' + newAsset.id + ' で、指紋・長さ・ストリームが違う素材が既にある');
  } else {
    draft.assets.push(JSON.parse(JSON.stringify(newAsset)));
  }

  const startUs = track.clips.reduce((/** @type {number} */ m, /** @type {any} */ c) => Math.max(m, c.timelineEndUs), 0);
  const dur = proto.timelineEndUs - proto.timelineStartUs;
  const clip = JSON.parse(JSON.stringify(proto));
  clip.timelineStartUs = startUs;
  clip.timelineEndUs = startUs + dur;
  track.clips.push(clip);
  sortClips(track);
  assertNoOverlap(track);
  return { project: finish(before, draft), clipId, assetId: newAsset.id, startUs };
}

// ---------------------------------------------------------------- splitClip

/**
 * 分割: 再生位置 atUs（タイムラインの時刻）でクリップを 2 つにする（Project Model v1 §6.1）。
 * 元の時刻を有理数で 1 回だけ計算し、最も近い整数（同点は偶数側）に丸め、左の sourceOut と右の sourceIn に同じ値を使う。
 * 長さ 0 になる分割（atUs がクリップの始まり・終わりちょうど、または元の時刻が端と同じ）は ZERO_LENGTH。
 * @param {any} project
 * @param {{clipId: string, atUs: number, newClipId: string}} input
 * @returns {{project: any, leftClipId: string, rightClipId: string, sourceBoundaryUs: number}}
 */
export function splitClip(project, input) {
  if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
  const { draft, seq, before } = open(project);
  const at = requireInt(input.atUs, 'atUs');
  const newClipId = requireId(input.newClipId, 'newClipId');
  const { track, clip } = findClip(seq, input.clipId);
  if (clipIdInUse(seq, newClipId)) throw fail('DUPLICATE_ID', 'クリップ ID ' + newClipId + ' は既に使われている');
  const ts = clip.timelineStartUs, te = clip.timelineEndUs;
  if (at < ts || at > te) throw fail('SPLIT_OUT_OF_RANGE', '分割の位置 ' + at + ' がクリップの区間 [' + ts + ', ' + te + ') の外', { atUs: at, timelineStartUs: ts, timelineEndUs: te });
  if (at === ts || at === te) throw fail('ZERO_LENGTH', '分割するとクリップの長さが 0 になる（位置がクリップの端）', { atUs: at });

  const D = BigInt(te - ts), si = BigInt(clip.sourceInUs), so = BigInt(clip.sourceOutUs);
  const sm = Number(divRoundHalfEven(si * D + BigInt(at - ts) * (so - si), D));
  if (sm <= clip.sourceInUs || sm >= clip.sourceOutUs) throw fail('ZERO_LENGTH', '分割すると元の動画の範囲の長さが 0 になる', { atUs: at, sourceBoundaryUs: sm });

  const right = JSON.parse(JSON.stringify(clip));
  right.id = newClipId;
  right.timelineStartUs = at;
  right.sourceInUs = sm;
  clip.timelineEndUs = at;
  clip.sourceOutUs = sm;
  track.clips.push(right);
  sortClips(track);
  return { project: finish(before, draft), leftClipId: clip.id, rightClipId: newClipId, sourceBoundaryUs: sm };
}

// ---------------------------------------------------------------- deleteClips

/**
 * 削除。gapPolicy 'ripple'（既定）: 同じトラックで、消したクリップより後ろのクリップを、消した長さの分だけ前へ詰める。'keep': 隙間を残す。
 * 素材（assets）は消さない（使われなくなっても残す）。
 * @param {any} project
 * @param {{clipIds: string[], gapPolicy?: GapPolicy}} input
 * @returns {{project: any, deletedClipIds: string[]}}
 */
export function deleteClips(project, input) {
  if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
  const { draft, seq, before } = open(project);
  const policy = gapPolicyOf(input.gapPolicy);
  if (!Array.isArray(input.clipIds) || input.clipIds.length < 1) throw fail('INPUT_INVALID', 'clipIds は 1 つ以上の配列');
  const ids = input.clipIds.map((/** @type {unknown} */ x) => requireId(x, 'clipIds の要素'));
  if (new Set(ids).size !== ids.length) throw fail('INPUT_INVALID', 'clipIds に同じ ID が複数ある');
  /** @type {Set<any>} */
  const touched = new Set();
  for (const id of ids) touched.add(findClip(seq, id).track);
  for (const track of touched) {
    const gone = track.clips.filter((/** @type {any} */ c) => ids.includes(c.id));
    const kept = track.clips.filter((/** @type {any} */ c) => !ids.includes(c.id));
    if (policy === 'ripple') {
      for (const c of kept) {
        const shift = gone.filter((/** @type {any} */ g) => g.timelineStartUs < c.timelineStartUs).reduce((/** @type {number} */ s, /** @type {any} */ g) => s + (g.timelineEndUs - g.timelineStartUs), 0);
        c.timelineStartUs -= shift;
        c.timelineEndUs -= shift;
      }
    }
    track.clips = kept;
    sortClips(track);
    assertNoOverlap(track);
  }
  return { project: finish(before, draft), deletedClipIds: ids };
}

// ---------------------------------------------------------------- trimClipEdge

/**
 * 長さ調整（トリミング）。edge の端を deltaUs（符号つき整数µs。正は時間の後ろ向き）だけ動かす。元の動画の範囲 [0, ストリームの長さ] の外には出せない。
 * - 'ripple'（既定）: クリップの開始位置は動かさず、長さだけが変わる。後ろのクリップは長さの変化分だけ動く。
 *     start を +d: 元の動画の頭が d 削れ、長さ −d。end を +d: 長さ +d。
 * - 'keep': 動かした端がその場所で動く（start を +d なら開始位置も +d。反対の端は動かない）。後ろのクリップは動かさず、重なればエラー。
 * @param {any} project
 * @param {{clipId: string, edge: 'start'|'end', deltaUs: number, gapPolicy?: GapPolicy}} input
 * @param {{anySpeed?: boolean}} [options] anySpeed: 4 つの値でない速さも、今の長さの比のまま調整する（番号 5 の命令だけが渡す）
 * @returns {{project: any, clipId: string, timelineStartUs: number, timelineEndUs: number, sourceInUs: number, sourceOutUs: number}}
 */
export function trimClipEdge(project, input, options = {}) {
  if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
  const { draft, seq, before } = open(project);
  const policy = gapPolicyOf(input.gapPolicy);
  if (input.edge !== 'start' && input.edge !== 'end') throw fail('INPUT_INVALID', "edge は 'start' か 'end'");
  const d = requireInt(input.deltaUs, 'deltaUs');
  if (d === 0) throw fail('NO_CHANGE', 'deltaUs が 0（変化なし）');
  const { track, clip } = findClip(seq, input.clipId);
  if (!options.anySpeed) requireKnownSpeed(clip);
  const oldStart = clip.timelineStartUs, oldEnd = clip.timelineEndUs;
  const oldDur = oldEnd - oldStart;

  const { timelineStartUs: ts, timelineEndUs: te, sourceInUs: si, sourceOutUs: so } = trimRanges(clip, input.edge, d, policy);
  if (te - ts <= 0 || so - si <= 0) throw fail('ZERO_LENGTH', '長さが 0 以下になる', { timelineStartUs: ts, timelineEndUs: te });
  if (si < 0 || so > streamDurationUs(draft, clip)) throw fail('SOURCE_OUT_OF_RANGE', '元の動画の範囲 [0, ' + streamDurationUs(draft, clip) + '] の外に出る', { sourceInUs: si, sourceOutUs: so });
  if (ts < 0) throw fail('NEGATIVE_TIME', 'タイムラインの時刻が 0 未満になる', { timelineStartUs: ts });
  if (!Number.isSafeInteger(te)) throw fail('INPUT_INVALID', '時刻が安全な整数の範囲を超える');

  if (policy === 'ripple') {
    const shift = (te - ts) - oldDur;
    for (const c of track.clips) if (c !== clip && c.timelineStartUs >= oldEnd) { c.timelineStartUs += shift; c.timelineEndUs += shift; }
  }
  clip.timelineStartUs = ts; clip.timelineEndUs = te; clip.sourceInUs = si; clip.sourceOutUs = so;
  sortClips(track);
  assertNoOverlap(track);
  return { project: finish(before, draft), clipId: clip.id, timelineStartUs: ts, timelineEndUs: te, sourceInUs: si, sourceOutUs: so };
}

// ---------------------------------------------------------------- moveClip

/**
 * 移動: クリップの開始位置を startUs にする（長さと元の動画の範囲はそのまま）。他のクリップは動かさない。同じトラックで重なるならエラー（OVERLAP）。
 * 元にあった場所は空いたままになる（gapPolicy の影響を受けない。詰めて並べ直したいときは reorderClips）。
 * @param {any} project
 * @param {{clipId: string, startUs: number}} input
 * @returns {{project: any, clipId: string, timelineStartUs: number, timelineEndUs: number}}
 */
export function moveClip(project, input) {
  if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
  const { draft, seq, before } = open(project);
  const start = requireInt(input.startUs, 'startUs');
  const { track, clip } = findClip(seq, input.clipId);
  if (start < 0) throw fail('NEGATIVE_TIME', '開始位置が 0 未満', { startUs: start });
  if (start === clip.timelineStartUs) throw fail('NO_CHANGE', '開始位置が今と同じ');
  const dur = clip.timelineEndUs - clip.timelineStartUs;
  if (!Number.isSafeInteger(start + dur)) throw fail('INPUT_INVALID', '時刻が安全な整数の範囲を超える');
  clip.timelineStartUs = start;
  clip.timelineEndUs = start + dur;
  sortClips(track);
  assertNoOverlap(track);
  return { project: finish(before, draft), clipId: clip.id, timelineStartUs: start, timelineEndUs: start + dur };
}

// ---------------------------------------------------------------- reorderClips

/**
 * 並べ替え（gapPolicy 'ripple' 用）: トラックの全クリップの ID を order の順に、時刻 0 から隙間なく詰めて並べ直す。
 * order はトラックのクリップの ID をちょうど 1 回ずつ含む必要がある。長さと元の動画の範囲は変えない。
 * @param {any} project
 * @param {{order: string[], trackId?: string, gapPolicy?: GapPolicy}} input
 * @returns {{project: any, trackId: string, order: string[]}}
 */
export function reorderClips(project, input) {
  if (!isObj(input)) throw fail('INPUT_INVALID', '入力がない');
  const { draft, seq, before } = open(project);
  gapPolicyOf(input.gapPolicy, ['ripple']);
  const track = pickTrack(seq, input.trackId);
  if (!Array.isArray(input.order)) throw fail('INPUT_INVALID', 'order は ID の配列');
  const order = input.order.map((/** @type {unknown} */ x) => requireId(x, 'order の要素'));
  const have = track.clips.map((/** @type {any} */ c) => c.id).sort();
  if (order.length !== have.length || order.slice().sort().some((/** @type {string} */ x, /** @type {number} */ i) => x !== have[i])) {
    throw fail('REORDER_MISMATCH', 'order がトラックのクリップの ID と一致しない（過不足・重複がある）', { expected: have });
  }
  /** @type {Map<string, any>} */
  const byId = new Map(track.clips.map((/** @type {any} */ c) => [c.id, c]));
  let t = 0;
  let changed = false;
  for (const id of order) {
    const c = byId.get(id);
    const dur = c.timelineEndUs - c.timelineStartUs;
    if (c.timelineStartUs !== t) changed = true;
    c.timelineStartUs = t;
    c.timelineEndUs = t + dur;
    t += dur;
  }
  if (!changed) throw fail('NO_CHANGE', '並びも位置も今と同じ');
  sortClips(track);
  assertNoOverlap(track);
  return { project: finish(before, draft), trackId: track.id, order };
}

/** 命令の表（history.apply が名前で呼ぶ）。 */
export const COMMANDS = Object.freeze({ appendClip, splitClip, deleteClips, trimClipEdge, moveClip, reorderClips });
