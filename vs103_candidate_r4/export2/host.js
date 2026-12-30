// VS-60 の部品を、ブラウザーの部品（canvas・Mediabunny・Wake Lock）とつなぐ。
// 動画は、planExport の依頼をそのまま app/export の startExport に渡す（ここには作らない）。
import { checkSettings, keepAwake, videoFileName } from '../export/host.js';
import { spanOf } from '../export/job.js';
import { pickAudioBitrate } from '../export/support.js';
import { sampleAtOrAfter } from '../playback/schedule.js';
import { wavBytes, WAV_MAX_BYTES } from './wav.js';
import { createTextLayer } from '../overlay/layer.js';
import { loadMediabunny } from '../playback/source.js';
import { inspectAudio } from '../export/verify.js';
import { runAudioExport } from './audio-only.js';
import { planExport } from './settings.js';
import { runStillExport } from './still.js';
import { runGifExport } from './gif.js';

/** 画面の処理に順番をゆずる。 */
const pause = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(undefined); }; c.port2.postMessage(0); });

/**
 * 動画を始める前の確かめ。始められないときは理由（code）を返す。何も作らない・消さない。
 * @param {any} playlist @param {import('./settings.js').Settings} settings @param {{audioCodec?: string}} [testing] @param {{store: any, keptBytes: number}} [space]
 * @returns {Promise<{ok: true, job: any}|{ok: false, code: string}>}
 */
export async function checkExport(playlist, settings, testing, space) {
  const planned = planExport(playlist, settings);
  if (!planned.ok) return planned;
  const code = await checkSettings(planned.job, testing, space);
  return code ? { ok: false, code } : planned;
}

/**
 * 音だけを始める前の確かめ（VS-70）。始められないときは理由（code）を返す。何も作らない・消さない。
 * @param {any} playlist @param {'m4a'|'wav'} format @param {import('./settings.js').Settings} settings @param {{audioCodec?: string}} [testing] @param {{store: any, keptBytes: number}} [space]
 * @returns {Promise<{ok: true, job: any, bytes: number}|{ok: false, code: string}>}
 */
export async function checkAudioExport(playlist, format, settings, testing, space) {
  const s = settings || {}, planned = planExport(playlist, { range: s.range, channels: s.channels, sampleRate: s.sampleRate, audioBitrate: s.audioBitrate });
  if (!planned.ok) return planned;
  const { job } = planned, span = spanOf(job), audio = job.output.audio;
  const samples = sampleAtOrAfter(span.startUs + span.durationUs, audio.sampleRate) - sampleAtOrAfter(span.startUs, audio.sampleRate);
  let bytes = wavBytes(samples, audio.channels);
  if (format === 'm4a') {
    const mb = await loadMediabunny();
    const can = (/** @type {string} */ codec, /** @type {number} */ bitrate, /** @type {any} */ a) => mb.canEncodeAudio(codec, { numberOfChannels: a.channels, sampleRate: a.sampleRate, bitrate });
    const bitrate = await pickAudioBitrate(audio, (testing && testing.audioCodec) || 'aac', can);
    if (!bitrate) return { ok: false, code: 'AUDIO_SETTINGS_UNSUPPORTED' };
    bytes = Math.ceil(bitrate / 8 * span.durationUs / 1e6);
  } else if (bytes > WAV_MAX_BYTES) return { ok: false, code: 'TOO_LARGE_FOR_MEMORY' };
  if (space) {
    const free = await space.store.freeBytes();
    if (free !== null && free + space.keptBytes < Math.ceil(bytes * 1.1) + 1000000) return { ok: false, code: 'NO_SPACE' };
  }
  return { ok: true, job, bytes };
}

/**
 * 今の絵を画像にする。
 * @param {{playlist: any, frame: number, format: 'jpeg'|'png', settings?: import('./settings.js').Settings, createOpener: (mb: any) => any, texts?: any, signal?: AbortSignal}} o
 */
export async function exportStill(o) {
  let openSource;
  try { openSource = o.createOpener(await loadMediabunny()); } catch (_) { return { ok: /** @type {false} */ (false), code: 'FAILED', cause: 'LOAD' }; }
  const own = o.texts ? null : createTextLayer({ FontFace: window.FontFace, fonts: document.fonts, createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } });
  try { return await runStillExport({ ...o, openSource, canvas: document.createElement('canvas'), texts: o.texts || own, wasHidden: () => document.visibilityState === 'hidden' }); }
  finally { if (own) own.dispose(); }
}

