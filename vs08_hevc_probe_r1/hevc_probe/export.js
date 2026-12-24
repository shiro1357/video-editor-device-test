// 書き出し（10 秒分）。編集画面の書き出し（app/export）に近い作り: 音を先に作って渡し、映像は canvas に描いて H.264 にし、MP4 を OPFS へ書く。
// 解読器を 1 つずつにするため、音を全部解読して閉じてから、映像の解読を始める。
import { errorInfo, OUT_FPS, outputBitrate, round, speed, summarize } from './core.js';
import { Stop } from './media.js';

const MAX_QUEUE = 6, MAX_PENDING = 32, AUDIO_RATE = 48000, AUDIO_BITRATES = [192000, 128000], PIECE = 9600;

/** H.264 の設定を探す（始める前だけ。1920×1080・30fps までなのでレベル 4.0）。 */
async function pickConfig(size, bitrate, tools) {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) for (const profile of ['6400', '4d00', '42e0']) {
    const c = { codec: 'avc1.' + profile + '28', ...size, bitrate, framerate: OUT_FPS, hardwareAcceleration, latencyMode: 'quality', bitrateMode: 'variable', avc: { format: 'avc' } };
    try { if ((await tools.guard(VideoEncoder.isConfigSupported(/** @type {any} */ (c)))).supported) return c; } catch (e) { if (e instanceof Stop) throw e; /* 使えない設定。次を試す */ }
  }
  return null;
}

/** 音を 10 秒分だけ解読して、メモリーに置く（解読器はここで閉じる）。 @returns {Promise<{record: any, chunks: {start: number, rate: number, data: Float32Array, channels: number}[]}>} */
async function readAudio(o, codec) {
  const at = await o.tools.guard(o.input.getPrimaryAudioTrack());
  if (!at) return { record: { included: false, reason: 'NO_AUDIO' }, chunks: [] };
  const no = (/** @type {string} */ reason) => ({ record: { included: false, reason }, chunks: [] });
  if (!(await o.tools.guard(at.canDecode()))) return no('AUDIO_DECODE_UNSUPPORTED');
  let bitrate = 0;
  for (const b of AUDIO_BITRATES) if (!bitrate && await o.tools.guard(o.mb.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: b }))) bitrate = b;
  if (!bitrate) return no('AUDIO_ENCODER_UNSUPPORTED');
  const { from, to } = o.span, chunks = /** @type {any[]} */ ([]), t = performance.now();
  await o.tools.each(new o.mb.AudioBufferSink(at), from, to, (/** @type {any} */ x) => {
    const b = x.buffer, rate = b.sampleRate, a = Math.max(0, Math.round((from - x.timestamp) * rate)), z = Math.min(b.length, Math.round((to - x.timestamp) * rate));
    if (z <= a) return;
    const data = new Float32Array((z - a) * b.numberOfChannels);
    for (let c = 0; c < b.numberOfChannels; c++) b.copyFromChannel(data.subarray(c * (z - a), (c + 1) * (z - a)), c, a);
    chunks.push({ start: x.timestamp + a / rate - from, rate, data, channels: b.numberOfChannels });
  });
  if (!chunks.length) return no('NO_AUDIO_IN_SPAN');
  return { record: { included: true, codec, bitrate, sourceChannels: chunks[0].channels, sourceRate: chunks[0].rate, decodeMs: round(performance.now() - t, 1) }, chunks };
}

/**
 * @param {any} o measure.js から
 * @returns {Promise<Blob|null>} できたファイル。エンコーダーが無いときは null（理由は記録）。異常は例外
 */
