// 映像プレビューの操作: 1つの HTMLVideoElement で、最初のコマの表示・シーク・音なし再生・停止・片付けを行う。
// - 時刻を進めるのは video 要素。画面に出たコマは requestVideoFrameCallback（rVFC）の mediaTime で受け取る。
// - 「頼んだコマ」と「実際に出たコマ」を区別して記録する。currentTime の設定や seeked だけで正しいコマが出たとは判断しない。
// - video 要素・時計・URL の関数・ページの表示状態は外から渡す（Node のテストでは偽物を使う）。
// - シークは同時に1つだけ。シーク中の新しい依頼は最新の1つだけを待たせ、途中のものは捨てる（superseded）。
// - 自動でやり直さない（時間切れ・1つ前のコマ・中断のどれでも）。

import {
  LOAD_TIMEOUT_MS, SEEK_TIMEOUT_MS, SETTLE_MS, PAUSE_SETTLE_MS, INITIAL_FRAME_WAIT_MS, PLAY_START_TIMEOUT_MS
} from './constants.js';
import { classifyMatch } from './frame-timeline.js';

/**
 * @typedef {import('./frame-timeline.js').ResolvedTarget} ResolvedTarget
 * @typedef {import('./frame-timeline.js').MediaTimeMatch} MediaTimeMatch
 * @typedef {import('./frame-timeline.js').FrameClassification} FrameClassification
 * @typedef {{
 *   seq: number, receivedAtMs: number, mediaTimeSec: number, presentedFrames: number|null,
 *   match: MediaTimeMatch
 * }} FrameNotice  rVFC で受け取った1回の通知
 * @typedef {'presented'|'skipped'|'timeout'|'interrupted'|'superseded'|'cancelled'|'no-rvfc'|'error'} SeekOutcome
 *   presented: seeked と新しいコマの通知がそろった。skipped: 実際に出たと確認済みのコマと同じなのでシークしなかった。
 *   timeout: 5秒で確認できなかった（判定できない）。interrupted: 待っている間にページが隠れた（中断）。
 *   superseded: 始まる前に新しい依頼に置き換えられた。cancelled: 片付けで取り消された。
 *   no-rvfc: rVFC が無いブラウザー（判定できない）。error: video 要素のエラー。
 * @typedef {{
 *   kind: 'seek'|'initial'|'play-start'|'play-end',
 *   requestId: number,
 *   outcome: SeekOutcome,
 *   classification: FrameClassification|null,
 *   requestedProjectTimeUs: number,
 *   clamped: ResolvedTarget['clamped'],
 *   frameIndex: number,
 *   frameProjectTimeUs: number,
 *   mappedSourceTimeUs: number,
 *   expectedSourceFrameIndex: number,
 *   expectedSourcePtsUs: number,
 *   videoTargetTimeSec: number|null,
 *   mediaTimeSec: number|null,
 *   matchedSourceFrameIndex: number|null,
 *   matchedFrameIndex: number|null,
 *   nearestSourceFrameIndex: number|null,
 *   nearestPtsUs: number|null,
 *   diffUs: number|null,
 *   toleranceUs: number|null,
 *   presentedFrames: number|null,
 *   elapsedMs: number,
 *   seekedSeen: boolean,
 *   seekedAtMs: number|null,
 *   firstFrameAtMs: number|null,
 *   candidates: number,
 *   staleIgnored: number,
 *   notNewIgnored: number,
 *   skipped: boolean,
 *   interrupted: boolean,
 *   note?: string,
 *   loadError?: {mediaErrorCode: number|null}
 * }} SeekResult
 * @typedef {{
 *   playId: number, startFrameIndex: number|null, endFrameIndex: number|null,
 *   framesReceived: number, framesMatched: number, framesSkipped: number, unmatched: number,
 *   durationMs: number, stopReason: string, reachedEnd: boolean
 * }} PlayRecord
 * @typedef {{
 *   phase: 'loading'|'ready'|'failed'|'disposed',
 *   activity: 'idle'|'seeking'|'starting'|'playing'|'stopping',
 *   positionFrameIndex: number,
 *   targetFrameIndex: number,
 *   presentedFrameIndex: number|null,
 *   confirmedFrameIndex: number|null,
 *   lastMediaTimeSec: number|null,
 *   rvfcSupported: boolean,
 *   pendingRequest: boolean,
 *   ended: boolean
 * }} PreviewState
 * @typedef {{type: string, [k: string]: any}} PreviewEvent
 * @typedef {{isHidden: () => boolean, subscribe: (fn: () => void) => () => void}} VisibilitySource
 */

