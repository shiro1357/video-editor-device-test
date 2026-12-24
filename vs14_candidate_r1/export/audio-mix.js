// 書き出しの音を、窓ごとに作る。純粋な計算（Web Audio に触らない）。
// - 並べ方は再生と同じ createAudioScheduler（つなぎ目の隙間・重なり 0、モノラルは左右 0.7071 倍、隙間と音の無い動画は無音）。
// - かたまりは 1 回だけ並べ、窓をまたぐものは次の窓まで持っておく。だから、窓の大きさを変えても結果は 1 サンプルも変わらない。
// - 出力（48 kHz か 44.1 kHz）と同じサンプルレートの素材はそのまま写す。ほかは、再生と同じく前後のかたまりのサンプルを足して（padBuffer）、サンプルの間を補間する。
// - モノラルで出すときは、ステレオを作ったあとで左右の平均にする。
//   補間は前後 4 サンプルずつ（足した分ちょうど）の Lanczos。
import { GUARD_SAMPLES, padBuffer } from '../playback/audio-engine.js';
import { createAudioScheduler, sampleAtOrAfter } from '../playback/schedule.js';
import { AUDIO_SAMPLE_RATE } from './constants.js';
import { ExportError } from './errors.js';

const G = GUARD_SAMPLES;

/** AudioBuffer と同じ形の、ただの入れ物（padBuffer に渡す）。 */
const plainContext = /** @type {any} */ ({
  /** @param {number} numberOfChannels @param {number} length @param {number} sampleRate */
  createBuffer(numberOfChannels, length, sampleRate) {
    const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    return { numberOfChannels, length, sampleRate, getChannelData: (/** @type {number} */ c) => data[c] };
  }
});

/** 位置 x（サンプル、小数）の値。 @param {Float32Array} d @param {number} x */
function lanczos(d, x) {
  const i = Math.floor(x), f = x - i;
  if (f < 1e-9) return d[i];
  if (f > 1 - 1e-9) return d[Math.min(i + 1, d.length - 1)];
  const s = Math.sin(Math.PI * f);
  let sum = 0, weight = 0;
  for (let k = 1 - G; k <= G; k++) {
    const u = Math.PI * (f - k);
    const w = (k % 2 ? -s : s) * Math.sin(u / G) / (u * u);
    weight += w;
    sum += w * d[Math.max(0, Math.min(d.length - 1, i + k))];
  }
  return sum / weight; // 重みの合計で割る（一定の値が変わらないように）
}

/**
 * @param {{playlist: import('../playback/playlist.js').Playlist, sources: Map<string, {audio: any}>, sampleRate?: number, channels?: 1|2}} o sources: sourceKey → 音の取り出し口（無ければ null）
 */
export function createAudioMixer(o) {
  const { clips, durationUs } = o.playlist, R = o.sampleRate ?? AUDIO_SAMPLE_RATE;
  const scheduler = createAudioScheduler({ playlist: o.playlist, outputRate: R, anchor: { contextTime: 0, timelineUs: 0 } });
  const totalSamples = sampleAtOrAfter(durationUs, R);
  let clipIndex = 0, rendered = 0, clamped = 0, chunks = 0, maxHeld = 0;
  /** @type {AsyncIterator<any>|null} */ let iter = null;
  /** 次のかたまりを待っているかたまり @type {{buffer: any, sourceStartUs: number}|null} */ let pending = null;
  /** @type {any} */ let last = null;
  /** 並べ終えて、まだ使い切っていないかたまり @type {{buffer: any, p: import('../playback/schedule.js').Placement, plan: any}[]} */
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
    const p = scheduler.place(clipIndex, { sourceStartUs: q.sourceStartUs, sampleRate: q.buffer.sampleRate, frames: q.buffer.length });
    if (p) { placed.push({ buffer: padBuffer(plainContext, q.buffer, last, next), p, plan: audio.plan }); chunks++; maxHeld = Math.max(maxHeld, placed.length); }
    last = q.buffer;
  }
  /** サンプル番号 target の手前まで、全部並べる。 @param {number} target */
  async function fill(target) {
    while (clipIndex < clips.length && scheduler.bounds[clipIndex].start < target && scheduler.cursorOf(clipIndex) < target) {
      const clip = clips[clipIndex], src = o.sources.get(clip.sourceKey), audio = src ? src.audio : null;
      if (!audio || scheduler.cursorOf(clipIndex) >= scheduler.bounds[clipIndex].end) { await closeIter(); clipIndex++; continue; }
      if (!iter) iter = audio.sink.buffers((audio.originUs + clip.sourceInUs) / 1e6, (audio.originUs + clip.sourceOutUs) / 1e6)[Symbol.asyncIterator]();
      const r = await /** @type {AsyncIterator<any>} */ (iter).next();
      if (r.done) { flush(null, audio); iter = null; last = null; clipIndex++; continue; }
      flush(r.value.buffer, audio);
      pending = { buffer: r.value.buffer, sourceStartUs: Math.round(r.value.timestamp * 1e6) - audio.originUs };
    }
  }

  return {
    totalSamples,
    get rendered() { return rendered; },
    /** 続きの count サンプル（最後は短くなる）を作る。終わっていれば null。 @param {number} count @returns {Promise<{start: number, channels: Float32Array[]}|null>} channels はモノラルなら 1 本 */
    async next(count) {
      const a = rendered, b = Math.min(totalSamples, a + count);
      if (a >= b) return null;
      await fill(b);
      /** @type {[Float32Array, Float32Array]} */
      const out = [new Float32Array(b - a), new Float32Array(b - a)];
      for (const { buffer, p, plan } of placed) {
        const from = Math.max(a, p.startSample), to = Math.min(b, p.endSample), r = buffer.sampleRate;
        for (let c = 0; c < 2; c++) {
          if (plan.layout === 'mono' && c === 1) { for (let n = from; n < to; n++) out[1][n - a] = out[0][n - a]; break; }
          const d = buffer.getChannelData(c), dst = out[c];
          if (r === R) { const at = G + Math.round(p.offset * r) - p.startSample; for (let n = from; n < to; n++) dst[n - a] = d[at + n] * plan.gain; } else for (let n = from; n < to; n++) dst[n - a] = lanczos(d, G + p.offset * r + (n - p.startSample) * r / R) * plan.gain;
        }
      }
      placed = placed.filter(x => x.p.endSample > b);
      for (const ch of out) for (let i = 0; i < ch.length; i++) if (!(ch[i] <= 1 && ch[i] >= -1)) { ch[i] = ch[i] > 1 ? 1 : ch[i] < -1 ? -1 : 0; clamped++; }
      rendered = b;
      if (o.channels === 1) { const [l, r] = out; for (let i = 0; i < l.length; i++) l[i] = (l[i] + r[i]) / 2; return { start: a, channels: [l] }; }
      return { start: a, channels: out };
    },
    stats: () => ({ clamped, chunks, maxHeld }),
    async dispose() { placed = []; await closeIter(); }
  };
}
