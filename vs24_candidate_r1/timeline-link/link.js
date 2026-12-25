// タイムライン（timelineApi）と映像プレビュー（VS-01c の controller）をつなぐ。
// - タイムライン → 映像: onFrame のコマを controller.timeline.frameIndexToProjectTimeUs で projectTimeUs にし、controller.seekToProjectTime に渡す。
//   最新の依頼だけを残すのは controller の決まり（古い依頼は superseded）。再生中の「止めてからシーク」も controller が行う。
//   時刻の対応はここで計算しない（app/render-plan の関数を使う VS-01c の timeline に任せる）。
// - 映像 → タイムライン: 再生中の position イベントと、再生が止まったあとの位置を timelineApi.setFrame で反映する。触っている間は反映しない。
// - 「タイムラインのコマ」と「実際に画面に出たコマ（matchedFrameIndex）」を区別して記録し、止まったときに一致しているかを数える。
// - 時計・タイマー・イベントは resources（app/preview/resources.js）を通す。DOM を使わない（Node の偽物でテストできる）。
// - 動画の中身・ファイル名・パスは扱わない。

import { SEEK_TIMEOUT_MS } from '../preview/constants.js';

/** 停止時の一致の分類。 */
export const SETTLE_RESULTS = Object.freeze(['exact', 'previous', 'next', 'other', 'undetermined']);
const CLASS_KEYS = ['exact', 'previous', 'next', 'other', 'out-of-tolerance', 'undetermined'];
const OUTCOME_KEYS = ['presented', 'skipped', 'timeout', 'interrupted', 'superseded', 'cancelled', 'no-rvfc', 'error'];

/** 停止時の確認で、最後の依頼の結果を待つ上限（ms）。controller のシーク時間切れ（5 秒）より少し長くする。 */
export const SETTLE_WAIT_MS = SEEK_TIMEOUT_MS + 2000;

const zeroCounts = (/** @type {string[]} */ keys) => Object.fromEntries(keys.map(k => [k, 0]));
const round3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;

/**
 * @typedef {{
 *   timelineApi: {setListener: (l: any) => void, setFrame: (k: number) => boolean, getFrame: () => number, isInteracting: () => boolean},
 *   getController: () => (null | undefined | any),
 *   resources: import('../preview/resources.js').ResourceScope,
 *   recordLog?: {add: (entry: Record<string, unknown>) => void},
 *   onChange?: (state: LinkState) => void,
 *   timing?: {settleWaitMs?: number}
 * }} LinkDeps
 * @typedef {{
 *   timelineFrame: number|null, requestedFrame: number|null, presentedFrame: number|null,
 *   classification: string|null, outcome: string|null, omitted: boolean,
 *   status: 'idle'|'seeking'|'waiting-settle'|'playing'|'disposed',
 *   lastSettle: null|{timelineFrame: number, presentedFrame: number|null, result: string, omitted: boolean},
 *   stats: ReturnType<typeof newStats>
 * }} LinkState
 */

function newStats() {
  return {
    /** タイムラインの操作（onFrame）からの依頼数 */
    requests: 0,
    /** 停止したとき、そのコマへの依頼がまだ無かったので出した確認用の依頼数（触って再生を止めた後など） */
    syncRequests: 0,
    /** 新しい依頼に置き換えられた数（1 件ずつは記録しない） */
    superseded: 0,
    /** 表示できた数（presented と skipped の合計） */
    presented: 0,
    /** うち、シークを省略した数 */
    skipped: 0,
    /** 時間切れ（controller のシーク 5 秒）の数 */
    timeouts: 0,
    /** 新しい依頼が出たあとに終わった古い依頼の結果の数（画面の「実際に出たコマ」は更新しない） */
    staleResults: 0,
    /** 動画が開いていないときの操作の数 */
    ignoredNoVideo: 0,
    classes: zeroCounts(CLASS_KEYS),
    outcomes: zeroCounts(OUTCOME_KEYS),
    settle: { total: 0, exact: 0, previous: 0, next: 0, other: 0, undetermined: 0, omitted: 0, aborted: 0, waitTimeouts: 0 },
    follow: { followed: 0, rejected: 0, skippedTouching: 0, touchStops: 0, reflectedAfterStop: 0 },
    /** 片付けで取り消した（結果を待っていた）依頼の数 */
    cancelledOnDispose: 0
  };
}

