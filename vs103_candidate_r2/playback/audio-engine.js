// Web Audio で鳴らす部分（ブラウザー専用）。AudioContext と OfflineAudioContext のどちらでも動く（音の連続性の自動確認のため）。
// - AudioContext は利用者の操作（ボタンを押したとき）の中で作る・再開する（createAudioContextInGesture）。
// - 1 つのかたまりは 1 つの AudioBufferSourceNode で start(when, offset, duration)。鳴らし終わったら繋ぎを外して参照を捨てる。
// - モノラルは左右の両方に 0.7071 倍（GainNode → ChannelMerger の 0・1 番）。ステレオはそのまま。ほかは止める（schedule.js の channelPlan）。
// - 音は先読み幅の分だけ取り出す（AudioBufferSink.buffers(開始, 終わり) を少しずつ読む。ファイル全体を一度に取り出さない）。
import { audioLanes, readFromUs, restUsOf, writePart } from './audio-level.js';
import { PlaybackError } from './errors.js';
import { GUARD_SAMPLES } from './guard.js';
import { clipJunctions, mergeLane } from './audio-runs.js';
import { clipAudioOf } from './speed-audio.js';
import { createAudioScheduler, sampleAtOrAfter } from './schedule.js';
import { summarize } from './stats.js';
import { isSpeedChanged } from '../project/index.js';

const REQUESTED_SAMPLE_RATE = 48000;

/**
 * かたまりの前後に足す「補間用のサンプル」の数。Web Audio はサンプルの間（元と出力のサンプルレートが違うとき・位置が半端なとき）を
 * 補間するので、かたまりの端では隣のかたまりのサンプルが要る。隣のかたまりの頭・尻をこの数だけ写して足す（鳴らす長さは変えない）。
 * 隣が無いとき（音の最初・最後）は端のサンプルを繰り返す。headless Chromium の OfflineAudioContext で、足さないと
 * かたまりの継ぎ目で 1 サンプル 0 になることを確認した。
 */
export { GUARD_SAMPLES };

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
 * 鳴らす部分を、出力のサンプルレートのステレオで作る（書き出しと同じ writePart）。チャンネルの係数・音量・フェードも掛けてある。
 * 終わりに 1 サンプル余分に作る（start の時刻を少し前にずらしてあるので、最後のサンプルの補間に、次のサンプルが要る）。
 * @param {BaseAudioContext} context @param {{buffer: AudioBuffer, p: import('./schedule.js').Placement, plan: {layout: 'mono'|'stereo', gain: number}}} part @param {number} R @param {((n: number) => number)|null} level
 */
