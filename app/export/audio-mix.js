// 書き出しの音を、窓ごとに作る。純粋な計算（Web Audio に触らない）。
// - 並べ方は再生と同じ createAudioScheduler（つなぎ目の隙間・重なり 0、モノラルは左右 0.7071 倍、隙間と音の無い動画は無音）。
// - 重ね方も再生と同じ部品（playback/audio-level.js）。動画の音の列に、BGM の列を足す。限度（±1）で止めるのは、全部を足したあとに 1 回だけ。
// - かたまりは 1 回だけ並べ、窓をまたぐものは次の窓まで持っておく。だから、窓の大きさを変えても結果は 1 サンプルも変わらない。
// - 出力（48 kHz か 44.1 kHz）と同じサンプルレートの素材はそのまま写す。ほかは、再生と同じく前後のかたまりのサンプルを足して（padBuffer）、サンプルの間を補間する。
// - モノラルで出すときは、ステレオを作ったあとで左右の平均にする。
import { padBuffer } from '../playback/audio-engine.js';
import { isSpeedChanged } from '../project/index.js';
import { audioLanes, readFromUs, restUsOf, writePart } from '../playback/audio-level.js';
import { createAudioScheduler, sampleAtOrAfter } from '../playback/schedule.js';
import { clipAudioOf } from '../playback/speed-audio.js';
import { AUDIO_SAMPLE_RATE } from './constants.js';
import { ExportError } from './errors.js';

/** AudioBuffer と同じ形の、ただの入れ物（padBuffer に渡す）。 */
const plainContext = /** @type {any} */ ({
  /** @param {number} numberOfChannels @param {number} length @param {number} sampleRate */
  createBuffer(numberOfChannels, length, sampleRate) {
    const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, sampleRate, getChannelData: (/** @type {number} */ c) => data[c] };
  }
});

/** 1 列ぶん（中のクリップは重ならない）。 @param {ReturnType<typeof audioLanes>[number]} lane @param {Map<string, {audio: any}>} sources @param {number} R @param {number} from 書き始めるサンプル番号（手前は持たない） */
function createLane(lane, sources, R, from) {
  const { clips } = lane.playlist;
  const scheduler = createAudioScheduler({ playlist: lane.playlist, outputRate: R, anchor: { contextTime: 0, timelineUs: 0 } });
  let clipIndex = 0, chunks = 0, maxHeld = 0;
  /** @type {AsyncIterator<any>|null} */ let iter = null;
  /** 次のかたまりを待っているかたまり @type {{buffer: any, sourceStartUs: number, restUs: number}|null} */ let pending = null;
  /** @type {any} */ let last = null;
  /** 並べ終えて、まだ使い切っていないかたまり @type {{buffer: any, p: import('../playback/schedule.js').Placement, plan: any, level: ((n: number) => number)|null, mix: {from: number[], k: number[]}|null}[]} */
  let placed = [];

  async function closeIter() {
    const it = iter;
    iter = null; pending = null; last = null;
    if (it && it.return) { try { await it.return(undefined); } catch (_) { /* 片付けの失敗は無視 */ } }
  }
  /** 待っているかたまりを並べる。 @param {any} next 直後のかたまり（無ければ null） @param {any} audio */
  function flush(next, audio) {
    const q = pending;
    pending = null;
    if (!q) return;
    if (q.buffer.numberOfChannels !== (audio.plan.layout === 'mono' ? 1 : 2)) throw new ExportError('SOURCE_FAILED', '音声のチャンネル数が途中で変わった');
    const p = scheduler.place(clipIndex, { sourceStartUs: q.sourceStartUs, restUs: q.restUs, sampleRate: q.buffer.sampleRate, frames: q.buffer.length });
    if (p && p.endSample > from) { placed.push({ buffer: padBuffer(plainContext, q.buffer, last, next), p, plan: audio.plan, level: lane.levelFor(clipIndex, R), mix: lane.mixFor(clipIndex) }); chunks++; maxHeld = Math.max(maxHeld, placed.length); }
    last = q.buffer;
  }
  return {
    /** サンプル番号 target の手前まで、全部並べる。 @param {number} target */
    async fill(target) {
      while (clipIndex < clips.length && scheduler.bounds[clipIndex].start < target && scheduler.cursorOf(clipIndex) < target) {
        const clip = clips[clipIndex], src = lane.silent || /** @type {any} */ (clip).muted || isSpeedChanged(clip) ? null : sources.get(clip.sourceKey), audio = src ? clipAudioOf(src.audio, clip) : null;
        if (!audio || scheduler.bounds[clipIndex].end <= from || scheduler.cursorOf(clipIndex) >= scheduler.bounds[clipIndex].end) { await closeIter(); clipIndex++; continue; }
        if (!iter) iter = audio.sink.buffers((audio.originUs + readFromUs(clip.sourceInUs, lane.original)) / 1e6, (audio.originUs + clip.sourceOutUs) / 1e6)[Symbol.asyncIterator]();
        const r = await /** @type {AsyncIterator<any>} */ (iter).next();
        if (r.done) { flush(null, audio); iter = null; last = null; clipIndex++; continue; }
        flush(r.value.buffer, audio);
        pending = { buffer: r.value.buffer, sourceStartUs: Math.round(r.value.timestamp * 1e6) - audio.originUs, restUs: restUsOf(r.value.timestamp, lane.original) };
      }
    },
    /** 出力の [a, b) に足す（動画の音は最初の列なので、そのまま書く）。 @param {readonly Float32Array[]} out @param {number} a @param {number} b */
    write(out, a, b) {
      for (const part of placed) writePart(out, a, Math.max(a, part.p.startSample), Math.min(b, part.p.endSample), part, R, part.level, !lane.original);
      placed = placed.filter(x => x.p.endSample > b);
    },
    original: lane.original,
    stats: () => ({ chunks, maxHeld }),
    async dispose() { placed = []; await closeIter(); }
  };
}

