// ノイズリダクション（VS-99）を、素材の音の取り出し口にかぶせる。計算は audio/denoise.js。再生と書き出しは、どちらもこれを使う。
// - 雑音の見積もりは、編集データに書いてある素材の区間（fromUs〜toUs）だけで決め、素材ごとに 1 回だけ求める。長い区間は、決まった場所の合計 SAMPLE_US 分だけ読む。
// - 出すかたまりの区切りも、素材の先頭から数えて決める。だから、どこから読んでも、同じ所は同じ音になる。
// - 同時に開く解読器は 1 つ（見積もりを終えてから、本番を開く）。読む側が閉じたら、見積もりの途中でもすぐ閉じる（終わった分は覚えておく）。
import { createDenoiser, createNoiseMeter, denoiseFrame } from '../audio/denoise.js';

/** 見積もりで読む長さの上限と、1 回に読む長さ（区間が上限より長いときは、短く、あちこちから）。実験的な初期値。 */
const SAMPLE_US = 24000000, PIECE_US = 4000000, SPOT_US = 1000000;
/** 圧縮した音は、途中から解読すると最初が正しくないので、手前から読んで捨てる。窓の前後の分も入る長さ。 */
const LEAD_US = 250000;
/** 素材 1 つで覚えておく見積もりの数。 */
const KEEP = 32;

/** 見積もりで読む区間の一覧。 @param {number} fromUs @param {number} toUs @returns {number[][]} */
export function samplePieces(fromUs, toUs) {
  const span = toUs - fromUs;
  if (span <= SAMPLE_US) return Array.from({ length: Math.ceil(span / PIECE_US) }, (_, i) => [fromUs + i * PIECE_US, Math.min(toUs, fromUs + (i + 1) * PIECE_US)]);
  const n = SAMPLE_US / SPOT_US;
  return Array.from({ length: n }, (_, i) => { const at = fromUs + Math.floor((span - SPOT_US) * i / (n - 1)); return [at, at + SPOT_US]; });
}
const closeIterator = (/** @type {AsyncIterator<any>|null} */ it) => (it && it.return ? Promise.resolve(it.return(undefined)).catch(() => {}) : Promise.resolve());

/** @typedef {{pieces: number[][], at: number, meter: ReturnType<typeof createNoiseMeter>|null, format: string, done: boolean, profile: any, running: boolean, it: AsyncIterator<any>|null, waiting: Set<{ok: (v: any) => void, ng: (e: unknown) => void}>}} Job */
/** 取り出し口 → 区間 → 見積もり（素材を閉じれば、一緒に消える） @type {WeakMap<object, Map<string, Job>>} */
const jobs = new WeakMap();

/** 区間 1 つを読んで、見積もりに入れる。途中で閉じられたら false。 @param {any} audio @param {Job} job */
async function readPiece(audio, job) {
  const [a, b] = job.pieces[job.at].map(us => audio.originUs + us);
  const it = job.it = audio.sink.buffers(Math.max(0, a - LEAD_US) / 1e6, b / 1e6)[Symbol.asyncIterator]();
  /** @type {Float32Array[]|null} */ let data = null;
  let sr = 0, from = 0, lo = Infinity, hi = 0;
  try {
    while (job.waiting.size) {
      const r = await it.next();
      if (r.done) break;
      const { buffer, timestamp } = r.value;
      if (!data) {
        sr = buffer.sampleRate; from = Math.round(a * sr / 1e6);
        data = Array.from({ length: buffer.numberOfChannels }, () => new Float32Array(Math.round(b * sr / 1e6) - from));
        const format = sr + '/' + data.length;
        if (!job.meter) { job.meter = createNoiseMeter({ sampleRate: sr, channels: data.length }); job.format = format; }
        if (job.format !== format) throw new Error('音の形が途中で変わった');
      }
      if (buffer.sampleRate !== sr || buffer.numberOfChannels !== data.length) throw new Error('音の形が途中で変わった');
      const at = Math.round(timestamp * sr) - from, s = Math.max(0, at), e = Math.min(data[0].length, at + buffer.length);
      if (at >= data[0].length) break;
      if (e <= s) continue;
      data.forEach((d, c) => d.set(buffer.getChannelData(c).subarray(s - at, e - at), s));
      lo = Math.min(lo, s); hi = Math.max(hi, e);
    }
  } finally { job.it = null; await closeIterator(it); }
  if (!job.waiting.size) return false;
  // 素材の音が無い所（始まる前・終わったあと）は入れない
  if (data && hi > lo) /** @type {any} */ (job.meter).add(data.map(d => d.subarray(lo, hi)));
  return true;
}
/** 待っている人がいる間だけ進める。 @param {any} audio @param {Job} job @param {() => void} forget */
async function work(audio, job, forget) {
  job.running = true;
  try {
    while (job.waiting.size && job.at < job.pieces.length) if (await readPiece(audio, job)) job.at++;
    if (job.at === job.pieces.length) { job.done = true; job.profile = job.meter && job.meter.result(); job.meter = null; for (const w of job.waiting) w.ok(job.profile); job.waiting.clear(); }
  } catch (e) { forget(); for (const w of job.waiting) w.ng(e); job.waiting.clear(); } finally { job.running = false; }
}
/** 見積もりを頼む。cancel で待つのをやめる（null で終わる）。 @param {any} audio @param {number} fromUs @param {number} toUs @returns {{result: Promise<any>, cancel: () => void}} */
function profileOf(audio, fromUs, toUs) {
  let map = jobs.get(audio.sink);
  if (!map) jobs.set(audio.sink, map = new Map());
  const key = audio.originUs + ':' + fromUs + '-' + toUs, all = map;
  let job = all.get(key);
  if (!job) {
    for (const [k, j] of all) { if (all.size < KEEP) break; if (!j.running) all.delete(k); }
    all.set(key, job = { pieces: samplePieces(fromUs, toUs), at: 0, meter: null, format: '', done: false, profile: null, running: false, it: null, waiting: new Set() });
  }
  const j = job;
  if (j.done) return { result: Promise.resolve(j.profile), cancel() {} };
  /** @type {any} */ let me;
  const result = new Promise((ok, ng) => { me = { ok, ng }; });
  j.waiting.add(me);
  if (!j.running) void work(audio, j, () => { if (all.get(key) === j) all.delete(key); });
  return { result, cancel() { if (j.waiting.delete(me)) { me.ok(null); if (!j.waiting.size) void closeIterator(j.it); } } };
}

