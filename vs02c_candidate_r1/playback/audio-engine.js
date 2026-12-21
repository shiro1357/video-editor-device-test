// Web Audio で鳴らす部分（ブラウザー専用）。AudioContext と OfflineAudioContext のどちらでも動く（音の連続性の自動確認のため）。
// - AudioContext は利用者の操作（ボタンを押したとき）の中で作る・再開する（createAudioContextInGesture）。
// - 1 つのかたまりは 1 つの AudioBufferSourceNode で start(when, offset, duration)。鳴らし終わったら繋ぎを外して参照を捨てる。
// - モノラルは左右の両方に 0.7071 倍（GainNode → ChannelMerger の 0・1 番）。ステレオはそのまま。ほかは止める（schedule.js の channelPlan）。
// - 音は先読み幅の分だけ取り出す（AudioBufferSink.buffers(開始, 終わり) を少しずつ読む。ファイル全体を一度に取り出さない）。
import { PlaybackError } from './errors.js';

const REQUESTED_SAMPLE_RATE = 48000;

/**
 * かたまりの前後に足す「補間用のサンプル」の数。Web Audio はサンプルの間（元と出力のサンプルレートが違うとき・位置が半端なとき）を
 * 補間するので、かたまりの端では隣のかたまりのサンプルが要る。隣のかたまりの頭・尻をこの数だけ写して足す（鳴らす長さは変えない）。
 * 隣が無いとき（音の最初・最後）は端のサンプルを繰り返す。headless Chromium の OfflineAudioContext で、足さないと
 * かたまりの継ぎ目で 1 サンプル 0 になることを確認した。
 */
export const GUARD_SAMPLES = 4;

/**
 * かたまりの前後に補間用のサンプルを足した AudioBuffer を作る。
 * @param {BaseAudioContext} context
 * @param {AudioBuffer} buffer
 * @param {AudioBuffer|null} prev 直前のかたまり（同じ元音声で続くもの）。無ければ null
 * @param {AudioBuffer|null} next 直後のかたまり。無ければ null
 */
export function padBuffer(context, buffer, prev, next) {
  const G = GUARD_SAMPLES, L = buffer.length, ch = buffer.numberOfChannels;
  const out = context.createBuffer(ch, L + 2 * G, buffer.sampleRate);
  for (let c = 0; c < ch; c++) {
    const src = buffer.getChannelData(c), dst = out.getChannelData(c);
    dst.set(src, G);
    const p = prev && prev.numberOfChannels === ch && prev.sampleRate === buffer.sampleRate && prev.length >= G ? prev.getChannelData(c) : null;
    const n = next && next.numberOfChannels === ch && next.sampleRate === buffer.sampleRate && next.length >= G ? next.getChannelData(c) : null;
    for (let i = 0; i < G; i++) {
      dst[i] = p ? p[p.length - G + i] : src[0];
      dst[G + L + i] = n ? n[i] : src[L - 1];
    }
  }
  return out;
}

/**
 * 利用者の操作の中で呼ぶ（await の前に同期で AudioContext を作り、resume を呼ぶ）。
 * 可能なら sampleRate 48000 を頼み、だめなら既定で作る。実際のサンプルレートは返り値に入れる。
 * navigator.audioSession があれば type = 'playback' にする（無ければ何もしない）。
 * @param {{AudioContextClass?: any, nav?: any}} [o]
 */
export function createAudioContextInGesture(o = {}) {
  const nav = o.nav ?? (typeof navigator !== 'undefined' ? navigator : undefined);
  /** @type {'playback'|'unavailable'|'failed'} */
  let audioSession = 'unavailable';
  try {
    if (nav && nav.audioSession && 'type' in nav.audioSession) { nav.audioSession.type = 'playback'; audioSession = 'playback'; }
  } catch (_) { audioSession = 'failed'; }
  const AC = o.AudioContextClass ?? (typeof AudioContext !== 'undefined' ? AudioContext : /** @type {any} */ (globalThis).webkitAudioContext);
  if (!AC) throw new PlaybackError('NO_AUDIO_CONTEXT', 'このブラウザーでは AudioContext が使えない');
  let context, requestedRateAccepted = true;
  try { context = new AC({ sampleRate: REQUESTED_SAMPLE_RATE }); } catch (_) { requestedRateAccepted = false; context = new AC(); }
  const resumePromise = context.state === 'running' ? Promise.resolve() : Promise.resolve(context.resume()).catch(() => {});
  return { context, resumePromise, requestedSampleRate: REQUESTED_SAMPLE_RATE, requestedRateAccepted, sampleRate: context.sampleRate, audioSession };
}