export async function runExport(o) {
  const { mb, tools, size, span } = o, { guard, check } = tools, t0 = performance.now();
  /** @type {any} */ const rec = { size, fps: OUT_FPS, target: null, video: null, audio: null, truncated: false };
  o.record(rec);
  const planned = Math.max(1, Math.floor(span.length * OUT_FPS + 1e-6)), bitrate = outputBitrate(size), config = await pickConfig(size, bitrate, tools);
  if (!config) { rec.skipped = 'VIDEO_ENCODER_UNSUPPORTED'; return null; }
  const audioCodec = (o.testing && o.testing.audioCodec) || 'aac', sound = await readAudio(o, audioCodec);
  rec.audio = sound.record;
  /** @type {any} */ let file = null;
  /** @type {any} */ let output = null;
  /** @type {any} */ let encoder = null;
  let done = false;
  try {
    const creating = o.store.create(o.name);
    try { file = await guard(creating); rec.target = 'opfs'; } catch (e) {
      // 待つのをやめたあとに出来たファイルも片付ける
      if (e instanceof Stop) { creating.then(async (/** @type {any} */ f) => { try { await f.abort(); } catch (_) { /* 片付け */ } await f.remove(); }, () => {}); throw e; }
      rec.target = 'memory'; rec.opfsError = errorInfo(e, o.names);
    }
    const target = file ? new mb.StreamTarget(file.stream) : new mb.BufferTarget();
    output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: false }), target });
    const video = new mb.EncodedVideoPacketSource('avc');
    output.addVideoTrack(video, { frameRate: OUT_FPS });
    const audio = sound.chunks.length ? new mb.AudioSampleSource({ codec: audioCodec, bitrate: sound.record.bitrate, transform: { numberOfChannels: 2, sampleRate: AUDIO_RATE } }) : null;
    if (audio) output.addAudioTrack(audio);
    await guard(output.start());

    // ---- 音 ----
    if (audio) {
      for (const c of sound.chunks) {
        const n = c.data.length / c.channels;
        for (let a = 0; a < n; a += PIECE) {
          const m = Math.min(PIECE, n - a), part = new Float32Array(m * c.channels);
          for (let ch = 0; ch < c.channels; ch++) part.set(c.data.subarray(ch * n + a, ch * n + a + m), ch * m);
          const s = new mb.AudioSample({ data: part, format: 'f32-planar', numberOfChannels: c.channels, sampleRate: c.rate, timestamp: Math.max(0, c.start + a / c.rate) });
          try { await guard(audio.add(s)); } finally { s.close(); }
        }
      }
      audio.close();
      sound.chunks.length = 0;
    }

    // ---- 映像 ----
    /** @type {any} */ let failed = null;
    let written = 0, pending = 0, maxQueue = 0, writes = Promise.resolve();
    /** @type {(() => void)[]} */ let waiting = [];
    const wake = () => { const w = waiting; waiting = []; for (const f of w) f(); };
    const fail = (/** @type {any} */ e) => { failed = failed || e; wake(); };
    encoder = new VideoEncoder({
      output: (chunk, meta) => { pending++; writes = writes.then(() => video.add(mb.EncodedPacket.fromEncodedChunk(chunk), meta)).then(() => { written++; pending--; wake(); }, e => { pending--; fail(e); }); },
      error: e => fail(e)
    });
    encoder.addEventListener('dequeue', wake);
    encoder.configure(config);
    const room = async () => {
      for (;;) {
        check(); if (failed) throw failed;
        if (encoder.encodeQueueSize < MAX_QUEUE && pending < MAX_PENDING) return;
        await guard(new Promise(r => { waiting.push(() => r(undefined)); }));
      }
    };
    let k = 0, drawn = 0;
    const start = performance.now(), drawMs = /** @type {number[]} */ ([]), timeOf = (/** @type {number} */ i) => span.from + i / OUT_FPS;
    /** いま canvas にある絵を、untilSec より前の出力コマに使う。 @param {number} untilSec */
    const encodeUntil = async untilSec => {
      while (k < planned && timeOf(k) < untilSec - 1e-6) {
        await room();
        const f = new VideoFrame(o.canvas, { timestamp: Math.round(k * 1e6 / OUT_FPS), duration: Math.round(1e6 / OUT_FPS) });
        try { encoder.encode(f, { keyFrame: k % (OUT_FPS * 2) === 0 }); } finally { f.close(); }
        maxQueue = Math.max(maxQueue, encoder.encodeQueueSize); k++;
        if (k % 15 === 0) o.onProgress(k + ' / ' + planned + ' コマ');
      }
    };
    await tools.each(o.sink, span.from, span.to, async (/** @type {any} */ s) => {
      if (drawn) await encodeUntil(s.timestamp); // 前のコマは、このコマの始まりまで見えている
      if (performance.now() - start > o.budgetMs) { rec.truncated = true; return false; }
      const a = performance.now();
      o.draw(o.g, s); drawn++; drawMs.push(performance.now() - a);
    });
    if (!drawn) throw new Stop('NO_FRAMES', '映像のコマが 1 つも出ない');
    if (!rec.truncated) await encodeUntil(Infinity);
    await guard(encoder.flush()); await guard(writes);
    if (failed) throw failed;
    encoder.close();
    const encoded = performance.now();
    await guard(output.finalize());
    const finished = performance.now();
    rec.video = { codec: config.codec, requestedHardware: config.hardwareAcceleration, bitrate, sourceFramesDrawn: drawn, framesPlanned: planned, framesEncoded: k, framesWritten: written, maxQueue, drawMs: summarize(drawMs) };
    rec.videoSpeed = speed(k, encoded - start, k / OUT_FPS);
    rec.totalSpeed = speed(k, finished - t0, k / OUT_FPS);
    const blob = file ? await guard(file.getFile()) : new Blob([target.buffer], { type: 'video/mp4' });
    rec.outputBytes = blob.size;
    o.onProgress('開き直して検査');
    rec.reopened = await inspect(o, blob, k);
    done = true;
    return blob;
  } finally {
    try { if (encoder && encoder.state !== 'closed') encoder.close(); } catch (_) { /* 片付け */ }
    if (!done) {
      const quiet = async (/** @type {() => any} */ f) => { try { await Promise.race([f(), new Promise(r => { setTimeout(r, 3000); })]); } catch (_) { /* 片付け */ } };
      if (output && output.state !== 'finalized') await quiet(() => output.cancel());
      if (file) { await quiet(() => file.abort()); await quiet(() => file.remove()); }
    }
  }
}