/**
 * @param {LinkDeps} deps
 */
export function createTimelineLink(deps) {
  const { timelineApi, getController, recordLog, onChange } = deps;
  const settleWaitMs = (deps.timing && typeof deps.timing.settleWaitMs === 'number') ? deps.timing.settleWaitMs : SETTLE_WAIT_MS;
  const R = deps.resources.scope();
  const stats = newStats();
  /** 作った時点のタイムラインのコマ（取れなければ null） */
  function initialFrame() { try { const k = timelineApi.getFrame(); return typeof k === 'number' ? k : null; } catch (_) { return null; } }

  let disposed = false;
  let seq = 0;
  /** @typedef {{token: number, frame: number, projectTimeUs: number, source: string, result: any, invalidated: boolean, sync: boolean}} Track */
  /** @type {Track|null} 最後に出した依頼 */
  let latest = null;
  /** @type {Set<Track>} 結果をまだ受け取っていない依頼 */
  const open = new Set();
  /** @type {null | {track: Track, frame: number, timer: {cancel: () => void}}} */
  let settleWait = null;
  let afterPlay = false;
  let touchPaused = false;
  let playing = false;
  /** @type {LinkState['lastSettle']} */
  let lastSettle = null;
  const view = { timelineFrame: /** @type {number|null} */ (initialFrame()), requestedFrame: /** @type {number|null} */ (null), presentedFrame: /** @type {number|null} */ (null), classification: /** @type {string|null} */ (null), outcome: /** @type {string|null} */ (null), omitted: false };

  // ---- 資源の記帳（このリンクが作った分だけ） ----
  let ownTimers = 0;
  /** @param {() => void} fn @param {number} ms */
  function setTimer(fn, ms) {
    ownTimers++;
    let live = true;
    const id = R.setTimeout(() => { if (!live) return; live = false; ownTimers--; fn(); }, ms);
    return { cancel() { if (!live) return; live = false; ownTimers--; R.clearTimeout(id); } };
  }
  let listenerOn = true;
  const offListener = R.adopt(() => { listenerOn = false; try { timelineApi.setListener(null); } catch (_) { /* 続ける */ } });

  const add = (/** @type {Record<string, unknown>} */ e) => { if (recordLog) { try { recordLog.add(e); } catch (_) { /* 記録の失敗で止めない */ } } };
  const controllerOrNull = () => { try { return getController() || null; } catch (_) { return null; } };

  function getState() {
    /** @type {LinkState['status']} */
    let status = 'idle';
    if (disposed) status = 'disposed';
    else if (playing) status = 'playing';
    else if (settleWait) status = 'waiting-settle';
    else if (open.size > 0) status = 'seeking';
    return { ...view, status, lastSettle, stats: JSON.parse(JSON.stringify(stats)) };
  }
  function notify() {
    if (!onChange) return;
    try { onChange(getState()); } catch (_) { /* 表示側の失敗で止めない */ }
  }

  // ---- タイムライン → 映像 ----
  /**
   * @param {number} frame @param {string} source @param {any} c controller
   * @param {boolean} sync 停止時の確認用の依頼か
   * @returns {Track|null}
   */
  function issue(frame, source, c, sync) {
    let us;
    try { us = c.timeline.frameIndexToProjectTimeUs(frame); } catch (_) { return null; }
    /** @type {Track} */
    const tr = { token: ++seq, frame, projectTimeUs: us, source, result: null, invalidated: false, sync };
    latest = tr;
    open.add(tr);
    if (sync) stats.syncRequests++; else stats.requests++;
    view.requestedFrame = frame; view.outcome = null; view.classification = null; view.omitted = false;
    /** @type {Promise<any>} */
    let p;
    try { p = c.seekToProjectTime(us); } catch (e) {
      open.delete(tr);
      tr.result = { outcome: 'error', requestId: null, matchedFrameIndex: null, classification: null, note: 'seekToProjectTime が例外: ' + (e && /** @type {any} */ (e).name) };
      onResult(tr, tr.result);
      return tr;
    }
    p.then(r => onResult(tr, r), () => onResult(tr, { outcome: 'error', requestId: null, matchedFrameIndex: null, classification: null, note: 'seek の Promise が拒否された' }));
    return tr;
  }

  /** @param {{frame: number, source?: string}} e */
  function onTimelineFrame(e) {
    if (disposed) return;
    const frame = e && e.frame;
    if (typeof frame !== 'number') return;
    abortSettleWait('moved'); // 待つ間にまた動かされた
    view.timelineFrame = frame;
    const c = controllerOrNull();
    if (!c) { stats.ignoredNoVideo++; notify(); return; }
    issue(frame, (e && e.source) || 'unknown', c, false);
    notify();
  }

  /** @param {Track} tr @param {any} r */
  function onResult(tr, r) {
    if (disposed) return; // 片付けた後に遅れて届いた結果は無視する
    open.delete(tr);
    tr.result = r;
    const outcome = r.outcome;
    if (outcome in stats.outcomes) /** @type {any} */ (stats.outcomes)[outcome]++;
    const isLatest = latest === tr;
    if (outcome === 'superseded') {
      stats.superseded++; // 1 件ずつは残さない
    } else {
      if (outcome === 'presented' || outcome === 'skipped') stats.presented++;
      if (outcome === 'skipped') stats.skipped++;
      if (outcome === 'timeout') stats.timeouts++;
      if (r.classification && r.classification in stats.classes) /** @type {any} */ (stats.classes)[r.classification]++;
      if (!isLatest) stats.staleResults++;
      add({
        type: 'timeline-seek',
        requestId: r.requestId,
        source: tr.source,
        sync: tr.sync,
        latest: isLatest,
        requestedFrameIndex: tr.frame,
        requestedProjectTimeUs: tr.projectTimeUs,
        mappedSourceTimeUs: r.mappedSourceTimeUs ?? null,
        videoTargetTimeSec: r.videoTargetTimeSec ?? null,
        mediaTimeSec: r.mediaTimeSec ?? null,
        matchedFrameIndex: r.matchedFrameIndex ?? null,
        classification: r.classification ?? null,
        outcome,
        skipped: !!r.skipped,
        elapsedMs: typeof r.elapsedMs === 'number' ? round3(r.elapsedMs) : null,
        ...(r.note ? { note: r.note } : {})
      });
      // 画面の「実際に出たコマ」は、最新の依頼の結果だけで更新する（古い結果で上書きしない）
      if (isLatest) {
        view.requestedFrame = tr.frame; view.presentedFrame = r.matchedFrameIndex ?? null;
        view.classification = r.classification ?? null; view.outcome = outcome; view.omitted = outcome === 'skipped';
      }
    }
    if (settleWait && settleWait.track === tr) finishSettle(r);
    notify();
  }

  // ---- 停止時の一致 ----
  /** @param {{frame: number}} e */
  function onTimelineSettled(e) {
    if (disposed) return;
    const frame = e && e.frame;
    if (typeof frame !== 'number') return;
    abortSettleWait('re-settled');
    view.timelineFrame = frame;
    const c = controllerOrNull();
    if (!c) { stats.ignoredNoVideo++; notify(); return; }
    let tr = latest;
    // そのコマへの依頼が無い、または依頼の後に再生で動画が動いた: 確認用に出し直す
    if (!tr || tr.frame !== frame || tr.invalidated) tr = issue(frame, 'settle-sync', c, true);
    if (!tr) { notify(); return; }
    const track = tr;
    settleWait = { track, frame, timer: setTimer(() => { if (settleWait && settleWait.track === track) finishSettle(null, 'wait-timeout'); }, settleWaitMs) };
    if (track.result) finishSettle(track.result);
    notify();
  }

  /** @param {string} reason */
  function abortSettleWait(reason) {
    if (!settleWait) return;
    const w = settleWait; settleWait = null;
    w.timer.cancel();
    stats.settle.aborted++;
    add({ type: 'timeline-settle', timelineFrame: w.frame, requestId: w.track.result ? w.track.result.requestId : null, result: 'aborted', reason });
  }

  /** @param {any} r 最後の依頼の結果（時間切れで待つのをやめたときは null） @param {string} [why] */
  function finishSettle(r, why) {
    const w = settleWait; if (!w) return;
    settleWait = null;
    w.timer.cancel();
    const T = w.frame;
    const outcome = r ? r.outcome : 'wait-timeout';
    if (outcome === 'interrupted' || outcome === 'cancelled' || outcome === 'superseded') {
      stats.settle.aborted++;
      add({ type: 'timeline-settle', timelineFrame: T, requestId: r.requestId, result: 'aborted', reason: outcome });
      lastSettle = null; notify();
      return;
    }
    const M = r ? r.matchedFrameIndex : null;
    /** @type {string} */
    let result;
    if (!r || outcome === 'timeout' || outcome === 'no-rvfc' || outcome === 'error' || typeof M !== 'number') result = 'undetermined';
    else result = M === T ? 'exact' : M === T - 1 ? 'previous' : M === T + 1 ? 'next' : 'other';
    const omitted = outcome === 'skipped';
    stats.settle.total++;
    /** @type {any} */ (stats.settle)[result]++;
    if (omitted) stats.settle.omitted++;
    if (!r) stats.settle.waitTimeouts++;
    lastSettle = { timelineFrame: T, presentedFrame: typeof M === 'number' ? M : null, result, omitted };
    add({ type: 'timeline-settle', timelineFrame: T, requestId: r ? r.requestId : null, presentedFrameIndex: typeof M === 'number' ? M : null, result, omitted, seekOutcome: outcome, ...(why ? { reason: why } : {}) });
    notify();
  }

  // ---- 映像 → タイムライン（プレビューのイベント） ----
  /** @param {{type: string, [k: string]: any}} ev */
  function handlePreviewEvent(ev) {
    if (disposed || !ev) return;
    switch (ev.type) {
      case 'position': {
        if (typeof ev.frameIndex !== 'number') break;
        playing = true; afterPlay = true;
        if (latest) latest.invalidated = true; // 再生で動画が動いた
        view.presentedFrame = ev.frameIndex; view.requestedFrame = null; view.classification = null; view.outcome = 'playing'; view.omitted = false;
        if (timelineApi.isInteracting()) {
          // 触っている間は反映しない。触ったら再生を止める
          stats.follow.skippedTouching++;
          if (!touchPaused) {
            touchPaused = true; stats.follow.touchStops++;
            const c = controllerOrNull();
            if (c) { try { void c.pause(); } catch (_) { /* 続ける */ } }
          }
        } else if (timelineApi.setFrame(ev.frameIndex)) {
          stats.follow.followed++; view.timelineFrame = ev.frameIndex;
        } else stats.follow.rejected++;
        notify();
        break;
      }
      case 'state': {
        const st = ev.state;
        if (!st) break;
        const act = st.activity;
        playing = act === 'playing';
        if (act === 'playing' || act === 'starting' || act === 'stopping') { afterPlay = true; if (act === 'playing' && latest) latest.invalidated = true; }
        if (act === 'idle' && afterPlay) {
          afterPlay = false; touchPaused = false;
          // 再生が止まった: 今の位置をタイムラインに合わせる。ただし、タイムラインを動かして止めた（依頼が残っている）・触っている間は合わせない
          const busy = timelineApi.isInteracting() || !!st.pendingRequest || open.size > 0;
          if (!busy && typeof st.positionFrameIndex === 'number') {
            if (timelineApi.setFrame(st.positionFrameIndex)) { stats.follow.reflectedAfterStop++; view.timelineFrame = st.positionFrameIndex; view.presentedFrame = st.positionFrameIndex; view.outcome = 'stopped'; }
          }
        }
        notify();
        break;
      }
      default: break;
    }
  }

  // ---- 片付け ----
  function dispose() {
    if (disposed) return;
    disposed = true;
    stats.cancelledOnDispose = open.size + (settleWait ? 1 : 0);
    if (settleWait) { settleWait.timer.cancel(); settleWait = null; }
    open.clear(); latest = null;
    offListener(); // setListener(null)
    R.releaseAll();
    ownTimers = 0; listenerOn = false; playing = false;
    notify();
  }

  timelineApi.setListener({ onFrame: onTimelineFrame, onSettled: onTimelineSettled });

  return {
    handlePreviewEvent,
    dispose,
    getState,
    /** このリンクが残している イベント・タイマーの数（dispose のあとは 0）。 */
    getResourceCounts: () => ({ listeners: listenerOn ? 1 : 0, timers: ownTimers }),
    isDisposed: () => disposed
  };
}