/**
 * @param {{playlist: import('../playback/playlist.js').Playlist, sources: Map<string, {audio: any}>, sampleRate?: number, channels?: 1|2, span?: {startUs: number, durationUs: number}}} o
 *   sources: sourceKey → 音の取り出し口（無ければ null）。span: 作る区間（VS-60。無ければ全体）。出るサンプルは、全体を作ったときの同じ所と同じ。番号は区間の始まりが 0
 */
export function createAudioMixer(o) {
  const R = o.sampleRate ?? AUDIO_SAMPLE_RATE, span = o.span || { startUs: 0, durationUs: o.playlist.durationUs };
  const from = sampleAtOrAfter(span.startUs, R), totalSamples = sampleAtOrAfter(span.startUs + span.durationUs, R) - from;
  const lanes = audioLanes(o.playlist).map(l => createLane(l, o.sources, R, from));
  let rendered = 0, clamped = 0;
  return {
    totalSamples,
    get rendered() { return rendered; },
    /** 続きの count サンプル（最後は短くなる）を作る。終わっていれば null。 @param {number} count @returns {Promise<{start: number, channels: Float32Array[]}|null>} channels はモノラルなら 1 本 */
    async next(count) {
      const at = rendered, to = Math.min(totalSamples, at + count), a = from + at, b = from + to; // a・b は編集の上のサンプル番号
      if (at >= to) return null;
      /** @type {[Float32Array, Float32Array]} */
      const out = [new Float32Array(b - a), new Float32Array(b - a)];
      for (const [i, l] of lanes.entries()) {
        await l.fill(b);
        if (!(i && l.original)) { l.write(out, a, b); continue; }
        // 混ぜ合わせの 2 列目の動画の音: 動画の音の列はそのまま書くので、別に作ってから足す
        const more = [new Float32Array(b - a), new Float32Array(b - a)];
        l.write(more, a, b);
        out.forEach((ch, c) => { for (let k = 0; k < ch.length; k++) ch[k] += more[c][k]; });
      }
      for (const ch of out) for (let i = 0; i < ch.length; i++) if (!(ch[i] <= 1 && ch[i] >= -1)) { ch[i] = ch[i] > 1 ? 1 : ch[i] < -1 ? -1 : 0; clamped++; }
      rendered = to;
      if (o.channels === 1) { const [l, r] = out; for (let i = 0; i < l.length; i++) l[i] = (l[i] + r[i]) / 2; return { start: at, channels: [l] }; }
      return { start: at, channels: out };
    },
    stats: () => { const s = lanes.map(l => l.stats()); return { clamped, chunks: s.reduce((n, x) => n + x.chunks, 0), maxHeld: Math.max(...s.map(x => x.maxHeld)) }; },
    async dispose() { for (const l of lanes) await l.dispose(); }
  };
}