/** できたファイルを開き直して、数字を読む（合格・不合格は決めない）。 */
async function inspect(o, blob, frames) {
  const { mb, tools } = o, { guard } = tools, input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
  try {
    const vt = await guard(input.getPrimaryVideoTrack()), at = await guard(input.getPrimaryAudioTrack());
    /** @type {any} */ const r = { video: null, audio: null, expectedFrames: frames, expectedSec: round(frames / OUT_FPS, 6), decoded: [] };
    if (vt) {
      r.video = { codec: await vt.getCodecParameterString(), width: await vt.getDisplayWidth(), height: await vt.getDisplayHeight(), frames: (await guard(vt.computePacketStats())).packetCount, durationSec: round(await guard(vt.computeDuration()), 6) };
      const sink = new mb.VideoSampleSink(vt);
      for (const f of [...new Set([0, Math.floor((frames - 1) / 2), frames - 1])]) {
        /** @type {any} */ const row = { frame: f, expectedSec: round(f / OUT_FPS, 6), gotSec: null };
        await tools.each(sink, f / OUT_FPS + 0.002, Infinity, (/** @type {any} */ s) => { row.gotSec = round(s.timestamp, 6); return false; });
        r.decoded.push(row);
      }
    }
    if (at) r.audio = { codec: await at.getCodecParameterString(), channels: await at.getNumberOfChannels(), sampleRate: await at.getSampleRate(), durationSec: round(await guard(at.computeDuration()), 6) };
    return r;
  } finally { input.dispose(); }
}