/** @param {unknown} e */
const errName = e => (e && typeof e === 'object' && 'name' in e ? String(/** @type {any} */ (e).name) : 'Error');

/**
 * @param {{
 *   video: any,
 *   timeline: ReturnType<typeof import('./frame-timeline.js').createFrameTimeline>,
 *   resources: import('./resources.js').ResourceScope,
 *   visibility?: VisibilitySource,
 *   onEvent?: (ev: PreviewEvent) => void,
 *   timing?: Partial<{loadTimeoutMs: number, seekTimeoutMs: number, settleMs: number, pauseSettleMs: number, initialFrameWaitMs: number, playStartTimeoutMs: number}>
 * }} deps
 */
export function createPreviewController(deps) {
  const { video, timeline } = deps;
  const R = deps.resources.scope();
  const T = Object.assign({
    loadTimeoutMs: LOAD_TIMEOUT_MS, seekTimeoutMs: SEEK_TIMEOUT_MS, settleMs: SETTLE_MS, pauseSettleMs: PAUSE_SETTLE_MS,
    initialFrameWaitMs: INITIAL_FRAME_WAIT_MS, playStartTimeoutMs: PLAY_START_TIMEOUT_MS
  }, deps.timing || {});
  const emit = (/** @type {PreviewEvent} */ ev) => { if (deps.onEvent) { try { deps.onEvent(ev); } catch (_) { /* 表示側の失敗で止めない */ } } };
  const rvfcSupported = typeof video.requestVideoFrameCallback === 'function';

  /** @type {PreviewState['phase']} */
  let phase = 'loading';
  /** @type {PreviewState['activity']} */
  let activity = 'idle';
  let disposed = false;
  let requestSeq = 0, noticeSeq = 0, playSeq = 0;
  let positionFrameIndex = 0;
  /** @type {number|null} 実際に出たと確認できたコマ（時刻表の番号）。シーク・再生を始めたら null に戻す */
  let confirmedSourceIndex = null;
  /** @type {FrameNotice|null} */
  let confirmedNotice = null;
  /** @type {FrameNotice|null} 最後に受け取った通知 */
  let lastNotice = null;
  let ended = false;
  /** @type {null | ((n: FrameNotice) => void)} 通知の行き先（シーク中・再生中） */
  let frameSink = null;
  /** @type {Seek|null} */
  let active = null;
  /** @type {Req|null} */
  let pending = null;
  /** @type {Promise<any>|null} 停止の後始末中 */
  let stopping = null;
  /** @type {PlaySession|null} */
  let play = null;

  /**
   * @typedef {{id: number, projectTimeUs: number, frameIndex?: number, kind: SeekResult['kind'], resolve: (r: SeekResult) => void, promise: Promise<SeekResult>}} Req
   * @typedef {{req: Req, target: ResolvedTarget, finish: (outcome: SeekOutcome, note?: string) => void}} Seek
   * @typedef {{id: number, startedAtMs: number, startFrameIndex: number, lastSourceIndex: number|null, framesReceived: number, framesMatched: number, framesSkipped: number, unmatched: number, offs?: Array<() => void>}} PlaySession
   */

  // ---- 動画を開いている間ずっと rVFC を登録しておく（presentedFrames で新しいコマを見分けるため） ----
  const armFrame = () => { if (!disposed && rvfcSupported) R.requestVideoFrame(video, onFrame); };
  /** @param {number} _now @param {any} md */
  function onFrame(_now, md) {
    if (disposed) return;
    armFrame();
    const mt = md && typeof md.mediaTime === 'number' ? md.mediaTime : null;
    if (mt === null) return;
    /** @type {FrameNotice} */
    const n = {
      seq: ++noticeSeq, receivedAtMs: R.now(), mediaTimeSec: mt,
      presentedFrames: md && typeof md.presentedFrames === 'number' ? md.presentedFrames : null,
      match: timeline.matchMediaTime(mt)
    };
    lastNotice = n;
    if (frameSink) frameSink(n);
    else if (activity === 'idle' && phase === 'ready') {
      // シーク・再生をしていないときに届いた通知は、いま出ているコマとして扱う
      setConfirmed(n);
    }
    emit({ type: 'frame', notice: n });
  }
  armFrame();

  /** @param {FrameNotice|null} n */
  function setConfirmed(n) {
    if (n && n.match.matchedIndex !== null) { confirmedSourceIndex = n.match.matchedIndex; confirmedNotice = n; }
    else { confirmedSourceIndex = null; confirmedNotice = null; }
  }

  // ---- ページの表示状態・エラー ----
  if (deps.visibility) {
    const vis = deps.visibility;
    R.adopt(vis.subscribe(() => { if (vis.isHidden()) onHidden(); }));
  }
  /** 読み込み完了から最初のコマを待っている間だけ、待ちを終わらせる関数（その間の error を見落とさないため） */
  /** @type {null | ((code: number|null) => void)} */
  let firstFrameErrorHook = null;
  R.listen(video, 'error', () => {
    if (disposed) return;
    if (phase === 'loading') {
      // 読み込み中のエラーは waitLoaded が返す。読み込み完了後、最初のコマを待つ間のエラーは showFirstFrame へ渡す
      if (firstFrameErrorHook) firstFrameErrorHook(video.error && typeof video.error.code === 'number' ? video.error.code : null);
      return;
    }
    const code = video.error && typeof video.error.code === 'number' ? video.error.code : null;
    phase = 'failed';
    if (active) active.finish('error', 'video の error イベント');
    emit({ type: 'fatal', code: 'MEDIA_ERROR', mediaErrorCode: code });
  });

  function onHidden() {
    if (disposed) return;
    // 待っている依頼を先に中断する（今のシークを終えたときに、次の依頼が始まらないように）
    if (pending) { const p = pending; pending = null; p.resolve(emptyResult(p, 'interrupted', 'ページが隠れた（始まる前）')); }
    if (active) active.finish('interrupted', 'ページが隠れた');
    if (play && (activity === 'playing' || activity === 'starting')) void stopPlayback('hidden');
    emit({ type: 'hidden' });
  }

  // ---- 読み込み（loadeddata を待つ。15秒で時間切れ・error で失敗。自動でやり直さない） ----
  /** @returns {Promise<{ok: true} | {ok: false, code: 'LOAD_TIMEOUT'|'MEDIA_ERROR'|'CLOSED', mediaErrorCode?: number|null}>} */
  function waitLoaded() {
    return new Promise(resolve => {
      if (disposed) { resolve({ ok: false, code: 'CLOSED' }); return; }
      if (video.readyState >= 2) { resolve({ ok: true }); return; }
      /** @type {Array<() => void>} */
      const offs = [];
      let done = false;
      const fin = (/** @type {any} */ r) => { if (done) return; done = true; for (const o of offs) o(); R.clearTimeout(tm); closeWaiters.delete(onClose); resolve(r); };
      const onClose = () => fin({ ok: false, code: 'CLOSED' });
      offs.push(R.listen(video, 'loadeddata', () => fin({ ok: true })));
      offs.push(R.listen(video, 'error', () => fin({ ok: false, code: 'MEDIA_ERROR', mediaErrorCode: video.error && typeof video.error.code === 'number' ? video.error.code : null })));
      const tm = R.setTimeout(() => fin({ ok: false, code: 'LOAD_TIMEOUT' }), T.loadTimeoutMs);
      closeWaiters.add(onClose);
    });
  }
  /** @type {Set<() => void>} 片付けのときに待ちを終わらせる関数 */
  const closeWaiters = new Set();
  /** 片付けられたらすぐ終わる sleep。 @param {number} ms @returns {Promise<void>} */
  const sleep = ms => new Promise(resolve => {
    const w = () => { R.clearTimeout(id); closeWaiters.delete(w); resolve(); };
    const id = R.setTimeout(() => { closeWaiters.delete(w); resolve(); }, ms);
    closeWaiters.add(w);
  });

  /**
   * 読み込み後、最初のコマ（コマ 0）を表示する。少し待って通知が来なければ、コマ 0 へシークする（自動再生はしない）。
   * @returns {Promise<SeekResult>}
   */
  async function showFirstFrame() {
    const req = makeReq(0, 'initial');
    /** @type {{mediaErrorCode: number|null}|null} */
    let loadError = video.error ? { mediaErrorCode: typeof video.error.code === 'number' ? video.error.code : null } : null;
    if (!loadError && !lastNotice && rvfcSupported) {
      // 通知を待つ間（最大 initialFrameWaitMs）も error を監視する。起きたら待ちをやめて読み込みの失敗として返す
      await new Promise(resolve => {
        const w = () => { R.clearTimeout(id); closeWaiters.delete(w); firstFrameErrorHook = null; resolve(undefined); };
        const id = R.setTimeout(w, T.initialFrameWaitMs);
        closeWaiters.add(w);
        firstFrameErrorHook = code => { loadError = { mediaErrorCode: code }; w(); };
      });
      if (disposed) { req.resolve(emptyResult(req, 'cancelled')); return req.promise; }
      if (!loadError && video.error) loadError = { mediaErrorCode: typeof video.error.code === 'number' ? video.error.code : null };
    }
    if (loadError) {
      // 読み込みの失敗として扱う（呼び出し側が理由を表示して片付ける）。自動でやり直さない。シークもしない
      phase = 'failed';
      req.resolve(Object.assign(emptyResult(req, 'error', 'video の error イベント（最初のコマを待つ間）'), { loadError }));
      return req.promise;
    }
    phase = 'ready';
    const target = timeline.resolve(0);
    if (lastNotice && lastNotice.match.matchedIndex === target.sourceFrameIndex) {
      // 読み込みで出たコマ 0 の通知を確認できた。シークしない
      setConfirmed(lastNotice);
      req.resolve(resultFromNotice(req, target, lastNotice, 'skipped', { note: '読み込み直後にコマ 0 の通知を受け取った' }));
      emitResult(req.promise);
      return req.promise;
    }
    startSeek(req, target, { ignoreSkip: true });
    emitResult(req.promise);
    return req.promise;
  }
  /** @param {Promise<SeekResult>} p */
  const emitResult = p => { void p.then(r => emit({ type: 'seek-result', result: r })); };

  // ---- シーク ----
  /** @param {number} projectTimeUs @param {SeekResult['kind']} kind @returns {Req} */
  function makeReq(projectTimeUs, kind) {
    /** @type {(r: SeekResult) => void} */
    let resolve = () => {};
    const promise = new Promise(r => { resolve = r; });
    let settled = false;
    return { id: ++requestSeq, projectTimeUs, kind, promise: /** @type {Promise<SeekResult>} */ (promise), resolve: r => { if (settled) return; settled = true; resolve(r); } };
  }

  /**
   * 外からのシーク依頼（プロジェクトの時刻・整数マイクロ秒）。結果はこの依頼だけのもの（新しい依頼の結果と混ぜない）。
   * @param {number} projectTimeUs
   * @returns {Promise<SeekResult>}
   */
  function seekToProjectTime(projectTimeUs) {
    const resolved = timeline.resolve(projectTimeUs); // 整数でなければここで投げる
    const req = makeReq(projectTimeUs, 'seek');
    req.frameIndex = resolved.frameIndex; // 待っている間の「最新の依頼のコマ」（範囲外は直した後のコマ）
    emitResult(req.promise);
    if (disposed || phase === 'failed') { req.resolve(emptyResult(req, 'cancelled')); return req.promise; }
    if (pending) { const old = pending; old.resolve(emptyResult(old, 'superseded', '新しい依頼に置き換えられた')); }
    pending = req;
    if (play && (activity === 'playing' || activity === 'starting')) void stopPlayback('seek'); // 再生中: 止めてからシークし、止めたままにする
    else pump();
    emitState();
    return req.promise;
  }

  /**
   * Sequence のコマ番号でシークする（決まった場所の確認・前後1コマ用）。
   * @param {number} frameIndex
   */
  function seekToFrame(frameIndex) { return seekToProjectTime(timeline.frameIndexToProjectTimeUs(frameIndex)); }

  function pump() {
    if (disposed || active || stopping || phase !== 'ready' || activity !== 'idle' || !pending) return;
    const req = pending; pending = null;
    startSeek(req, timeline.resolve(req.projectTimeUs), {});
  }

  /**
   * @param {Req} req @param {ResolvedTarget} target @param {{ignoreSkip?: boolean}} opts
   */
  function startSeek(req, target, opts) {
    const t0 = R.now();
    positionFrameIndex = target.frameIndex;
    ended = false;
    // 実際に出たと確認できたコマが、頼まれたコマと同じならシークしない（同じ場所へのシークでは rVFC が来ないため）
    if (!opts.ignoreSkip && confirmedSourceIndex !== null && confirmedNotice && confirmedSourceIndex === target.sourceFrameIndex) {
      req.resolve(resultFromNotice(req, target, confirmedNotice, 'skipped', { note: '確認済みのコマと同じためシークを省略', elapsedMs: 0 }));
      void req.promise.then(() => { emitState(); pump(); });
      return;
    }
    activity = 'seeking';
    const preSeekSourceIndex = confirmedSourceIndex !== null ? confirmedSourceIndex : (lastNotice ? lastNotice.match.matchedIndex : null);
    const baselinePF = lastNotice ? lastNotice.presentedFrames : null;
    setConfirmed(null);
    let seeked = false, finished = false;
    /** @type {number|null} */ let seekedAtMs = null;
    /** @type {FrameNotice|null} */ let first = null;
    /** @type {FrameNotice|null} */ let last = null;
    let candidates = 0, staleIgnored = 0, notNewIgnored = 0;
    /** @type {any} */ let settleTimer = null;
    /** @type {Array<() => void>} */
    const offs = [];

    /** @param {SeekOutcome} outcome @param {string} [note] */
    const finish = (outcome, note) => {
      if (finished) return;
      finished = true;
      for (const o of offs) o();
      R.clearTimeout(timeoutTimer);
      if (settleTimer !== null) R.clearTimeout(settleTimer);
      if (frameSink === sink) frameSink = null;
      if (active === seekObj) active = null;
      if (activity === 'seeking') activity = 'idle';
      const elapsedMs = R.now() - t0;
      const extra = { seekedSeen: seeked, seekedAtMs, firstFrameAtMs: first ? first.receivedAtMs - t0 : null, candidates, staleIgnored, notNewIgnored, elapsedMs, note };
      /** @type {SeekResult} */
      let r;
      if (outcome === 'presented' && last) {
        r = resultFromNotice(req, target, last, 'presented', extra);
        setConfirmed(last);
      } else {
        r = Object.assign(emptyResult(req, outcome, note, target), extra);
        if (outcome === 'timeout' || outcome === 'no-rvfc') r.classification = 'undetermined';
        if (last) Object.assign(r, noticeFields(last)); // 参考: 最後に受け取った通知（結果の分類には使わない）
        setConfirmed(null);
      }
      r.videoTargetTimeSec = target.videoTargetTimeSec;
      req.resolve(r);
      emitState();
      pump();
    };
    const seekObj = { req, target, finish };
    active = seekObj;

    const settle = () => {
      if (finished || settleTimer !== null || !seeked) return;
      if (rvfcSupported && !last) return;
      settleTimer = R.setTimeout(() => {
        settleTimer = null;
        if (!rvfcSupported) finish('no-rvfc', 'rVFC が無いブラウザー');
        else finish('presented');
      }, T.settleMs);
    };
    /** @param {FrameNotice} n */
    const sink = n => {
      if (finished) return;
      const isNew = baselinePF !== null && n.presentedFrames !== null ? n.presentedFrames > baselinePF : true;
      if (!isNew) { notNewIgnored++; return; }
      // seeked より前に届いた、シーク前と同じコマで目標ではない通知は、遅れて届いた古い通知かもしれないので結果にしない
      if (!seeked && preSeekSourceIndex !== null && n.match.matchedIndex === preSeekSourceIndex && n.match.matchedIndex !== target.sourceFrameIndex) { staleIgnored++; return; }
      candidates++;
      if (!first) first = n;
      last = n;
      settle();
    };
    frameSink = sink;
    offs.push(R.listen(video, 'seeked', () => { if (!seeked) { seeked = true; seekedAtMs = R.now() - t0; } settle(); }));
    const timeoutTimer = R.setTimeout(() => finish('timeout', !seeked ? 'seeked が来なかった' : !last ? (staleIgnored ? '古いコマの通知だけ' : '新しいコマの通知が来なかった') : '確認できなかった'), T.seekTimeoutMs);
    emitState();
    try { video.currentTime = target.videoTargetTimeSec; }
    catch (e) { finish('error', 'currentTime を設定できなかった: ' + errName(e)); }
  }

  /** @param {FrameNotice} n */
  function noticeFields(n) {
    const m = n.match;
    return {
      mediaTimeSec: n.mediaTimeSec,
      matchedSourceFrameIndex: m.matchedIndex,
      matchedFrameIndex: m.matchedIndex === null ? null : timeline.sourceIndexToFrameIndex(m.matchedIndex),
      nearestSourceFrameIndex: m.nearestIndex,
      nearestPtsUs: m.nearestPtsUs,
      diffUs: m.diffUs,
      toleranceUs: m.toleranceUs,
      presentedFrames: n.presentedFrames
    };
  }

  /**
   * @param {Req} req @param {ResolvedTarget} target @param {FrameNotice} n @param {SeekOutcome} outcome @param {Record<string, any>} extra
   * @returns {SeekResult}
   */
  function resultFromNotice(req, target, n, outcome, extra) {
    const base = emptyResult(req, outcome, extra.note, target);
    return Object.assign(base, noticeFields(n), {
      classification: classifyMatch(n.match, target.sourceFrameIndex),
      videoTargetTimeSec: outcome === 'skipped' ? null : target.videoTargetTimeSec,
      skipped: outcome === 'skipped'
    }, extra, { note: extra.note });
  }

  /**
   * 結果の空の形（コマの通知なし）。
   * @param {Req} req @param {SeekOutcome} outcome @param {string} [note] @param {ResolvedTarget} [target]
   * @returns {SeekResult}
   */
  function emptyResult(req, outcome, note, target) {
    let t = target;
    if (!t) { try { t = timeline.resolve(req.projectTimeUs); } catch (_) { t = undefined; } }
    return {
      kind: req.kind, requestId: req.id, outcome, classification: null,
      requestedProjectTimeUs: req.projectTimeUs,
      clamped: t ? t.clamped : null,
      frameIndex: t ? t.frameIndex : -1,
      frameProjectTimeUs: t ? t.frameProjectTimeUs : -1,
      mappedSourceTimeUs: t ? t.mappedSourceTimeUs : -1,
      expectedSourceFrameIndex: t ? t.sourceFrameIndex : -1,
      expectedSourcePtsUs: t ? t.sourceFrameStartUs : -1,
      videoTargetTimeSec: null,
      mediaTimeSec: null, matchedSourceFrameIndex: null, matchedFrameIndex: null, nearestSourceFrameIndex: null, nearestPtsUs: null,
      diffUs: null, toleranceUs: null, presentedFrames: null,
      elapsedMs: 0, seekedSeen: false, seekedAtMs: null, firstFrameAtMs: null, candidates: 0, staleIgnored: 0, notNewIgnored: 0,
      skipped: false, interrupted: outcome === 'interrupted',
      ...(note ? { note } : {})
    };
  }

  // ---- 再生と停止 ----
  /**
   * 今の位置から音なしで再生する。最後のコマにいるときは先頭に戻ってから再生する。
   * @returns {Promise<{started: boolean, reason?: string, error?: string, startSeek?: SeekResult}>}
   */
  async function playFromCurrent() {
    if (disposed || phase !== 'ready') return { started: false, reason: 'not-ready' };
    if (activity === 'playing' || activity === 'starting') return { started: false, reason: 'already-playing' };
    if (activity !== 'idle' || active || pending || stopping) return { started: false, reason: 'busy' };
    /** @type {SeekResult|undefined} */
    let startSeek;
    if (ended || positionFrameIndex >= timeline.lastFrameIndex) {
      startSeek = await seekToFrame(0);
      if (disposed) return { started: false, reason: 'closed' };
      if (startSeek.outcome !== 'presented' && startSeek.outcome !== 'skipped') return { started: false, reason: 'start-seek-failed', startSeek };
      if (activity !== 'idle' || active || pending || stopping) return { started: false, reason: 'busy', startSeek };
    }
    ended = false;
    video.muted = true;
    activity = 'starting';
    setConfirmed(null);
    const session = /** @type {PlaySession} */ ({ id: ++playSeq, startedAtMs: R.now(), startFrameIndex: positionFrameIndex, lastSourceIndex: null, framesReceived: 0, framesMatched: 0, framesSkipped: 0, unmatched: 0 });
    play = session;
    frameSink = n => onPlayFrame(session, n);
    const offs = [
      R.listen(video, 'timeupdate', () => checkEndByTime(session)),
      R.listen(video, 'ended', () => { if (play === session) void stopPlayback('end'); }),
      R.listen(video, 'pause', () => { if (play === session && activity === 'playing') void stopPlayback('external-pause'); })
    ];
    session.offs = offs;
    emitState();
    /** @type {Promise<any>} */
    let pr;
    try { pr = Promise.resolve(video.play()); } catch (e) { pr = Promise.reject(e); }
    /** @type {any} */
    let tm = null;
    /** @type {() => void} */
    let onClose = () => {};
    /** @type {{ok: boolean, error?: string}} */
    const outcome = await new Promise(resolve => {
      onClose = () => resolve({ ok: false, error: 'closed' });
      closeWaiters.add(onClose);
      tm = R.setTimeout(() => resolve({ ok: false, error: 'TimeoutError' }), T.playStartTimeoutMs);
      pr.then(() => resolve({ ok: true }), e => resolve({ ok: false, error: errName(e) }));
    });
    closeWaiters.delete(onClose);
    R.clearTimeout(tm);
    if (disposed) return { started: false, reason: 'closed' };
    if (play !== session || activity === 'stopping') return { started: false, reason: 'stopped-before-start', ...(startSeek ? { startSeek } : {}) };
    if (!outcome.ok) {
      // 拒否（NotAllowedError）・中断（AbortError）・時間切れ: 止めて、最後に実際に出たコマに合わせる
      await stopPlayback('play-failed:' + outcome.error);
      return { started: false, reason: 'play-rejected', error: outcome.error, ...(startSeek ? { startSeek } : {}) };
    }
    if (activity === 'starting') activity = 'playing';
    emitState();
    return { started: true, ...(startSeek ? { startSeek } : {}) };
  }

  /** @param {PlaySession} s @param {FrameNotice} n */
  function onPlayFrame(s, n) {
    if (play !== s) return;
    s.framesReceived++;
    const j = n.match.matchedIndex;
    if (j === null) { s.unmatched++; return; }
    if (s.lastSourceIndex !== null && j > s.lastSourceIndex + 1) s.framesSkipped += j - s.lastSourceIndex - 1;
    s.lastSourceIndex = j;
    s.framesMatched++;
    positionFrameIndex = timeline.sourceIndexToFrameIndex(j);
    emit({ type: 'position', frameIndex: positionFrameIndex, sourceFrameIndex: j, mediaTimeSec: n.mediaTimeSec, playing: true });
    if (positionFrameIndex >= timeline.lastFrameIndex) void stopPlayback('end'); // クリップの終わり（最後のコマが出た）
  }

  /** ended だけに頼らない: currentTime がクリップの終わりを過ぎたら止める。 @param {PlaySession} s */
  function checkEndByTime(s) {
    if (play !== s) return;
    const ct = Number(video.currentTime);
    if (Number.isFinite(ct) && ct * 1e6 >= timeline.durationUs) void stopPlayback('end');
  }

  /**
   * 停止: pause し、80 ms 待ってから、最後に実際に出たコマの位置に合わせる。
   * @param {string} reason
   * @returns {Promise<PlayRecord|null>}
   */
  function stopPlayback(reason) {
    if (stopping) return stopping;
    const s = play;
    if (!s) return Promise.resolve(null);
    activity = 'stopping';
    try { video.pause(); } catch (_) { /* 続ける */ }
    const stoppedAtMs = R.now();
    stopping = (async () => {
      await sleep(T.pauseSettleMs);
      if (s.offs) for (const o of s.offs) o();
      if (frameSink && play === s) frameSink = null;
      // 80 ms の間に届いた通知も数に入れた後で、最後に実際に出たコマに合わせる
      play = null;
      if (disposed) return null;
      activity = 'idle';
      const lastIdx = s.lastSourceIndex;
      const n = lastNotice;
      if (n && n.match.matchedIndex !== null) {
        setConfirmed(n);
        positionFrameIndex = timeline.sourceIndexToFrameIndex(n.match.matchedIndex);
      } else if (lastIdx !== null) {
        positionFrameIndex = timeline.sourceIndexToFrameIndex(lastIdx);
      }
      const reachedEnd = reason === 'end';
      /** @type {PlayRecord} */
      const rec = {
        playId: s.id, startFrameIndex: s.startFrameIndex, endFrameIndex: positionFrameIndex,
        framesReceived: s.framesReceived, framesMatched: s.framesMatched, framesSkipped: s.framesSkipped, unmatched: s.unmatched,
        durationMs: stoppedAtMs - s.startedAtMs, stopReason: reason, reachedEnd
      };
      emit({ type: 'play-record', record: rec });
      stopping = null;
      if (reachedEnd) {
        ended = true;
        // 最後のコマが出ていなければ（コマが飛んだ等）、最後のコマを表示しておく
        if (positionFrameIndex < timeline.lastFrameIndex && !pending) {
          positionFrameIndex = timeline.lastFrameIndex;
          const req = makeReq(timeline.frameIndexToProjectTimeUs(timeline.lastFrameIndex), 'play-end');
          emitResult(req.promise);
          startSeek(req, timeline.resolve(req.projectTimeUs), {});
          await req.promise;
          ended = true;
        }
      }
      emitState();
      pump();
      return rec;
    })();
    emitState();
    return stopping;
  }

  /** 外からの停止。 */
  async function pause() {
    if (play) return stopPlayback('user');
    if (stopping) return stopping;
    return null;
  }

  // ---- 片付け（controller の分。src の取り外し・Object URL の解放・空に戻ったかの確認は host が行う） ----
  function dispose() {
    if (disposed) return;
    disposed = true;
    phase = 'disposed';
    for (const w of [...closeWaiters]) w();
    closeWaiters.clear();
    if (active) active.finish('cancelled', '片付け');
    if (pending) { const p = pending; pending = null; p.resolve(emptyResult(p, 'cancelled', '片付け')); }
    if (play) { play = null; }
    frameSink = null;
    activity = 'idle';
    try { video.pause(); } catch (_) { /* 続ける */ }
    R.releaseAll();
  }

  function getState() {
    return /** @type {PreviewState} */ ({
      phase, activity, positionFrameIndex,
      // 次の前後1コマの基準: 待っている依頼があればそのコマ、なければ今の位置（連打で押した分を数えるため）
      targetFrameIndex: pending && typeof pending.frameIndex === 'number' ? pending.frameIndex : positionFrameIndex,
      presentedFrameIndex: lastNotice && lastNotice.match.matchedIndex !== null ? timeline.sourceIndexToFrameIndex(lastNotice.match.matchedIndex) : null,
      confirmedFrameIndex: confirmedSourceIndex === null ? null : timeline.sourceIndexToFrameIndex(confirmedSourceIndex),
      lastMediaTimeSec: lastNotice ? lastNotice.mediaTimeSec : null,
      rvfcSupported, pendingRequest: !!pending, ended
    });
  }
  function emitState() { emit({ type: 'state', state: getState() }); }

  return {
    timeline,
    waitLoaded,
    showFirstFrame,
    seekToProjectTime,
    seekToFrame,
    play: playFromCurrent,
    pause,
    dispose,
    getState,
    /** ページが隠れたときの処理（visibility を渡さない場合に外から呼ぶ）。 */
    notifyHidden: onHidden,
    /** @param {string} code */
    markFailed(code) { phase = 'failed'; emit({ type: 'fatal', code }); }
  };
}
