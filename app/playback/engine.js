// 外から使う窓口: createPlaybackEngine（ブラウザー専用）。
// 時計は常に AudioContext の時刻（音が無い区間も AudioContext は進む）。映像は時計に合わせて canvas に描く（<video> は使わない）。
// シーク・一時停止・再開のたびに時計の基準を取り直す（予定していた音のノードは止めて捨てる）。
// AudioContext が interrupted・suspended になったら一時停止として扱い、記録する（勝手に再開しない）。
import { PlaybackError } from './errors.js';
import { validatePlaylist } from './playlist.js';
import { timelineUsAt } from './schedule.js';
import { sourceKeysOf } from './audio-level.js';
import { createStillCache, decodeStill, inspectImage } from '../image/still.js';
import { stillBox } from './overlay-at.js';
import { openAudioSource } from './audio-source.js';
import { windowOptions } from './window-plan.js';
import { createAudioContextInGesture, createAudioGraph, createAudioMixFeeder } from './audio-engine.js';
import { createVideoEngine, gpuError } from './video-engine.js';
import { createLookScene } from './look-scene.js';
import { createScratch } from './draw-scene.js';
import { openSource as openMedia, loadMediabunny } from './source.js';
import { summarize } from './stats.js';
import { createPrerenderPlayer } from '../prerender/player.js';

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
/** 再生中に、AudioContext の時刻がこれだけ進まなければ、音の出口が止まったとみなす（ミリ秒）。実験的な初期値。 */
export const CLOCK_WAIT_MS = 2000;
/** まだ一度も時刻が進んでいない音の出口（currentTime が 0 のまま）は、これだけ待つ（ミリ秒）。実験的な初期値。 */
export const CLOCK_START_WAIT_MS = 6000;
/** 音の出口の resume() を待つ上限（ミリ秒）。実験的な初期値。 */
export const RESUME_WAIT_MS = 2000;
/** 再生・シーク・差し替えの記録は、新しいものをこの数だけ残す（合計の数は runsTotal などに持つ）。 */
export const RECORDS_MAX = 200;

