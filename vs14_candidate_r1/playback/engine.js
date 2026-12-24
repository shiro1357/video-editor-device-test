// 外から使う窓口: createPlaybackEngine（ブラウザー専用）。
// 時計は常に AudioContext の時刻（音が無い区間も AudioContext は進む）。映像は時計に合わせて canvas に描く（<video> は使わない）。
// シーク・一時停止・再開のたびに時計の基準を取り直す（予定していた音のノードは止めて捨てる）。
// AudioContext が interrupted・suspended になったら一時停止として扱い、記録する（勝手に再開しない）。
import { PlaybackError } from './errors.js';
import { validatePlaylist } from './playlist.js';
import { createAudioScheduler, timelineUsAt } from './schedule.js';
import { windowOptions } from './window-plan.js';
import { createAudioContextInGesture, createAudioGraph, createAudioFeeder } from './audio-engine.js';
import { createVideoEngine } from './video-engine.js';
import { openSource as openMedia, loadMediabunny } from './source.js';
import { summarize } from './stats.js';

/** 再生を始めるときの、最初の音までの余裕（秒）。実験的な初期値。 */
export const START_LEAD_SEC = 0.25;
/** 音の先読みを足す間隔（ミリ秒）。実験的な初期値。 */
export const PUMP_INTERVAL_MS = 250;
/**
 * 再生を止める処理（音と映像の読み手を閉じる）を待つ上限（ミリ秒）。実験的な初期値。
 * 普通は終わりしだい先へ進む。音の中断の直後などで終わらないときも、ここで見切って、次のシーク・再生・片付けへ進む。
 */
export const STOP_WAIT_MS = 2000;
/** これより前（AudioContext の今 + この秒）に鳴らす予定の部分は、間に合わないので切り落とす。 */
const LATE_MARGIN_SEC = 0.005;

/**
 * @param {{canvas: HTMLCanvasElement, openSource: (sourceKey: string) => Promise<Blob>,
 *   options?: {lookaheadUs?: number, prepareLeadUs?: number, stopWaitMs?: number, mediabunny?: any, AudioContextClass?: any, nav?: any}}} o
 */
