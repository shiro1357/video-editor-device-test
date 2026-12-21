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
/** これより前（AudioContext の今 + この秒）に鳴らす予定の部分は、間に合わないので切り落とす。 */
const LATE_MARGIN_SEC = 0.005;

/**
 * @param {{canvas: HTMLCanvasElement, openSource: (sourceKey: string) => Promise<Blob>,
 *   options?: {lookaheadUs?: number, prepareLeadUs?: number, mediabunny?: any, AudioContextClass?: any, nav?: any}}} o
 */
export function createPlaybackEngine(o) {
  if (!o || !o.canvas || typeof o.openSource !== 'function') throw new PlaybackError('INPUT_INVALID', 'canvas と openSource（関数）が要る');
  const opt = o.options || {};
  const windowOpt = windowOptions(opt);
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
  async function load(input) {
    alive();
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
    posUs = getTimeUs();
    fail(e);
    await stopRun('error');
    setState('error');
  }

  /** 再生を止めて、記録をまとめる。 @param {string} reason */
  async function stopRun(reason) {
    gen++;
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
    if (f) await f.stop();
    if (video) await video.stop();
  }

  function pause() {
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
    const wasPlaying = state === 'playing' || (state === 'loading' && run !== null);
    const myReq = ++seekReq;
    const start = now();
    if (state === 'playing') await stopRun('seek'); else gen++;
    posUs = t;
    setState('loading', 'seek');
    let res;
    try { res = await video.showAt(t, () => seekReq !== myReq || destroyed); } catch (e) { const err = fail(e); setState('error'); throw err; }
    if (seekReq !== myReq || destroyed) return;
    stats.seeks.push({ toUs: t, firstFrameMs: Math.round((now() - start) * 10) / 10, drawn: !!res.drawn, whilePlaying: wasPlaying });
    if (wasPlaying && ctx && ctx.state === 'running' && t < playlist.durationUs) startRun();
    else setState(t >= playlist.durationUs ? 'ended' : 'paused');
  }

  async function destroy() {
    if (destroyed) return;
    destroyed = true;
    await stopRun('destroy');
    await disposeSources();
    if (graph) { graph.dispose(); graph = null; }
    if (ctx) { ctx.onstatechange = null; try { await ctx.close(); } catch (_) { /* 既に閉じている */ } }
    state = 'idle';
    emit({ type: 'state', state: 'idle', reason: 'destroyed', timeUs: posUs });
    listener = null;
  }

  return {
    load, play, pause, seek, destroy, getTimeUs,
    getState: () => state,
    getPlaylist: () => playlist,
    /** @param {((ev: any) => void)|null} fn */
    setListener(fn) { listener = typeof fn === 'function' ? fn : null; },
    getStats: () => JSON.parse(JSON.stringify({ ...stats, closedContext: ctx ? ctx.state === 'closed' : null })),
    /** 残っている資源の数（片付けの確認用）。 */
    getResources: () => ({
      audioNodes: graph ? graph.count() : 0, framesHeld: video ? video.framesHeld() : 0, readers: video ? video.readersCount() : 0,
      inputs: sources.size, raf: rafId !== null ? 1 : 0, timers: pumpTimer !== null ? 1 : 0,
      audioContext: ctx ? ctx.state : 'none'
    })
  };
}