/**
 * GIF を作る。
 * @param {{playlist: any, side: number, fps: number, range?: any, createOpener: (mb: any) => any, texts?: any, signal?: AbortSignal, onProgress?: (done: number, total: number) => void}} o
 */
export async function exportGif(o) {
  let openSource;
  try { openSource = o.createOpener(await loadMediabunny()); } catch (_) { return { ok: /** @type {false} */ (false), code: 'FAILED', cause: 'LOAD' }; }
  const own = o.texts ? null : createTextLayer({ FontFace: window.FontFace, fonts: document.fonts, createCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } });
  try { return await runGifExport({ ...o, openSource, canvas: document.createElement('canvas'), texts: o.texts || own, wasHidden: () => document.visibilityState === 'hidden' }); }
  finally { if (own) own.dispose(); }
}

/**
 * 音だけの書き出しを始める。
 * @param {{playlist: any, format: 'm4a'|'wav', settings?: import('./settings.js').Settings, createOpener: (mb: any) => any, store: any, testing?: {audioCodec?: string}, onUpdate?: (p: any) => void}} o
 *   settings からは、範囲と音の設定だけを使う
 * @returns {{promise: Promise<any>, cancel: () => void}}
 */
export function startAudioExport(o) {
  const ctl = new AbortController(), awake = keepAwake();
  let hidden = document.visibilityState === 'hidden';
  const onVisibility = () => { if (document.visibilityState === 'hidden') hidden = true; else void awake.take(); };
  document.addEventListener('visibilitychange', onVisibility);
  const promise = (async () => {
    try {
      const s = o.settings || {}, planned = planExport(o.playlist, { range: s.range, channels: s.channels, sampleRate: s.sampleRate, audioBitrate: s.audioBitrate });
      if (!planned.ok) return planned;
      void awake.take();
      const mb = await loadMediabunny();
      return await runAudioExport({
        job: planned.job, format: o.format, openSource: o.createOpener(mb), store: o.store, signal: ctl.signal, wasHidden: () => hidden, pause, testing: o.testing, onProgress: o.onUpdate,
        canEncodeAudio: (codec, bitrate, a) => mb.canEncodeAudio(codec, { numberOfChannels: a.channels, sampleRate: a.sampleRate, bitrate }),
        createM4a: x => createM4aOutput(mb, x),
        inspect: (file, expected) => inspectAudio(mb, file, expected)
      });
    } catch (_) {
      return { ok: false, code: 'FAILED', cause: 'LOAD' };
    } finally {
      document.removeEventListener('visibilitychange', onVisibility);
      await awake.end();
    }
  })();
  return { promise, cancel: () => ctl.abort() };
}

/** 音だけの MP4（m4a）。 @param {any} mb @param {{stream: WritableStream|null, codec: string, bitrate: number, sampleRate: number}} o */
export function createM4aOutput(mb, o) {
  const target = o.stream ? new mb.StreamTarget(o.stream) : new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: false }), target }), audio = new mb.AudioSampleSource({ codec: o.codec, bitrate: o.bitrate });
  output.addAudioTrack(audio);
  return {
    start: () => output.start(),
    /** @param {Float32Array[]} channels @param {number} startSample */
    async addAudio(channels, startSample) {
      const n = channels[0].length, data = new Float32Array(n * channels.length);
      channels.forEach((c, i) => data.set(c, i * n));
      const s = new mb.AudioSample({ data, format: 'f32-planar', numberOfChannels: channels.length, sampleRate: o.sampleRate, timestamp: startSample / o.sampleRate });
      try { await audio.add(s); } finally { s.close(); }
    },
    finalize: () => output.finalize(),
    async cancel() { if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel(); },
    blob: () => new Blob([target.buffer], { type: 'audio/mp4' })
  };
}

/** 画像・音のファイル名（この端末の時刻）。 @param {Date} d @param {'jpeg'|'png'|'m4a'|'wav'} format */
export const exportFileName = (d, format) => videoFileName(d).replace(/^video-/, ['jpeg', 'png', 'gif'].includes(format) ? 'image-' : 'audio-').replace(/mp4$/, format === 'jpeg' ? 'jpg' : format);