export function renderPart(context, part, R, level) {
  const { startSample: from, endSample: to } = part.p, out = context.createBuffer(2, to - from + 1, R);
  const checked = part.plan.layout === 'mono' ? 1 : 2;
  if (part.buffer.numberOfChannels !== checked) throw new PlaybackError('CHANNEL_LAYOUT_UNSUPPORTED', 'かたまりのチャンネル数（' + part.buffer.numberOfChannels + '）が最初に調べた構成（' + part.plan.layout + '）と違う');
  writePart([out.getChannelData(0), out.getChannelData(1)], from, from, to + 1, part, R, level);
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

/** 音の大きさを見る幅（サンプル）。48 kHz で約 0.34 秒。見る間隔（engine.js の PUMP_INTERVAL_MS = 0.25 秒）より長くして、見落とさない。 */
const METER_SAMPLES = 16384;
/** @param {BaseAudioContext} context @param {AudioNode} from */
function createMeter(context, from) {
  try {
    const node = context.createAnalyser(), data = new Float32Array(METER_SAMPLES);
    node.fftSize = METER_SAMPLES;
    from.connect(node);
    return {
      peak(/** @type {number} */ sinceSec) {
        try { node.getFloatTimeDomainData(data); } catch (_) { return null; }
        let max = 0;
        for (let i = Math.max(0, METER_SAMPLES - Math.floor(sinceSec * context.sampleRate)); i < METER_SAMPLES; i++) { const v = Math.abs(data[i]); if (v > max) max = v; }
        return max;
      },
      dispose() { try { node.disconnect(); } catch (_) { /* 既に外れている */ } }
    };
  } catch (_) { return null; } // 見られない端末でも、音は鳴らす
}

/**
 * 出力のつなぎ（主音量 → destination）と、かたまりを鳴らす処理。
 * @param {BaseAudioContext} context @param {{meter?: boolean}} [opt] meter: 出口の手前で、音の大きさを見る（記録用。音の通り道には入れず、横から見るだけ）
 */
export function createAudioGraph(context, opt = {}) {
  const master = context.createGain();
  master.channelCount = 2;
  master.channelCountMode = 'explicit';
  master.channelInterpretation = 'speakers';
  master.connect(context.destination);
  const meter = opt.meter ? createMeter(context, master) : null;
  /** 画面の音量メーター用の、左右の見張り。呼ばれるまで作らない @type {{nodes: AudioNode[], sides: AnalyserNode[], data: Float32Array<ArrayBuffer>}|null|undefined} */
  let stereo;
  /** 左右それぞれの、今の音の大きさ（直近の約 0.04 秒の最大）。見られなければ null。音の通り道には入れず、横から見るだけ。 */
  function levels() {
    if (stereo === undefined) {
      try {
        const splitter = context.createChannelSplitter(2), sides = [context.createAnalyser(), context.createAnalyser()];
        master.connect(splitter);
        sides.forEach((a, i) => { a.fftSize = 2048; splitter.connect(a, i); });
        stereo = { nodes: [splitter, ...sides], sides, data: new Float32Array(2048) };
      } catch (_) { stereo = null; } // 見られない端末でも、音は鳴らす
    }
    if (!stereo) return null;
    const { sides, data } = stereo;
    return sides.map(a => {
      try { a.getFloatTimeDomainData(data); } catch (_) { return 0; }
      let max = 0;
      for (const v of data) { const x = Math.abs(v); if (x > max) max = x; }
      return max;
    });
  }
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

  function dispose() { stopAll(); if (meter) meter.dispose(); for (const n of stereo ? stereo.nodes : []) { try { n.disconnect(); } catch (_) { /* 既に外れている */ } } stereo = null; try { master.disconnect(); } catch (_) { /* 既に外れている */ } }

  return {
    context, master, play, stopAll, dispose, levels,
    /** 今、出口の手前にある音の大きさ（近い sinceSec 秒の中の最大。0〜）。見られなければ null。 @param {number} sinceSec */
    peak: sinceSec => (meter ? meter.peak(sinceSec) : null),
    count: () => active.size, stats: () => ({ started, finished, active: active.size })
  };
}

/**
 * @typedef {{sink: {buffers: (start: number, end: number) => AsyncIterable<{buffer: AudioBuffer, timestamp: number, duration: number}>},
 *   originUs: number, plan: {layout: 'mono'|'stereo', gain: number}}} AudioSource
 *   originUs: 元動画の正規化した時刻 0 に当たる、Mediabunny の時刻（整数マイクロ秒）。
 */

/** 1 列で、同時に開く音の取り出し（解読器）の上限: 今のクリップと、次のクリップ。 */
export const MAX_OPEN_READERS = 2;
/** 取り出しが止まったとみなすまで待つ時間（ミリ秒）と、そのとき鳴らす予定がこれより残っていれば、まだ待つ長さ。実験的な初期値。 */
export const STALL_WAIT_MS = 1500;
export const STALL_LEFT_US = 2000000;
/** 作り直したあとは、もっと長く待つ（ミリ秒。準備に時間がかかるだけの解読器を、止まったと間違えて黙らせない）。実験的な初期値。 */
export const STALL_RETRY_WAIT_MS = 5000;
/** その列で、まだ 1 かたまりも受け取っていない間だけ、上の 2 つに足す長さ（ミリ秒。最初は 4 秒、作り直したあとは 7.5 秒。解読器の準備が 5.5 秒かかる端末でも、丸ごと無音にしない）。実験的な初期値。 */
export const STALL_FIRST_EXTRA_MS = 2500;
/** 作り直したあと、この長さ（秒）の音が鳴ったら、次に止まったときも作り直す。実験的な初期値。 */
export const REBUILD_RESET_SEC = 5;
/** 1 回の再生で作り直す回数の上限（全部の列の合計）。実験的な初期値。 */
export const MAX_REBUILDS = 5;
/** 見張りの間隔が空いても（画面の処理が重いとき）、1 回に数えるのはここまで（ミリ秒）。 */
const STALL_STEP_MS = 500;
/** 取り出しを閉じるのを待つ上限（ミリ秒）。閉じるよう頼むのは、待つ前に済んでいる。 */
const CLOSE_WAIT_MS = 300;
/** 再生を止めるとき、動いている取り出しが閉じ終わるのを待つ上限（ミリ秒）。 */
const STOP_CLOSE_WAIT_MS = 1000;
/** 閉じるよう頼んでから、部品が解読器を本当に閉じるまでの見込み（ミリ秒）。それまでは、開いていると数える。 */
const CLOSE_SETTLE_MS = 20;
/** 遅れているときに見込む準備の時間: 近い 5 回の真ん中と、直前の 1 回の長い方。長くてもここまで（ミリ秒）。 */
const PREP_GUESS_MAX_MS = 2000;

/** 終わるか、上限まで待つ（例外にしない）。 @param {Promise<any>} p @param {number} ms @returns {Promise<void>} */
const atMost = (p, ms) => new Promise(r => { const t = setTimeout(r, ms), end = () => { clearTimeout(t); r(); }; p.then(end, end); });

/** 全部の列の、取り出し（解読器）の数と準備の時間。 */
export const createReaderUsage = (/** @type {(() => void)|undefined} */ onUnclosed = undefined) => ({ open: 0, max: 0, opened: 0, rebuilds: 0, /** @type {number[]} */ prepMs: [], onUnclosed });

/**
 * 音のかたまりを先読みして並べる係。fillTo(targetUs) で、タイムラインの targetUs まで鳴らす予定を作る（同時に 1 つだけ動く）。
 * - 今のクリップを読んでいる間に、次のクリップの準備を始める（同時に MAX_OPEN_READERS まで）。
 * - 遅れたら、もう過ぎたクリップは開かずに飛ばし、準備の時間を見込んで、間に合う所から読む。
 * - 取り出しが返ってこないとき（watch で見つける）は、捨てて作り直す。作り直したあと REBUILD_RESET_SEC 秒分が鳴る前にまた止まるか、
 *   合計が MAX_REBUILDS を超えるなら、この列はあきらめる。
 * @param {{playlist: import('./playlist.js').Playlist, scheduler: ReturnType<typeof import('./schedule.js').createAudioScheduler>,
 *   graph: ReturnType<typeof createAudioGraph>, sources: Map<string, {audio: AudioSource|null}>, startUs: number,
 *   earliestContextTime?: () => number|undefined, onError?: (e: unknown) => void, original?: boolean,
 *   levelFor?: (clipIndex: number, R: number) => (((n: number) => number)|null), mixFor?: (clipIndex: number) => ({from: number[], k: number[]}|null), usage?: ReturnType<typeof createReaderUsage>}} o
 *   usage: 全部の列で共有する数（取り出しの数・作り直しの回数）
 *   levelFor: クリップの倍率（無ければ 1 倍）。original: false は BGM（手前から解読して捨てる）
 */
export function createAudioFeeder(o) {
  const clips = o.playlist.clips, R = o.scheduler.outputRate, original = o.original !== false, usage = o.usage || createReaderUsage();
  let clipIndex = clips.findIndex(c => c.timelineEndUs > o.startUs);
  if (clipIndex < 0) clipIndex = clips.length;
  let scheduledUntilUs = o.startUs, targetUs = o.startUs;
  let stopped = false, active = false;
  /** @type {Promise<void>} */
  let running = Promise.resolve();
  let chunks = 0, scheduledSamples = 0, lateSamples = 0, sourceGapSamples = 0, silentClips = 0, skippedClips = 0, gaveUp = false;
  /** rebuilds: 続けて作り直した回数（音が REBUILD_RESET_SEC 秒分鳴ったら 0 に戻す）。rebuiltTotal: この列で作り直した数。sinceRebuild: 作り直してから並べたサンプル */
  let rebuilds = 0, rebuiltTotal = 0, sinceRebuild = 0, received = false;

  /** @typedef {{index: number, audio: AudioSource, fromUs: number, iter: AsyncIterator<any>, ahead: Promise<any>|null, live: boolean, closing: Promise<void>, freed: Promise<void>}} Reader ahead: 先に頼んだ、最初のかたまり */
  /** 開いている取り出し（閉じるよう頼んで、まだ終わっていないものも） @type {Set<Reader>} */
  const readers = new Set();
  /** 今のクリップ・次のクリップ @type {Reader|null} */
  let cur = null;
  /** @type {Reader|null} */
  let next = null;
  /** 今のクリップで、1 つでも鳴らす予定を作ったか */
  let sounded = false;
  /** この列の、近い準備の時間（ミリ秒） @type {number[]} */
  const recent = [];
  /** かたまりを待っているとき、待つのをやめさせる @type {(() => void)|null} */
  let wakeUp = null;
  let waitedMs = 0, waitFrom = 0;

  // 速さを変えた場面は、audioLanes が替えた形（stretch）なら伸び縮みした音。muted と、替えていない速さ違いは無音
  const audioOf = (/** @type {any} */ clip) => { const s = o.sources.get(clip.sourceKey); return s && !clip.muted && !isSpeedChanged(clip) ? clipAudioOf(s.audio, clip) : null; };
  const membersOf = (/** @type {any} */ clip) => clip.members || 1;
  /** もう間に合わない線（タイムラインの時刻）。時計が無ければ、間に合わないものは無い。 */
  function nowUs() {
    const t = o.earliestContextTime ? o.earliestContextTime() : undefined;
    return t === undefined ? -Infinity : Math.floor(o.scheduler.sampleAtContextTime(t) * 1e6 / R);
  }
  /** 今から開いて間に合う線。 */
  function reachUs() {
    const v = recent.slice().sort((a, b) => a - b);
    return nowUs() + Math.round(Math.min(PREP_GUESS_MAX_MS, v.length ? Math.max(v[v.length >> 1], recent[recent.length - 1]) : 0) * 1000);
  }

  /** @param {number} index @param {number} fromUs タイムラインの時刻 @returns {Reader} */
  function open(index, fromUs) {
    const clip = clips[index], audio = /** @type {AudioSource} */ (audioOf(clip));
    const fromSourceUs = readFromUs(clip.sourceInUs + (fromUs - clip.timelineStartUs), original);
    const iter = audio.sink.buffers((audio.originUs + fromSourceUs) / 1e6, (audio.originUs + clip.sourceOutUs) / 1e6)[Symbol.asyncIterator]();
    /** @type {Reader} */
    const r = { index, audio, fromUs, iter, ahead: null, live: true, closing: Promise.resolve(), freed: Promise.resolve() };
    readers.add(r);
    usage.open++; usage.opened++; usage.max = Math.max(usage.max, usage.open);
    const t0 = performance.now();
    r.ahead = pull(r).then(x => { if (r.live && x.r) { const ms = performance.now() - t0; usage.prepMs.push(ms); recent.push(ms); if (recent.length > 5) recent.shift(); } return x; });
    return r;
  }
  /** 次のかたまりを頼む。失敗も値で返す（待つ前に失敗しても、行き先のない例外にしない）。 @param {Reader} r @returns {Promise<{r?: any, e?: unknown}>} */
  const pull = r => (async () => r.iter.next())().then(v => ({ r: v }), e => ({ e }));
  /** @param {Reader} r */
  function forget(r) { r.live = false; if (readers.delete(r)) usage.open--; }
  /** 閉じる。頼むのはその場で、待つのは上限まで。 @param {Reader|null} r @returns {Promise<void>} */
  function close(r) {
    if (!r) return Promise.resolve();
    if (r.live) {
      r.live = false;
      r.closing = (async () => { try { await r.iter.return?.(undefined); } catch (_) { /* 片付けの失敗は無視 */ } await new Promise(f => setTimeout(f, CLOSE_SETTLE_MS)); })();
      // 閉じ終わらないものは、上限まで待ったら数から外す（場所をふさいで、あとの音を遅らせない）。空いたら、待たせていた次の準備を始める
      let closed = false;
      void r.closing.then(() => { closed = true; });
      // 閉じ終わらないまま数から外したことは、知らせる（解読器が残って積もっているかを、記録で分けるため。VS-51）
      r.freed = atMost(r.closing, CLOSE_WAIT_MS).then(() => { if (!closed && usage.onUnclosed) usage.onUnclosed(); forget(r); if (cur && !stopped) prepareNext(); });
    }
    return r.freed;
  }
  /** かたまりを待つ。止める・作り直すときは null で返る。 @param {Promise<any>} p @returns {Promise<any>} */
  async function wait(p) {
    waitedMs = 0; waitFrom = performance.now();
    const x = await new Promise(r => { wakeUp = () => r(null); p.then(r); });
    wakeUp = null;
    return x;
  }

  /** @type {{buffer: AudioBuffer, sourceStartUs: number, restUs: number, clipIndex: number, audio: AudioSource}|null} 次のかたまりを待っているかたまり */
  let pending = null;
  /** @type {AudioBuffer|null} 同じクリップで直前に鳴らしたかたまり（補間用のサンプルの元） */
  let lastBuffer = null;

  /** 待っているかたまりを鳴らす（次のかたまりの頭を補間用に使う）。 @param {AudioBuffer|null} nextBuffer */
  function flush(nextBuffer) {
    const q = pending;
    pending = null;
    if (!q) return;
    const earliest = o.earliestContextTime ? o.earliestContextTime() : undefined, before = o.scheduler.cursorOf(q.clipIndex);
    const p = o.scheduler.place(q.clipIndex, { sourceStartUs: q.sourceStartUs, restUs: q.restUs, sampleRate: q.buffer.sampleRate, frames: q.buffer.length }, earliest === undefined ? {} : { earliestContextTime: earliest });
    if (p) {
      const padded = padBuffer(o.graph.context, q.buffer, lastBuffer, nextBuffer), level = o.levelFor ? o.levelFor(q.clipIndex, R) : null, mix = o.mixFor ? o.mixFor(q.clipIndex) : null;
      // 出力と同じサンプルレートで、音量も変えないなら、そのまま鳴らす。ほかは、書き出しと同じ式で作ってから鳴らす
      if (!level && !mix && q.buffer.sampleRate === R) o.graph.play(padded, p, q.audio.plan, GUARD_SAMPLES);
      else o.graph.play(renderPart(o.graph.context, { buffer: padded, p, plan: q.audio.plan, mix }, R, level), { ...p, offset: 0 }, { layout: 'stereo', gain: 1 });
      chunks++; sounded = true; sinceRebuild += p.endSample - p.startSample; scheduledSamples += p.endSample - p.startSample; lateSamples += p.lateSamples; sourceGapSamples += p.gapSamples;
    } else lateSamples += o.scheduler.cursorOf(q.clipIndex) - before; // 全部、間に合わなかった
    lastBuffer = q.buffer;
  }

  /** 今のクリップを終えて、次へ。late: 残りは間に合わなかった。 @param {boolean} late */
  function advance(late) {
    const clip = clips[clipIndex];
    if (late) { lateSamples += o.scheduler.skipTo(clipIndex, o.scheduler.bounds[clipIndex].end); if (!sounded) skippedClips += membersOf(clip); }
    scheduledUntilUs = Math.max(scheduledUntilUs, clip.timelineEndUs);
    lastBuffer = null; sounded = false; clipIndex++;
  }

  /** 次に鳴らすクリップの準備を始める（先読みの範囲の中だけ）。 */
  function prepareNext() {
    if (next || readers.size >= MAX_OPEN_READERS) return;
    for (let j = clipIndex + 1; j < clips.length && clips[j].timelineStartUs < targetUs; j++) {
      const reach = reachUs();
      if (!audioOf(clips[j]) || clips[j].timelineEndUs <= reach) continue;
      try { next = open(j, Math.max(clips[j].timelineStartUs, reach)); } catch (_) { /* そのクリップの番が来たときに知らせる */ }
      return;
    }
  }

  /** 今のクリップの取り出しを用意する。間に合わなければ飛ばして false。 */
  async function prepareCurrent() {
    const clip = clips[clipIndex];
    sounded = false;
    if (next && next.index === clipIndex) {
      const r = next;
      next = null;
      if (clip.timelineEndUs <= nowUs()) { advance(true); void close(r); return false; }
      cur = r;
    } else {
      const reach = reachUs();
      if (clip.timelineEndUs <= reach) { advance(true); return false; }
      if (readers.size >= MAX_OPEN_READERS) { // 閉じ終わるのを待つ
        await Promise.race([...readers].filter(r => !r.live).map(r => r.freed));
        if (stopped) return false;
      }
      cur = open(clipIndex, Math.max(scheduledUntilUs, reach));
    }
    if (cur.fromUs > scheduledUntilUs) { lateSamples += o.scheduler.skipTo(clipIndex, sampleAtOrAfter(cur.fromUs, R)); scheduledUntilUs = cur.fromUs; }
    lastBuffer = null;
    return true;
  }

  async function run() {
    while (!stopped && scheduledUntilUs < targetUs && clipIndex < clips.length) {
      const clip = clips[clipIndex];
      if (scheduledUntilUs < clip.timelineStartUs) { scheduledUntilUs = clip.timelineStartUs; continue; } // 隙間は無音
      if (!audioOf(clip)) { silentClips += membersOf(clip); advance(false); continue; } // 音の無い動画は無音
      if (!cur && !(await prepareCurrent())) continue;
      const it = /** @type {Reader} */ (/** @type {unknown} */ (cur));
      prepareNext();
      const first = !!it.ahead, x = await wait(it.ahead || pull(it));
      it.ahead = null;
      if (stopped) return;
      if (x === null) { // 止まったので捨てる（続きは、並べ終えた所から開き直す）
        flush(null);
        if (first) usage.prepMs.push(Math.round(waitedMs)); // 最初のかたまりが来ないまま捨てた。待った時間を残す
        const old = [cur, next];
        cur = null; next = null; lastBuffer = null;
        await Promise.all(old.map(close));
        continue;
      }
      if (x.e !== undefined) throw x.e;
      if (x.r.done) { flush(null); forget(it); cur = null; advance(false); continue; }
      received = true;
      const { buffer, timestamp } = x.r.value;
      const sourceStartUs = Math.round(timestamp * 1e6) - it.audio.originUs;
      flush(buffer);
      pending = { buffer, sourceStartUs, restUs: restUsOf(timestamp, original), clipIndex, audio: it.audio };
      const chunkEndUs = clip.timelineStartUs + (sourceStartUs - clip.sourceInUs) + Math.round(buffer.length * 1e6 / buffer.sampleRate);
      scheduledUntilUs = Math.max(scheduledUntilUs, Math.min(chunkEndUs, clip.timelineEndUs));
      const late = clip.timelineEndUs <= nowUs();
      if (late || chunkEndUs >= clip.timelineEndUs) {
        flush(null);
        cur = null;
        advance(late);
        void close(it);
      }
    }
  }
  async function start() {
    try { await run(); } catch (e) { if (!stopped && o.onError) o.onError(e); } finally { active = false; }
  }

  return {
    /** タイムラインの targetUs まで並べる。前の呼び出しが動いていれば、その続きとして並べる。 @param {number} us */
    fillTo(us) {
      targetUs = Math.max(targetUs, us);
      if (!active && !stopped) { active = true; running = start(); }
      return running;
    },
    /** 止める。全部をその場で閉じるよう頼み、閉じ終わるのを待つ。止まっているらしいもの・前に捨てたものは、長く待たない。 */
    async stop() {
      const stuck = !!wakeUp && performance.now() - waitFrom >= STALL_WAIT_MS / 2, live = [...readers].filter(r => r.live);
      stopped = true; cur = null; next = null; pending = null;
      if (wakeUp) wakeUp();
      await Promise.all(live.map(r => { const soon = close(r); return stuck ? soon : atMost(r.closing, STOP_CLOSE_WAIT_MS); }));
    },
    /**
     * 取り出しが止まっていないか、決まった間隔で見る。@param {number} timeUs 今の時刻 @param {number} stepMs 前に見てからの時間
     * @returns {'rebuilt'|'failed'|null} rebuilt: 作り直した。failed: 作り直してもだめだった（この列は、もう鳴らさない）
     */
    watch(timeUs, stepMs) {
      if (!wakeUp || stopped) return null;
      waitedMs += Math.min(STALL_STEP_MS, stepMs);
      // 鳴った長さ = 作り直してから並べた分 − まだ鳴っていない先の分
      if (rebuilds && sinceRebuild / R - Math.max(0, scheduledUntilUs - timeUs) / 1e6 >= REBUILD_RESET_SEC) rebuilds = 0;
      if (waitedMs < (rebuilds ? STALL_RETRY_WAIT_MS : STALL_WAIT_MS) + (received ? 0 : STALL_FIRST_EXTRA_MS) || scheduledUntilUs - timeUs > STALL_LEFT_US) return null;
      const again = rebuilds === 0;
      const allowed = again && usage.rebuilds < MAX_REBUILDS;
      if (allowed) { rebuilds++; rebuiltTotal++; usage.rebuilds++; sinceRebuild = 0; } else { gaveUp = true; clipIndex = clips.length; }
      wakeUp();
      return allowed ? 'rebuilt' : 'failed';
    },
    get scheduledUntilUs() { return scheduledUntilUs; },
    get busy() { return active; },
    /** 開いている取り出しの数 */ get openReaders() { return readers.size; },
    stats: () => ({ chunks, lateSamples, sourceGapSamples, silentClips, scheduledSamples, skippedClips, rebuilds: rebuiltTotal, gaveUp })
  };
}

/**
 * 音の列（動画の音・BGM）を全部まとめた係。使い方は createAudioFeeder と同じ。列どうしは待ち合わない（1 列が止まっても、ほかは続く）。
 * @param {{playlist: import('./playlist.js').Playlist, outputRate: number, anchor: {contextTime: number, timelineUs: number}, graph: ReturnType<typeof createAudioGraph>,
 *   sources: Map<string, {audio: AudioSource|null}>, startUs: number, earliestContextTime?: () => number|undefined, onError?: (e: unknown) => void, onUnclosed?: () => void}} o
 *   onUnclosed: 取り出し（解読器）が閉じ終わらないまま、数から外すたびに呼ぶ（止めたあとに呼ぶこともある）
 */
export function createAudioMixFeeder(o) {
  const usage = createReaderUsage(o.onUnclosed);
  const lanes = audioLanes(o.playlist).map(lane => {
    const { playlist, levelFor, mixFor, groupOf } = mergeLane(lane), scheduler = createAudioScheduler({ playlist, outputRate: o.outputRate, anchor: o.anchor });
    return { scheduler, groupOf, original: lane.original, feeder: createAudioFeeder({ ...o, playlist, scheduler, sources: lane.silent ? new Map() : o.sources, original: lane.original, levelFor, mixFor, usage }) };
  });
  const main = lanes[0], starts = o.playlist.clips.map(c => sampleAtOrAfter(c.timelineStartUs, o.outputRate));
  // 動画の音の列。混ぜ合わせがあると 2 列になる（そのときは、つなぎ目の隙間・重なりは測らない。列をまたぐため）
  const originals = lanes.filter(l => l.original);
  const junctions = () => (originals.length === 1 ? clipJunctions(main.scheduler, main.groupOf, starts)
    : starts.slice(1).map((_, i) => ({ index: i + 1, intendedGapSamples: 0, gapSamples: null, overlapSamples: null })));
  const total = (/** @type {'lateSamples'|'scheduledSamples'|'skippedClips'|'rebuilds'} */ k) => lanes.reduce((n, l) => n + l.feeder.stats()[k], 0);
  const videoTotal = (/** @type {'chunks'|'sourceGapSamples'|'silentClips'} */ k) => originals.reduce((n, l) => n + l.feeder.stats()[k], 0);
  return {
    /** 動画の音の並べ方（つなぎ目の記録用。番号は、まとめる前のクリップ） */
    scheduler: { outputRate: o.outputRate, junctions },
    /** @param {number} targetUs */
    fillTo: targetUs => Promise.all(lanes.map(l => l.feeder.fillTo(targetUs))).then(() => {}),
    stop: () => Promise.all(lanes.map(l => l.feeder.stop())).then(() => {}),
    /** 全部の列を見る。あきらめた列があれば true。 @param {number} timeUs @param {number} stepMs */
    watch: (timeUs, stepMs) => lanes.map(l => l.feeder.watch(timeUs, stepMs)).includes('failed'),
    get busy() { return lanes.some(l => l.feeder.busy); },
    get openReaders() { return usage.open; },
    /** chunks・sourceGapSamples・silentClips は動画の音だけ。ほかは、BGM も足した数 */
    stats: () => ({
      ...main.feeder.stats(), chunks: videoTotal('chunks'), sourceGapSamples: videoTotal('sourceGapSamples'), silentClips: videoTotal('silentClips'), lateSamples: total('lateSamples'), scheduledSamples: total('scheduledSamples'), skippedClips: total('skippedClips'), rebuilds: total('rebuilds'),
      failedLanes: lanes.filter(l => l.feeder.stats().gaveUp).length, readersOpened: usage.opened, readersMax: usage.max, prepMs: summarize(usage.prepMs)
    })
  };
}