/**
 * 出力のつなぎ（主音量 → destination）と、かたまりを鳴らす処理。
 * @param {BaseAudioContext} context
 */
export function createAudioGraph(context) {
  const master = context.createGain();
  master.channelCount = 2;
  master.channelCountMode = 'explicit';
  master.channelInterpretation = 'speakers';
  master.connect(context.destination);
  /** @type {Set<{src: AudioBufferSourceNode, nodes: AudioNode[]}>} */
  const active = new Set();
  let started = 0, finished = 0;

  /** @param {{src: AudioBufferSourceNode, nodes: AudioNode[]}} h */
  function release(h) {
    if (!active.delete(h)) return;
    h.src.onended = null;
    for (const n of h.nodes) { try { n.disconnect(); } catch (_) { /* 既に外れている */ } }
    h.nodes.length = 0;
    // @ts-ignore 参照を外す（バッファーのメモリーを手放す）
    h.src = null;
    finished++;
  }

  /**
   * @param {AudioBuffer} buffer
   * @param {import('./schedule.js').Placement} p
   * @param {{layout: 'mono'|'stereo', gain: number}} plan
   * @param {number} [guard] buffer の頭に足した補間用のサンプル数（offset をその分ずらす）
   */
  function play(buffer, p, plan, guard = 0) {
    if (buffer.numberOfChannels !== (plan.layout === 'mono' ? 1 : 2)) {
      throw new PlaybackError('CHANNEL_LAYOUT_UNSUPPORTED', 'かたまりのチャンネル数（' + buffer.numberOfChannels + '）が最初に調べた構成（' + plan.layout + '）と違う');
    }
    const src = context.createBufferSource();
    src.buffer = buffer;
    /** @type {AudioNode[]} */
    const nodes = [src];
    if (plan.layout === 'mono') {
      const g = context.createGain();
      g.channelCount = 1; g.channelCountMode = 'explicit'; g.channelInterpretation = 'discrete';
      g.gain.value = plan.gain;
      const merger = context.createChannelMerger(2);
      src.connect(g); g.connect(merger, 0, 0); g.connect(merger, 0, 1); merger.connect(master);
      nodes.push(g, merger);
    } else {
      src.connect(master);
    }
    const h = { src, nodes };
    active.add(h);
    src.onended = () => release(h);
    src.start(p.when, p.offset + guard / buffer.sampleRate, p.duration);
    started++;
    return h;
  }

  /** 予定していたものも含めて全部止めて捨てる。 */
  function stopAll() {
    for (const h of [...active]) { try { h.src.stop(); } catch (_) { /* 始まっていない等 */ } release(h); }
  }

  function dispose() { stopAll(); try { master.disconnect(); } catch (_) { /* 既に外れている */ } }

  return { context, master, play, stopAll, dispose, count: () => active.size, stats: () => ({ started, finished, active: active.size }) };
}

/**
 * @typedef {{sink: {buffers: (start: number, end: number) => AsyncIterable<{buffer: AudioBuffer, timestamp: number, duration: number}>},
 *   originUs: number, plan: {layout: 'mono'|'stereo', gain: number}}} AudioSource
 *   originUs: 元動画の正規化した時刻 0 に当たる、Mediabunny の時刻（整数マイクロ秒）。
 */

/**
 * 音のかたまりを先読みして並べる係。fillTo(targetUs) で、タイムラインの targetUs まで鳴らす予定を作る（同時に 1 つだけ動く）。
 * @param {{playlist: import('./playlist.js').Playlist, scheduler: ReturnType<typeof import('./schedule.js').createAudioScheduler>,
 *   graph: ReturnType<typeof createAudioGraph>, sources: Map<string, {audio: AudioSource|null}>, startUs: number,
 *   earliestContextTime?: () => number|undefined, onError?: (e: unknown) => void}} o
 */