/**
 * 雑音を減らした音の取り出し口。形は、渡された取り出し口と同じ。
 * @param {{sink: any, originUs: number, plan: any}} audio @param {{strength: number, fromUs: number, toUs: number}} nr
 */
export function denoisedAudio(audio, nr) {
  return { originUs: audio.originUs, plan: audio.plan, sink: { buffers: (/** @type {number} */ from, /** @type {number} */ to = Infinity) => iterate(audio, nr, from, to) } };
}

/** @param {any} audio @param {{strength: number, fromUs: number, toUs: number}} nr @param {number} fromSec @param {number} toSec 取り出し口の時刻 */
function iterate(audio, nr, fromSec, toSec) {
  /** @type {AsyncIterator<any>|null} */ let inner = null;
  /** @type {{cancel: () => void}|null} */ let asking = null;
  let stopped = false;
  const open = (/** @type {number} */ a, /** @type {number} */ b) => (inner = audio.sink.buffers(a, b)[Symbol.asyncIterator]());
  async function* run() {
    // 途中で読み終えても、素材の読み手は閉じる
    try { yield* body(); } finally { const it = inner; inner = null; await closeIterator(it); }
  }
  async function* body() {
    const ask = asking = profileOf(audio, nr.fromUs, nr.toUs), profile = await ask.result;
    asking = null;
    if (stopped) return;
    if (!profile) { // 短すぎて見積もれない音は、そのまま
      const it = open(fromSec, toSec);
      for (;;) { const r = await it.next(); if (r.done || stopped) return; yield r.value; }
    }
    const it = open(Math.max(0, fromSec - LEAD_US / 1e6), toSec + LEAD_US / 1e6);
    let r = await it.next();
    if (r.done || stopped) return;
    const sr = r.value.buffer.sampleRate, channels = r.value.buffer.numberOfChannels, size = denoiseFrame(sr).size;
    const denoiser = createDenoiser({ sampleRate: sr, channels, strength: nr.strength, profile });
    // かたまりは、素材の先頭から size サンプルごと。素材の音が始まる前の分は出さない
    let out = Math.max(Math.floor(Math.round(fromSec * sr) / size), Math.floor(Math.round(r.value.timestamp * sr) / size)) * size;
    let fed = out - denoiser.leadSamples, held = 0;
    /** @type {Float32Array[][]} */ let parts = [];
    /** ためた分から、size ずつ（last なら残りも）取り出す。 @param {boolean} last */
    function* cut(last) {
      if (!held || (held < size && !last)) return;
      const all = Array.from({ length: channels }, (_, c) => { const x = new Float32Array(held); let p = 0; for (const q of parts) { x.set(q[c], p); p += q[c].length; } return x; });
      let at = 0;
      for (; at < held && (held - at >= size || last); at += size) {
        const n = Math.min(size, held - at), data = all.map(d => d.slice(at, at + n));
        yield { timestamp: out / sr, duration: n / sr, buffer: { numberOfChannels: channels, length: n, sampleRate: sr, duration: n / sr, getChannelData: (/** @type {number} */ c) => data[c] } };
        out += n;
      }
      at = Math.min(at, held);
      parts = [all.map(d => d.slice(at))]; held -= at;
    }
    const keep = (/** @type {Float32Array[]} */ x) => { if (x[0].length) { parts.push(x); held += x[0].length; } };
    for (; !r.done; r = await it.next()) {
      if (stopped) return;
      const { buffer, timestamp } = r.value;
      if (buffer.sampleRate !== sr || buffer.numberOfChannels !== channels) throw new Error('音の形が途中で変わった');
      const at = Math.round(timestamp * sr), end = at + buffer.length;
      while (fed < at) { const n = Math.min(at - fed, size); keep(denoiser.process(Array.from({ length: channels }, () => new Float32Array(n)))); fed += n; } // 隙間は無音
      if (end > fed) { const skip = fed - at; keep(denoiser.process(Array.from({ length: channels }, (_, c) => buffer.getChannelData(c).subarray(skip)))); fed = end; }
      for (const chunk of cut(false)) { if (chunk.timestamp >= toSec) return; yield chunk; if (stopped) return; }
    }
    if (stopped) return;
    keep(denoiser.flush());
    for (const chunk of cut(true)) { if (chunk.timestamp >= toSec) return; yield chunk; if (stopped) return; }
  }
  const generator = run();
  return {
    [Symbol.asyncIterator]() { return this; },
    next: () => generator.next(),
    /** 待っている途中でも、すぐ閉じるよう頼む。 */
    async return() {
      stopped = true;
      if (asking) asking.cancel();
      const it = inner, closing = closeIterator(it);
      inner = null;
      await generator.return(undefined);
      await closing;
      return { done: true, value: undefined };
    }
  };
}