export function createPlaybackEngine(o) {
  if (!o || !o.canvas || typeof o.openSource !== 'function') throw new PlaybackError('INPUT_INVALID', 'canvas と openSource（関数）が要る');
  const opt = o.options || {};
  const windowOpt = windowOptions(opt);
  const engineOpt = opt; // setPlaylist の引数 opt と取り違えないための別名
  const now = () => performance.now();
  /** @type {'idle'|'loading'|'paused'|'playing'|'ended'|'error'} */
  let state = 'idle';
  let destroyed = false;
  /** @type {import('./playlist.js').Playlist|null} */
  let playlist = null;
  /** @type {Map<string, any>} */
  let sources = new Map();
  /** @type {ReturnType<typeof createVideoEngine>|null} */
  let video = null;
  /** @type {AudioContext|null} */
  let ctx = null;
  /** @type {ReturnType<typeof createAudioGraph>|null} */
  let graph = null;
  /** @type {ReturnType<typeof createAudioScheduler>|null} */
  let scheduler = null;
  /** @type {ReturnType<typeof createAudioFeeder>|null} */
  let feeder = null;
  /** @type {{contextTime: number, timelineUs: number}|null} */
  let anchor = null;
  let posUs = 0;
  let gen = 0, seekReq = 0;
  /** setPlaylist の通し番号（新しい setPlaylist・load・destroy で進む。古い setPlaylist は自分で片付けて抜ける）。 */
  let playlistReq = 0;
  /** 開いたが、まだ採用していない元動画の数（setPlaylist の途中。資源の数に入れる）。 */
  let pendingInputs = 0;
  /** @type {Promise<void>|null} 動いている load */
  let loadRunning = null;
  /** @type {Set<Promise<any>>} 動いている setPlaylist */
  const playlistRunning = new Set();
  /** @type {Set<Promise<any>>} 終わっていない「再生を止める処理」（見切ったものは外す） */
  const stops = new Set();
  /** 「シークが終わったら再生を続ける」。再生中のシークで立て、最後のシークが終わるまで保つ（続けてシークしても忘れない）。
   * pause・load・destroy・エラー・音の中断で忘れる。 */
  let resumeAfterSeek = false;
  /** @type {number|null} */
  let rafId = null;
  /** @type {ReturnType<typeof setInterval>|null} */
  let pumpTimer = null;
  /** @type {any} */
  let run = null;
  /** @type {((ev: any) => void)|null} */
  let listener = null;
  const t0ms = now();
  const stats = {
    /** @type {any} */ audioContext: null,
    /** @type {any[]} */ sources: [],
    /** @type {any[]} */ runs: [],
    /** @type {any[]} */ seeks: [],
    /** @type {any[]} */ playlistChanges: [],
    pauses: 0, resumes: 0,
    /** @type {any[]} */ contextStates: [],
    /** @type {any[]} */ errors: [],
    clockBasis: { outputTimestamp: 0, currentTime: 0 }
  };

  /** @param {any} ev */
  const emit = ev => { if (listener) { try { listener(ev); } catch (_) { /* 画面側の失敗で再生を止めない */ } } };
  /** @param {typeof state} s @param {string} [reason] */
  const setState = (s, reason) => { state = s; emit({ type: 'state', state: s, reason: reason ?? null, timeUs: posUs }); };
  /** @param {unknown} e */
  function fail(e) {
    const code = e instanceof PlaybackError ? e.code : 'DECODE_FAILED';
    const message = e instanceof Error ? e.message : String(e);
    stats.errors.push({ code, message: message.slice(0, 300), atMs: Math.round(now() - t0ms) });
    emit({ type: 'error', code, message });
    return e instanceof PlaybackError ? e : new PlaybackError(code, message);
  }
  const alive = () => { if (destroyed) throw new PlaybackError('DESTROYED', 'destroy の後に呼んだ'); };

  /** 実際に聞こえている AudioContext の時刻（getOutputTimestamp があれば、それで出力の遅れを除く）。 */
  function audibleContextTime() {
    const c = /** @type {AudioContext} */ (ctx);
    if (typeof c.getOutputTimestamp === 'function') {
      const ts = c.getOutputTimestamp();
      if (ts && typeof ts.contextTime === 'number' && typeof ts.performanceTime === 'number' && ts.contextTime > 0 && ts.performanceTime > 0) {
        stats.clockBasis.outputTimestamp++;
        return Math.min(c.currentTime, ts.contextTime + (now() - ts.performanceTime) / 1000);
      }
    }
    stats.clockBasis.currentTime++;
    return c.currentTime;
  }

  function getTimeUs() {
    if (state === 'playing' && anchor && ctx && playlist) {
      const t = timelineUsAt(anchor, audibleContextTime());
      return Math.max(anchor.timelineUs, Math.min(playlist.durationUs, t));
    }
    return posUs;
  }

  // ---- 読み込み ----
  async function disposeSources() {
    if (video) { await video.dispose(); video = null; }
    for (const s of sources.values()) { try { s.input.dispose(); } catch (_) { /* 片付け */ } }
    sources = new Map();
  }

  /** @param {unknown} input */
  function load(input) {
    const p = loadNow(input);
    loadRunning = p;
    p.catch(() => {}).finally(() => { if (loadRunning === p) loadRunning = null; });
    return p;
  }

  /** @param {unknown} input */
  async function loadNow(input) {
    alive();
    playlistReq++; // 途中の setPlaylist は捨てる
    seekReq++; // 途中のシークも捨てる（待っている間に映像の係が無くなるため）
    resumeAfterSeek = false;
    if (state === 'playing' || state === 'loading') await stopRun('load');
    const myGen = ++gen;
    setState('loading');
    try {
      const pl = validatePlaylist(input);
      await disposeSources();
      const mb = opt.mediabunny ?? await loadMediabunny();
      const keys = [...new Set(pl.clips.map(c => c.sourceKey))];
      stats.sources = [];
      for (const key of keys) {
        const file = await o.openSource(key);
        const s = await openMedia(mb, file, { needSinks: true });
        sources.set(key, s);
        stats.sources.push({ index: keys.indexOf(key), ...s.info, sizeBytes: file.size });
        if (gen !== myGen || destroyed) { await disposeSources(); return; }
      }
      playlist = pl;
      video = createVideoEngine({ canvas: o.canvas, playlist: pl, sources, windowOpt });
      posUs = 0;
      await video.showAt(0, () => gen !== myGen);
      setState('paused');
    } catch (e) {
      await disposeSources();
      playlist = null;
      const err = fail(e);
      setState('error');
      throw err;
    }
  }

  // ---- 再生リストの差し替え（編集のたびに呼ぶ） ----
  /**
   * 再生リストを差し替える。開いている元動画は使い回し、増えたものだけ開き、使わなくなったものは閉じる。再生中なら止まる（止まったままになる）。
   * - 新しい映像の最初のコマ（timelineUs の位置）を描けてから切り替える。失敗したら、開いたものだけ閉じて、前の再生リスト・元動画・絵はそのまま（例外を投げる）。
   * - 続けて呼ぶと、最後の 1 回だけが残る（古い呼び出しは { applied: false } で終わり、自分が開いたものを閉じる）。
   * @param {unknown} input 再生リスト（playlist/1）
   * @param {{timelineUs?: number}} [opt] 差し替えたあとの位置（省略すると今の位置。範囲の外なら収める）
   * @returns {Promise<{applied: boolean, opened: number, closed: number}>}
   */
  function setPlaylist(input, opt = {}) {
    const p = setPlaylistNow(input, opt);
    playlistRunning.add(p);
    p.catch(() => {}).finally(() => playlistRunning.delete(p));
    return p;
  }

  /** @param {unknown} input @param {{timelineUs?: number}} opt */
  async function setPlaylistNow(input, opt) {
    alive();
    const start = now();
    const pl = validatePlaylist(input);
    const want = opt && opt.timelineUs;
    if (want !== undefined && (typeof want !== 'number' || !Number.isFinite(want))) throw new PlaybackError('INPUT_INVALID', 'timelineUs は数');
    const my = ++playlistReq;
    const superseded = () => playlistReq !== my || destroyed;
    /** @type {Map<string, any>} この呼び出しで開いた元動画 */
    const opened = new Map();
    /** @type {ReturnType<typeof createVideoEngine>|null} */
    let nextVideo = null;
    /** 採用しなかったものを片付ける（前からあるものには触らない）。 */
    const discard = async () => {
      if (nextVideo) await nextVideo.dispose();
      for (const s of opened.values()) { pendingInputs--; try { s.input.dispose(); } catch (_) { /* 片付け */ } }
      opened.clear();
    };
    const dropped = { applied: false, opened: 0, closed: 0 };
    /** 再生中なら止める（続けて始まっても、止まるまで）。 */
    const haltRun = async () => {
      while (state === 'playing') {
        posUs = getTimeUs();
        const stopping = stopRun('playlist');
        setState('paused', 'playlist');
        await stopping;
      }
    };
    let marked = false; // state を 'loading' にしたか
    try {
      if (loadRunning) { try { await loadRunning; } catch (_) { /* load の失敗は load が知らせる */ } if (superseded()) return dropped; }
      // 1. 足りない元動画だけを開く（この間、前の再生リストはそのまま使える）
      const keys = [...new Set(pl.clips.map(c => c.sourceKey))];
      /** @type {any[]} */
      const openedInfo = [];
      if (keys.some(k => !sources.has(k))) {
        const mb = engineOpt.mediabunny ?? await loadMediabunny();
        for (const key of keys) {
          if (sources.has(key)) continue;
          if (superseded()) { await discard(); return dropped; }
          const file = await o.openSource(key);
          const s = await openMedia(mb, file, { needSinks: true });
          opened.set(key, s); pendingInputs++;
          openedInfo.push({ ...s.info, sizeBytes: file.size });
        }
      }
      if (superseded()) { await discard(); return dropped; }
      // 2. 再生を止める
      await haltRun();
      if (superseded()) { await discard(); return dropped; }
      resumeAfterSeek = false;
      gen++;
      // 3. 新しい映像の係で、差し替えたあとの位置のコマを描く（描けるまで前の絵を残す）
      const clampUs = (/** @type {number} */ t) => Math.max(0, Math.min(pl.durationUs, Math.round(t)));
      let t = clampUs(want === undefined ? posUs : want);
      const next = new Map(keys.map(k => [k, sources.get(k) ?? opened.get(k)]));
      setState('loading', 'playlist'); marked = true;
      nextVideo = createVideoEngine({ canvas: o.canvas, playlist: pl, sources: next, windowOpt, keepPicture: true });
      /** @type {{drawn: boolean}} */
      let res;
      for (;;) {
        const mark = seekReq;
        res = await nextVideo.showAt(t, () => superseded() || seekReq !== mark);
        if (superseded()) { await discard(); return dropped; }
        if (/** @type {string} */ (state) === 'playing') { await haltRun(); if (superseded()) { await discard(); return dropped; } } // 待っている間に再生が始まった
        else if (seekReq === mark) break;
        t = clampUs(posUs); // 待っている間にシークが来た: その位置で描き直す
      }
      // 4. 切り替え（ここは await なしで一度に行う）
      const oldVideo = video, oldSources = sources;
      seekReq++; gen++; resumeAfterSeek = false;
      playlist = pl; video = nextVideo; sources = next; posUs = t;
      const openedCount = opened.size;
      pendingInputs -= openedCount; opened.clear(); nextVideo = null;
      const base = stats.sources.length;
      openedInfo.forEach((s, i) => stats.sources.push({ index: base + i, ...s }));
      setState(t >= pl.durationUs ? 'ended' : 'paused', 'playlist');
      // 5. 使わなくなったものを片付ける（読み手 → 元動画の順）
      if (oldVideo) await oldVideo.dispose();
      let closed = 0;
      for (const [k, s] of oldSources) if (!next.has(k)) { closed++; try { s.input.dispose(); } catch (_) { /* 片付け */ } }
      stats.playlistChanges.push({ ms: Math.round((now() - start) * 10) / 10, opened: openedCount, closed, clips: pl.clips.length, drawn: !!res.drawn });
      return { applied: true, opened: openedCount, closed };
    } catch (e) {
      await discard();
      if (superseded()) return dropped; // もう要らない差し替えの失敗は知らせない
      const err = fail(e);
      if (marked) setState(playlist ? (posUs >= playlist.durationUs ? 'ended' : 'paused') : 'idle', 'playlist-failed');
      throw err;
    }
  }

  // ---- 再生 ----
  function ensureContext() {
    if (ctx) return ctx.state === 'running' ? Promise.resolve() : Promise.resolve(ctx.resume()).catch(() => {});
    const c = createAudioContextInGesture({ AudioContextClass: opt.AudioContextClass, nav: opt.nav });
    ctx = c.context;
    const ac = /** @type {AudioContext} */ (ctx);
    stats.audioContext = {
      requestedSampleRate: c.requestedSampleRate, requestedRateAccepted: c.requestedRateAccepted, sampleRate: ac.sampleRate,
      baseLatency: typeof ac.baseLatency === 'number' ? ac.baseLatency : null, outputLatency: null, audioSession: c.audioSession
    };
    graph = createAudioGraph(ac);
    ac.onstatechange = onContextState;
    stats.contextStates.push({ state: ac.state, atMs: Math.round(now() - t0ms) });
    return c.resumePromise;
  }

  function onContextState() {
    if (!ctx) return;
    stats.contextStates.push({ state: ctx.state, atMs: Math.round(now() - t0ms) });
    if (ctx.state === 'suspended' || /** @type {string} */ (ctx.state) === 'interrupted') resumeAfterSeek = false;
    if ((ctx.state === 'suspended' || /** @type {string} */ (ctx.state) === 'interrupted') && state === 'playing') {
      posUs = anchor ? Math.max(anchor.timelineUs, Math.min(playlist ? playlist.durationUs : 0, timelineUsAt(anchor, ctx.currentTime))) : posUs;
      void stopRun('interrupted');
      setState('paused', 'interrupted');
    }
  }

  /** 利用者の操作（ボタン）の中で呼ぶ。AudioContext は await の前に作る・再開する。 */
  async function play() {
    alive();
    if (!playlist || !video) throw new PlaybackError('NOT_LOADED', 'load の前に play を呼んだ');
    if (state === 'playing' || state === 'loading') return;
    const resumed = ensureContext(); // ここまで同期（iPad の決まり）
    if (posUs >= playlist.durationUs) posUs = 0;
    const myGen = ++gen;
    setState('loading');
    await resumed;
    if (gen !== myGen || destroyed) return;
    if (!ctx || ctx.state !== 'running') { setState('paused', 'audio-context-not-running'); return; }
    if (stats.runs.length > 0) stats.resumes++;
    startRun();
  }

  function startRun() {
    const pl = /** @type {import('./playlist.js').Playlist} */ (playlist);
    const ac = /** @type {AudioContext} */ (ctx);
    const myGen = ++gen;
    if (typeof ac.outputLatency === 'number' && stats.audioContext) stats.audioContext.outputLatency = ac.outputLatency;
    anchor = { contextTime: ac.currentTime + START_LEAD_SEC, timelineUs: posUs };
    scheduler = createAudioScheduler({ playlist: pl, outputRate: ac.sampleRate, anchor });
    feeder = createAudioFeeder({
      playlist: pl, scheduler, graph: /** @type {any} */ (graph), sources: /** @type {any} */ (sources), startUs: posUs,
      earliestContextTime: () => ac.currentTime + LATE_MARGIN_SEC,
      onError: e => { if (gen === myGen) void failRun(e); }
    });
    /** @type {ReturnType<typeof createVideoEngine>} */ (video).resetRun();
    run = { startUs: posUs, anchorContextTime: anchor.contextTime, startedAtMs: Math.round(now() - t0ms), endedBy: null, endUs: null };
    stats.runs.push(run);
    setState('playing');
    void feeder.fillTo(Math.min(pl.durationUs, posUs + windowOpt.lookaheadUs));
    pumpTimer = setInterval(() => pump(myGen), PUMP_INTERVAL_MS);
    rafId = requestAnimationFrame(() => frame(myGen));
  }

  /** @param {number} myGen */
  function pump(myGen) {
    if (gen !== myGen || state !== 'playing' || !feeder || !anchor || !ctx || !playlist) return;
    if (feeder.busy) return;
    const nowUs = timelineUsAt(anchor, ctx.currentTime);
    void feeder.fillTo(Math.min(playlist.durationUs, Math.max(anchor.timelineUs, nowUs) + windowOpt.lookaheadUs));
  }

  /** @param {number} myGen */
  function frame(myGen) {
    rafId = null;
    if (gen !== myGen || state !== 'playing' || !video || !playlist) return;
    const t = getTimeUs();
    if (t >= playlist.durationUs) { posUs = playlist.durationUs; void stopRun('ended'); setState('ended'); return; }
    const err = video.firstError();
    if (err) { void failRun(err); return; }
    const r = video.tick(t);
    if (r.junction) emit({ type: 'junction', index: r.junction.index, boundaryUs: r.junction.boundaryUs, timeUs: t });
    rafId = requestAnimationFrame(() => frame(myGen));
  }

  /** @param {unknown} e */
  async function failRun(e) {
    resumeAfterSeek = false;
    posUs = getTimeUs();
    fail(e);
    await stopRun('error');
    setState('error');
  }

  /**
   * 止める処理が全部終わるのを待つ（上限つき。失敗は無視）。上限まで待っても終わらないものは見切り、次からは待たない。
   */
  async function stopsSettled() {
    const waiting = [...stops];
    if (!waiting.length) return;
    /** @type {any} */ let timer;
    const limit = new Promise(r => { timer = setTimeout(() => { for (const p of waiting) stops.delete(p); r(undefined); }, opt.stopWaitMs ?? STOP_WAIT_MS); });
    await Promise.race([Promise.allSettled(waiting), limit]);
    clearTimeout(timer);
  }

  /** 再生を止めて、記録をまとめる。待つのは stopsSettled の上限まで。 @param {string} reason */
  async function stopRun(reason) {
    gen++;
    const v0 = video; // 待っている間に setPlaylist が差し替えても、止めるのはこの再生の係
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    if (pumpTimer !== null) { clearInterval(pumpTimer); pumpTimer = null; }
    if (graph) graph.stopAll();
    const f = feeder, s = scheduler, r = run;
    feeder = null; scheduler = null; run = null;
    if (r) {
      r.endedBy = reason; r.endUs = posUs; r.endedAtMs = Math.round(now() - t0ms);
      const vs = video ? video.runStats() : null;
      const aj = s ? s.junctions() : [];
      r.outputSampleRate = s ? s.outputRate : null;
      r.audio = f ? f.stats() : null;
      r.junctions = aj.map(j => {
        const v = vs ? vs.junctions.find(x => x.index === j.index) : null;
        return { index: j.index, intendedGapSamples: j.intendedGapSamples, audioGapSamples: j.gapSamples, audioOverlapSamples: j.overlapSamples,
          passed: !!v, videoPrepared: v ? v.prepared : null, firstFrameDelayMs: v ? v.firstFrameDelayMs : null };
      });
      r.framesDrawn = vs ? vs.drawn : 0; r.framesSkipped = vs ? vs.skipped : 0; r.blackDraws = vs ? vs.black : 0;
      r.driftMs = vs ? summarize(vs.drift) : null;
    }
    anchor = null;
    // 映像の読み手は、音の片付けを待たずに、今ここで手放す（stop の最初の同期の部分）。
    // 音が先だと、待っている間に始まった次のシークの読み手まで閉じてしまい、絵が黒くなる。
    const p = Promise.allSettled([v0 ? v0.stop() : null, f ? f.stop() : null]);
    stops.add(p);
    void p.then(() => stops.delete(p));
    await stopsSettled();
  }

  function pause() {
    resumeAfterSeek = false;
    if (destroyed || !playlist) return Promise.resolve();
    if (state === 'loading') { gen++; seekReq++; setState('paused'); return Promise.resolve(); }
    if (state !== 'playing') return Promise.resolve();
    posUs = getTimeUs();
    stats.pauses++;
    const p = stopRun('pause');
    setState('paused');
    return p;
  }

  /** @param {number} timelineUs */
  async function seek(timelineUs) {
    alive();
    if (!playlist || !video) throw new PlaybackError('NOT_LOADED', 'load の前に seek を呼んだ');
    if (typeof timelineUs !== 'number' || !Number.isFinite(timelineUs)) throw new PlaybackError('INPUT_INVALID', 'timelineUs は数');
    const t = Math.max(0, Math.min(playlist.durationUs, Math.round(timelineUs)));
    // 再生中のシーク、または再生中に始めたシークの準備中のシークなら、終わったら再生を続ける（最後のシークが終わるまで保つ）
    const wasPlaying = state === 'playing' || (state === 'loading' && resumeAfterSeek);
    resumeAfterSeek = wasPlaying;
    const myReq = ++seekReq;
    const start = now(), fromPlaying = state === 'playing';
    if (state === 'playing') { posUs = getTimeUs(); await stopRun('seek'); } else gen++; // 記録の endUs をシーク直前の時刻にする
    if (seekReq !== myReq || destroyed) return; // 待っている間に、新しいシーク・差し替え・読み込みが来た
    // 待っている間に一時停止 → 再生が重なり、別の再生が始まっている（始まりかけている）: 上書きせず、今の状態からシークし直す
    if (fromPlaying && (run || /** @type {string} */ (state) === 'loading')) return seek(t);
    posUs = t;
    setState('loading', 'seek');
    if (stops.size) { // 止める処理（一時停止・音の中断など）が終わってから絵を取りに行く。待つ間、前の絵は残る
      await stopsSettled();
      if (seekReq !== myReq || destroyed) return;
    }
    let res;
    try { res = await video.showAt(t, () => seekReq !== myReq || destroyed); } catch (e) { resumeAfterSeek = false; const err = fail(e); setState('error'); throw err; }
    if (seekReq !== myReq || destroyed) return;
    const resume = resumeAfterSeek;
    resumeAfterSeek = false;
    stats.seeks.push({ toUs: t, firstFrameMs: Math.round((now() - start) * 10) / 10, drawn: !!res.drawn, whilePlaying: wasPlaying });
    if (resume && ctx && ctx.state === 'running' && t < playlist.durationUs) startRun();
    else setState(t >= playlist.durationUs ? 'ended' : 'paused');
  }

  async function destroy() {
    if (destroyed) return;
    destroyed = true;
    playlistReq++;
    resumeAfterSeek = false;
    await stopRun('destroy');
    await Promise.allSettled([...playlistRunning]); // 途中の差し替えが、自分で開いたものを閉じるのを待つ
    await disposeSources();
    if (graph) { graph.dispose(); graph = null; }
    if (ctx) { ctx.onstatechange = null; try { await ctx.close(); } catch (_) { /* 既に閉じている */ } }
    state = 'idle';
    emit({ type: 'state', state: 'idle', reason: 'destroyed', timeUs: posUs });
    listener = null;
  }

  return {
    load, setPlaylist, play, pause, seek, destroy, getTimeUs,
    getState: () => state,
    getPlaylist: () => playlist,
    /** @param {((ev: any) => void)|null} fn */
    setListener(fn) { listener = typeof fn === 'function' ? fn : null; },
    getStats: () => JSON.parse(JSON.stringify({ ...stats, closedContext: ctx ? ctx.state === 'closed' : null })),
    /** 残っている資源の数（片付けの確認用）。 */
    getResources: () => ({
      audioNodes: graph ? graph.count() : 0, framesHeld: video ? video.framesHeld() : 0, readers: video ? video.readersCount() : 0,
      inputs: sources.size + pendingInputs, raf: rafId !== null ? 1 : 0, timers: pumpTimer !== null ? 1 : 0,
      audioContext: ctx ? ctx.state : 'none'
    })
  };
}