/**
 * @param {{canvas: HTMLCanvasElement, openSource: (sourceKey: string) => Promise<Blob>,
 *   options?: {lookaheadUs?: number, prepareLeadUs?: number, stopWaitMs?: number, createCanvas?: () => any, mediabunny?: any, AudioContextClass?: any, nav?: any, texts?: import('../overlay/layer.js').TextPainter}}} o
 *   options.texts: 文字を描く関数（app/overlay の createTextLayer）。無ければ、文字のある再生リストは断る（黙って落とさない）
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
  /** 写真を縮めた絵の置き場（映像の係を作り直しても使い回す） */
  const stills = createStillCache({ onDecoded: ms => { if (stats.stillDecodeMs.length < 200) stats.stillDecodeMs.push(ms); } });
  /**
   * 写真の元。ファイルは持つだけで、絵は要るときに作る。
   * @param {string} key @param {Blob} file
   */
  async function openStill(key, file) {
    await inspectImage(file); // 壊れた・使えないファイルは、ここで断る
    return { file, video: null, audio: null, info: { kind: 'image' }, input: { dispose: () => stills.dropPrefix(key + '\n') } };
  }
  /** 映像の係へ渡す、写真の絵の窓口。 @param {import('./playlist.js').Playlist} pl @param {Map<string, any>} from */
  function stillsFor(pl, from) {
    const full = { width: pl.width, height: pl.height };
    const boxes = new Map(sourceKeysOf(pl).filter(x => x.image).map(x => [x.key, stillBox(pl, x.key, full)]));
    const boxOf = (/** @type {string} */ key) => boxes.get(key) || full;
    const keyOf = (/** @type {string} */ key) => key + '\n' + boxOf(key).width + 'x' + boxOf(key).height;
    const scenes = new Set(pl.clips.filter(c => c.image).map(c => keyOf(c.sourceKey)));
    return {
      peek: (/** @type {string} */ key) => stills.peek(keyOf(key)),
      ensure: (/** @type {string} */ key) => stills.ensure(keyOf(key), () => (opt.decodeStill || decodeStill)(from.get(key).file, boxOf(key))),
      hold: (/** @type {Set<string>} */ keys) => stills.hold(new Set([...keys].map(keyOf)), k => scenes.has(k))
    };
  }
  /** 番号 5 の見た目を描くもの。要る編集で、最初に描くときに 1 回だけ作る。作れない・失効したあとは、作り直さない @type {ReturnType<typeof createLookScene>|null} */
  let lookScene = null;
  /** @type {unknown} */ let lookFailed = null;
  const looks = () => {
    if (lookFailed) throw lookFailed;
    if (!lookScene) {
      try { lookScene = createLookScene({ createCanvas: opt.createCanvas || (() => createScratch(o.canvas)), onLost: onGpuLost }); } catch (e) { lookFailed = e; throw e; }
    }
    return lookScene;
  };
  /** 描く画面の失効: 理由を知らせ、再生中なら止める。自動でやり直さない。 */
  function onGpuLost() {
    if (destroyed) return;
    const e = gpuError({ code: 'CONTEXT_LOST', message: '描く画面が失効した' });
    if (state === 'playing') void failRun(e); else fail(e);
  }
  /** @type {ReturnType<typeof createVideoEngine>|null} */
  let video = null;
  /** @type {AudioContext|null} */
  let ctx = null;
  /** @type {ReturnType<typeof createAudioGraph>|null} */
  let graph = null;
  /** @type {ReturnType<typeof createAudioMixFeeder>|null} 動画の音と BGM を並べる係 */
  let feeder = null;
  /** @type {{contextTime: number, timelineUs: number}|null} */
  let anchor = null;
  /** 次に再生を押したとき、音の出口を作り直す理由（無ければ null） @type {string|null} 理由の code（BUTTON・HIDDEN・INTERRUPTED・CLOCK_STOPPED・RESUME_TIMEOUT） */
  let stale = null;
  /** 押した操作の中で prepareAudio を呼んである（次の play は、操作の外かもしれないので、作り直さない） */
  let prepared = false;
  /** 前の再生のあとに、音の出口を作り直した理由（次の再生の記録に入れる） @type {string[]} */
  let rebuilt = [];
  /** 音の係のうち、開いた取り出しが残っているかもしれないもの（資源の数に入れる） @type {Set<ReturnType<typeof createAudioMixFeeder>>} */
  const feeders = new Set();
  /** 閉じている途中の、前の AudioContext @type {Set<Promise<any>>} */
  const closings = new Set();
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
  /** 今の再生を始めたときの AudioContext の時刻 */
  let startedAtSec = 0;
  /** 前に pump が動いたときの様子。stillMs: AudioContext の時刻が進んでいない長さ。told: 音を鳴らせないことを知らせた */
  let pumped = { ms: 0, contextTime: 0, stillMs: 0, told: false };
  /** @type {((ev: any) => void)|null} */
  let listener = null;
  const t0ms = now();
  const stats = {
    /** @type {any} */ audioContext: null,
    /** @type {any[]} */ sources: [],
    /** @type {any[]} */ runs: [],
    /** @type {any[]} */ seeks: [],
    /** @type {any[]} */ playlistChanges: [],
    /** 写真を絵にするのにかかった時間（ミリ秒） @type {number[]} */ stillDecodeMs: [],
    pauses: 0, resumes: 0, runsTotal: 0, seeksTotal: 0, playlistChangesTotal: 0,
    /** @type {any[]} */ contextStates: [],
    /** @type {any[]} */ contextRebuilds: [],
    /** @type {any[]} */ errors: [],
    clockBasis: { outputTimestamp: 0, currentTime: 0 }
  };

  /** 記録を足して、古いものは捨てる。 @param {'runs'|'seeks'|'playlistChanges'} key @param {any} item */
  const record = (key, item) => { stats[`${key}Total`]++; stats[key].push(item); if (stats[key].length > RECORDS_MAX) stats[key].shift(); };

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

  /** 再生リストの検査。文字があるのに描く部品が無ければ断る。 @param {unknown} input */
  const checked = input => {
    const pl = validatePlaylist(input);
    if ((pl.textTracks || pl.belowTextTracks) && !engineOpt.texts) throw new PlaybackError('TEXT_UNSUPPORTED', '文字を描く部品が渡されていない');
    return pl;
  };
  /** 作っておいた映像（VS-100）。再生リストを差し替えても持ち続け、今の絵と印が同じ間だけ使う */
  const prerender = createPrerenderPlayer();
  const textParts = { prerender, looks, texts: opt.texts || null, onTextError: (/** @type {unknown} */ e) => { const code = e && typeof e === 'object' && 'code' in e ? String(e.code) : 'UNKNOWN'; stats.errors.push({ code: 'TEXT_DRAW_FAILED', message: code, atMs: Math.round(now() - t0ms) }); emit({ type: 'text-error', code }); } };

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
    stills.clear();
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
      const pl = checked(input);
      await disposeSources();
      const mb = opt.mediabunny ?? await loadMediabunny();
      const list = sourceKeysOf(pl), keys = list.map(x => x.key);
      stats.sources = [];
      for (const { key, audio, image } of list) {
        const file = await o.openSource(key);
        const s = image ? await openStill(key, file) : await (audio ? openAudioSource : openMedia)(mb, file, { needSinks: true });
        sources.set(key, s);
        if (!image) stats.sources.push({ index: keys.indexOf(key), ...s.info, sizeBytes: file.size });
        if (gen !== myGen || destroyed) { await disposeSources(); return; }
      }
      playlist = pl;
      video = createVideoEngine({ canvas: o.canvas, playlist: pl, sources, windowOpt, stills: stillsFor(pl, sources), ...textParts });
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
    const pl = checked(input);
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
      const list = sourceKeysOf(pl), keys = list.map(x => x.key);
      /** @type {any[]} */
      const openedInfo = [];
      if (keys.some(k => !sources.has(k))) {
        const mb = engineOpt.mediabunny ?? await loadMediabunny();
        for (const { key, audio, image } of list) {
          if (sources.has(key)) continue;
          if (superseded()) { await discard(); return dropped; }
          const file = await o.openSource(key);
          const s = image ? await openStill(key, file) : await (audio ? openAudioSource : openMedia)(mb, file, { needSinks: true });
          opened.set(key, s); pendingInputs++;
          if (!image) openedInfo.push({ ...s.info, sizeBytes: file.size });
        }
      }
      if (superseded()) { await discard(); return dropped; }
      // 2. 再生を止める。待っている間に始まった再生（押した直後の差し替え）も、続けて止める。
      // 抜けてから gen++ までは await しない（始まりかけの再生は、gen++ でやめさせる）
      while (state === 'playing') await haltRun();
      if (superseded()) { await discard(); return dropped; }
      resumeAfterSeek = false;
      gen++;
      // 3. 新しい映像の係で、差し替えたあとの位置のコマを描く（描けるまで前の絵を残す）
      const clampUs = (/** @type {number} */ t) => Math.max(0, Math.min(pl.durationUs, Math.round(t)));
      let t = clampUs(want === undefined ? posUs : want);
      const next = new Map(keys.map(k => [k, sources.get(k) ?? opened.get(k)]));
      setState('loading', 'playlist'); marked = true;
      nextVideo = createVideoEngine({ canvas: o.canvas, playlist: pl, sources: next, windowOpt, keepPicture: true, stills: stillsFor(pl, next), ...textParts });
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
      record('playlistChanges', { ms: Math.round((now() - start) * 10) / 10, opened: openedCount, closed, clips: pl.clips.length, drawn: !!res.drawn });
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
  /** 今の AudioContext を閉じて手放す（作り直すのは ensureContext）。待たない。 @param {string} reason */
  function dropContext(reason) {
    if (!ctx) return;
    const old = ctx;
    old.onstatechange = null;
    if (graph) { graph.dispose(); graph = null; }
    ctx = null; stale = null;
    const p = (async () => old.close())().catch(() => {});
    closings.add(p);
    void p.then(() => closings.delete(p));
    rebuilt.push(reason);
    stats.contextRebuilds.push({ code: reason, atMs: Math.round(now() - t0ms) });
  }
  /**
   * 利用者の操作（ボタン）の中で、再生の前に呼ぶ。音の出口を用意する。画面が隠れたあと・音の中断のあとは、作り直す。
   * 再生が、映像の準備を待ってから始まるとき（押した操作の外になる）でも、音の出口だけは、押した操作の中で用意するため。
   */
  function prepareAudio() {
    if (destroyed || state === 'playing') return;
    if (stale) dropContext(stale);
    prepared = true;
    try { void ensureContext(); } catch (_) { /* 作れない理由は、play が知らせる */ }
  }
  /** 利用者の操作（ボタン）の中で呼ぶ。音の出口を作り直す（再生中なら止める）。位置・再生リストはそのまま。 */
  function resetAudio() {
    alive();
    if (state === 'playing' || (state === 'loading' && resumeAfterSeek)) void pause();
    if (ctx) dropContext('BUTTON');
    void ensureContext();
  }
  /** 次に再生を押したとき、音の出口を作り直す（画面が隠れたときに呼ぶ）。 @param {string} [reason] */
  function markAudioStale(reason = 'HIDDEN') { if (ctx && !stale) stale = reason; }

  function ensureContext() {
    if (ctx) return ctx.state === 'running' ? Promise.resolve() : Promise.resolve(ctx.resume()).catch(() => {});
    const c = createAudioContextInGesture({ AudioContextClass: opt.AudioContextClass, nav: opt.nav });
    ctx = c.context;
    const ac = /** @type {AudioContext} */ (ctx);
    stats.audioContext = {
      requestedSampleRate: c.requestedSampleRate, requestedRateAccepted: c.requestedRateAccepted, sampleRate: ac.sampleRate,
      baseLatency: typeof ac.baseLatency === 'number' ? ac.baseLatency : null, outputLatency: null, audioSession: c.audioSession
    };
    graph = createAudioGraph(ac, { meter: true });
    ac.onstatechange = onContextState;
    stats.contextStates.push({ state: ac.state, atMs: Math.round(now() - t0ms) });
    return c.resumePromise;
  }

  function onContextState() {
    if (!ctx) return;
    stats.contextStates.push({ state: ctx.state, atMs: Math.round(now() - t0ms) });
    if (ctx.state === 'running' && stale === 'RESUME_TIMEOUT') stale = null; // resume() が遅かっただけ。動き出した出口は捨てない
    if (ctx.state === 'suspended' || /** @type {string} */ (ctx.state) === 'interrupted') { resumeAfterSeek = false; markAudioStale('INTERRUPTED'); }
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
    if (stale && !prepared) dropContext(stale);
    prepared = false;
    const resumed = ensureContext(); // ここまで同期（iPad の決まり）
    if (posUs >= playlist.durationUs) posUs = 0;
    const myGen = ++gen;
    setState('loading');
    const context = ctx;
    /** @type {any} */ let timer;
    const inTime = await Promise.race([resumed.then(() => true), new Promise(r => { timer = setTimeout(() => r(false), RESUME_WAIT_MS); })]);
    clearTimeout(timer);
    // resume() が返らない出口は、次に押したときに作り直す（押し直しや一時停止が先に来ていても、印は付ける）
    if (!inTime && ctx && ctx === context && ctx.state !== 'running') markAudioStale('RESUME_TIMEOUT');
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
    /** この再生の記録（下で作る） @type {any} */ let mine = null;
    feeder = createAudioMixFeeder({
      onUnclosed: () => { if (mine) mine.readersUnclosed++; },
      playlist: pl, outputRate: ac.sampleRate, anchor, graph: /** @type {any} */ (graph), sources: /** @type {any} */ (sources), startUs: posUs,
      earliestContextTime: () => ac.currentTime + LATE_MARGIN_SEC,
      onError: e => { if (gen === myGen) void failRun(e); }
    });
    for (const f of feeders) if (!f.openReaders) feeders.delete(f);
    feeders.add(feeder);
    /** @type {ReturnType<typeof createVideoEngine>} */ (video).resetRun();
    run = { startUs: posUs, anchorContextTime: anchor.contextTime, startedAtMs: Math.round(now() - t0ms), endedBy: null, endUs: null, contextRebuilds: rebuilt, peak: null, readersUnclosed: 0 };
    mine = run;
    rebuilt = [];
    startedAtSec = ac.currentTime;
    pumped = { ms: now(), contextTime: ac.currentTime, stillMs: 0, told: false };
    record('runs', run);
    setState('playing');
    void feeder.fillTo(Math.min(pl.durationUs, posUs + windowOpt.lookaheadUs));
    pumpTimer = setInterval(() => pump(myGen), PUMP_INTERVAL_MS);
    rafId = requestAnimationFrame(() => frame(myGen));
  }

  /** 音を鳴らせないことを、記録して知らせる。 @param {string} code */
  function tellSoundLost(code) {
    stats.errors.push({ code, message: '', atMs: Math.round(now() - t0ms) });
    emit({ type: 'sound-lost', code });
  }
  /** 出口の手前まで届いた音の大きさ（この再生の中の最大）を、記録に入れる。 */
  function measure() {
    if (!run || !graph || !ctx) return;
    const p = graph.peak(ctx.currentTime - startedAtSec);
    if (p !== null) run.peak = Math.max(run.peak ?? 0, Math.round(p * 1e4) / 1e4);
  }

  /** @param {number} myGen */
  function pump(myGen) {
    if (gen !== myGen || state !== 'playing' || !feeder || !anchor || !ctx || !playlist) return;
    const t = now(), stepMs = t - pumped.ms;
    pumped.stillMs = ctx.currentTime > pumped.contextTime ? 0 : pumped.stillMs + Math.min(PUMP_INTERVAL_MS * 2, stepMs); // 画面の処理が重くて間が空いた分は数えない
    pumped.ms = t; pumped.contextTime = ctx.currentTime;
    if (ctx.state === 'running' && pumped.stillMs >= (ctx.currentTime > 0 ? CLOCK_WAIT_MS : CLOCK_START_WAIT_MS)) { // 時計が止まると、映像も進まない。止めて、次に押したときに作り直す
      markAudioStale('CLOCK_STOPPED');
      const stopped = pause();
      tellSoundLost('AUDIO_CLOCK_STOPPED');
      void stopped;
      return;
    }
    measure();
    const nowUs = timelineUsAt(anchor, ctx.currentTime);
    if (feeder.watch(nowUs, stepMs) && !pumped.told) { pumped.told = true; tellSoundLost('AUDIO_STALLED'); } // 映像と、ほかの列は続ける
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
    let r;
    try { r = video.tick(t); } catch (e) { if (gen === myGen) void failRun(e); return; }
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
    const fromPrerender = !!video && video.showsPrerendered();
    const v0 = video; // 待っている間に setPlaylist が差し替えても、止めるのはこの再生の係
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    if (pumpTimer !== null) { clearInterval(pumpTimer); pumpTimer = null; }
    measure();
    if (graph) graph.stopAll();
    const f = feeder, s = f ? f.scheduler : null, r = run;
    feeder = null; run = null;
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
      if (vs && vs.mixFramesMax) r.mixFramesMax = vs.mixFramesMax; // 混ざる時間に手元に持ったコマの最大
    }
    anchor = null;
    // 映像の読み手は、音の片付けを待たずに、今ここで手放す（stop の最初の同期の部分）。
    // 音が先だと、待っている間に始まった次のシークの読み手まで閉じてしまい、絵が黒くなる。
    const p = Promise.allSettled([v0 ? v0.stop() : null, f ? f.stop() : null, prerender.stop()]);
    stops.add(p);
    void p.then(() => stops.delete(p));
    if (fromPrerender && ['pause', 'ended', 'interrupted'].includes(reason)) void showReal();
    await stopsSettled();
  }

  /** 止まったときの絵が、作っておいた映像なら、本物で描き直す（VS-100）。シークや再生が来たら、そちらに任せる。 */
  async function showReal() {
    const req = seekReq, g0 = gen, stale = () => seekReq !== req || gen !== g0 || destroyed;
    await stopsSettled();
    if (stale() || !video || !playlist) return;
    try { await video.showAt(Math.min(posUs, playlist.durationUs), stale); } catch (e) { if (!stale()) fail(e); }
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
    record('seeks', { toUs: t, firstFrameMs: Math.round((now() - start) * 10) / 10, drawn: !!res.drawn, whilePlaying: wasPlaying });
    if (resume && ctx && ctx.state === 'running' && t < playlist.durationUs) startRun();
    else setState(t >= playlist.durationUs ? 'ended' : 'paused');
  }

  async function destroy() {
    if (destroyed) return;
    destroyed = true;
    playlistReq++;
    resumeAfterSeek = false;
    posUs = getTimeUs();
    await stopRun('destroy');
    await Promise.allSettled([...playlistRunning]); // 途中の差し替えが、自分で開いたものを閉じるのを待つ
    await disposeSources();
    await prerender.dispose();
    if (lookScene) { lookScene.dispose(); lookScene = null; }
    if (graph) { graph.dispose(); graph = null; }
    if (ctx) { const c = ctx; c.onstatechange = null; closings.add((async () => c.close())().catch(() => {})); }
    if (closings.size) { // 閉じ終わらない AudioContext（中断の途中など）があっても、片付けを止めない
      /** @type {any} */ let timer;
      await Promise.race([Promise.all(closings), new Promise(r => { timer = setTimeout(r, opt.stopWaitMs ?? STOP_WAIT_MS); })]);
      clearTimeout(timer);
    }
    state = 'idle';
    emit({ type: 'state', state: 'idle', reason: 'destroyed', timeUs: posUs });
    listener = null;
  }

  /** 描き直しの失敗（GPU）は、知らせて false を返す。 @param {() => boolean} draw */
  function repaintSafely(draw) { try { return draw(); } catch (e) { fail(e); return false; } }

  return {
    /** 写真の絵を手放す（書き出しの間は、書き出しの側が自分で持つ。次に描くときに作り直す）。 */
    releaseStills: () => stills.clear(),
    load, setPlaylist, play, pause, seek, destroy, getTimeUs, prepareAudio, resetAudio, markAudioStale,
    getState: () => state,
    /** 再生中の、左右の音の大きさ [L, R]（画面の音量メーター用。0〜）。再生していなければ null。 */
    getLevels: () => (state === 'playing' && graph && graph.levels ? graph.levels() : null),
    /** 文字の見本を出す（null で元に戻す）。差し替え（setPlaylist）で消える。 @param {any} tracks @returns {boolean} 今の絵の上に描き直せたか（false なら、シークし直すと出る） */
    setTextPreview: tracks => !destroyed && !!video && repaintSafely(() => /** @type {any} */ (video).setTextPreview(tracks)),
    /** 文字の形を読み終わったときなどに、今の絵の上に描き直す。 @returns {boolean} */
    repaint: () => !destroyed && !!video && repaintSafely(() => /** @type {any} */ (video).repaint()),
    /** 重ねた写真（transform）か、場面・重ねた物の位置と大きさ（override）の見本を出す（null で元に戻す）。差し替えで消える。 @param {{clipId: string, transform?: any, override?: any}|null} preview */
    setOverlayPreview: preview => !destroyed && !!video && repaintSafely(() => /** @type {any} */ (video).setOverlayPreview(preview)),
    getPlaylist: () => playlist,
    /** 作っておいた映像を渡す（null で外す）。持ち主はこの engine になり、替えるとき・destroy で閉じる。 @param {import('../prerender/player.js').Part|null} part */
    setPrerender: part => { if (destroyed) { if (part) part.close(); } else prerender.use(part); },
    /** 作っておいた映像が、読めなくなったか */
    prerenderBroken: () => prerender.isBroken(),
    /** 今の絵が、作っておいた映像のものか */
    usingPrerender: () => !!video && video.showsPrerendered(),
    /** @param {((ev: any) => void)|null} fn */
    setListener(fn) { listener = typeof fn === 'function' ? fn : null; },
    getStats: () => { if (run && feeder) { measure(); run.audio = feeder.stats(); } return JSON.parse(JSON.stringify({ ...stats, closedContext: ctx ? ctx.state === 'closed' : null })); },
    /** 残っている資源の数（片付けの確認用）。 */
    getResources: () => ({
      audioNodes: graph ? graph.count() : 0, audioReaders: [...feeders].reduce((n, f) => n + f.openReaders, 0), framesHeld: (video ? video.framesHeld() : 0) + prerender.held().frames, readers: (video ? video.readersCount() : 0) + prerender.held().readers,
      inputs: sources.size + pendingInputs + prerender.held().inputs, raf: rafId !== null ? 1 : 0, timers: pumpTimer !== null ? 1 : 0,
      audioContext: ctx ? ctx.state : 'none',
      ...(stills.held() ? { stills: stills.held() } : {}) // 写真があるときだけ
    })
  };
}