export function createAudioFeeder(o) {
  const clips = o.playlist.clips;
  let clipIndex = clips.findIndex(c => c.timelineEndUs > o.startUs);
  if (clipIndex < 0) clipIndex = clips.length;
  let scheduledUntilUs = o.startUs;
  /** @type {AsyncIterator<any>|null} */
  let iter = null;
  let stopped = false;
  /** @type {Promise<void>|null} */
  let running = null;
  let calls = 0;
  let chunks = 0, lateSamples = 0, sourceGapSamples = 0, silentClips = 0;

  async function closeIter() {
    const it = iter; iter = null;
    if (it && typeof it.return === 'function') { try { await it.return(undefined); } catch (_) { /* 片付けの失敗は無視 */ } }
  }

  /** @type {{buffer: AudioBuffer, sourceStartUs: number, clipIndex: number, audio: AudioSource}|null} 次のかたまりを待っているかたまり */
  let pending = null;
  /** @type {AudioBuffer|null} 同じクリップで直前に鳴らしたかたまり（補間用のサンプルの元） */
  let lastBuffer = null;

  /** 待っているかたまりを鳴らす（次のかたまりの頭を補間用に使う）。 @param {AudioBuffer|null} nextBuffer */
  function flush(nextBuffer) {
    const q = pending;
    pending = null;
    if (!q) return;
    const earliest = o.earliestContextTime ? o.earliestContextTime() : undefined;
    const p = o.scheduler.place(q.clipIndex, { sourceStartUs: q.sourceStartUs, sampleRate: q.buffer.sampleRate, frames: q.buffer.length }, earliest === undefined ? {} : { earliestContextTime: earliest });
    if (p) {
      o.graph.play(padBuffer(o.graph.context, q.buffer, lastBuffer, nextBuffer), p, q.audio.plan, GUARD_SAMPLES);
      chunks++; lateSamples += p.lateSamples; sourceGapSamples += p.gapSamples;
    }
    lastBuffer = q.buffer;
  }

  /** @param {number} targetUs */
  async function run(targetUs) {
    while (!stopped && scheduledUntilUs < targetUs && clipIndex < clips.length) {
      const clip = clips[clipIndex];
      if (scheduledUntilUs < clip.timelineStartUs) { scheduledUntilUs = clip.timelineStartUs; continue; } // 隙間は無音
      const src = o.sources.get(clip.sourceKey);
      const audio = src ? src.audio : null;
      if (!audio) { silentClips++; scheduledUntilUs = clip.timelineEndUs; clipIndex++; continue; } // 音の無い動画は無音
      if (!iter) {
        const fromSourceUs = clip.sourceInUs + (scheduledUntilUs - clip.timelineStartUs);
        iter = audio.sink.buffers((audio.originUs + fromSourceUs) / 1e6, (audio.originUs + clip.sourceOutUs) / 1e6)[Symbol.asyncIterator]();
        lastBuffer = null;
      }
      const r = await iter.next();
      if (stopped) return;
      if (r.done) { flush(null); iter = null; lastBuffer = null; scheduledUntilUs = clip.timelineEndUs; clipIndex++; continue; }
      const { buffer, timestamp } = r.value;
      const sourceStartUs = Math.round(timestamp * 1e6) - audio.originUs;
      flush(buffer);
      pending = { buffer, sourceStartUs, clipIndex, audio };
      const chunkEndUs = clip.timelineStartUs + (sourceStartUs - clip.sourceInUs) + Math.round(buffer.length * 1e6 / buffer.sampleRate);
      scheduledUntilUs = Math.max(scheduledUntilUs, Math.min(chunkEndUs, clip.timelineEndUs));
      if (chunkEndUs >= clip.timelineEndUs) {
        flush(null);
        await closeIter(); lastBuffer = null; clipIndex++;
        scheduledUntilUs = Math.max(scheduledUntilUs, clip.timelineEndUs);
      }
    }
  }

  return {
    /** タイムラインの targetUs まで並べる。前の呼び出しが動いていれば、それが終わってから続ける。 @param {number} targetUs */
    fillTo(targetUs) {
      const prev = running || Promise.resolve();
      const id = ++calls;
      /** @type {Promise<void>} */
      const next = prev.then(() => (stopped ? undefined : run(targetUs))).catch(e => { if (!stopped && o.onError) o.onError(e); })
        .finally(() => { if (calls === id) running = null; });
      running = next;
      return next;
    },
    async stop() { stopped = true; await closeIter(); },
    get scheduledUntilUs() { return scheduledUntilUs; },
    get busy() { return running !== null; },
    stats: () => ({ chunks, lateSamples, sourceGapSamples, silentClips })
  };
}
