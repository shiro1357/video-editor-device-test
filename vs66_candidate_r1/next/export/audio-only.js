// 音だけの書き出し（VS-60）: m4a（AAC）か wav（16 ビット PCM）。DOM に触らない。保存先・エンコーダーは外から渡す。
// 音は、動画の書き出しと同じ混ぜ方（app/export/audio-mix.js）。置き場も同じで、残すのは最後の 1 つだけ。
// できたファイルを開き直して、合格するまで「できた」と言わない。例外は外へ出さず、理由（code）を返す。自動でやり直さない。
import { createAudioMixer } from '../../export/audio-mix.js';
import { AUDIO_PIECE_SAMPLES, AUDIO_WINDOW_SAMPLES, CLEANUP_WAIT_MS, MEMORY_LIMIT_BYTES } from '../../export/constants.js';
import { createSoundNotes, sameSound } from '../../export/content-check.js';
import { classify, ExportError } from '../../export/errors.js';
import { spanOf, validateExportJob } from '../../export/job.js';
import { createStopper } from '../../export/stopper.js';
import { pickAudioBitrate } from '../../export/support.js';
import { sourceKeysOf } from '../../playback/audio-level.js';
import { sampleAtOrAfter } from '../../playback/schedule.js';
import { CHOICES_NEXT } from './settings.js';
import { pcm16, WAV_MAX_BYTES, wavBytes, wavHeader } from './wav.js';

export const AUDIO_MIME = Object.freeze({ m4a: 'audio/mp4', wav: 'audio/wav' });

/** 合わない所（空なら合格）。 @param {Awaited<ReturnType<typeof import('../../export/verify.js').inspectAudio>>} a @param {{format: string, codec: string, channels: number, sampleRate: number, samples: number, sounds: any[]}} e */
export function judgeAudio(a, e) {
  const out = [];
  if (!a.audio) return ['NO_AUDIO'];
  if (a.video) out.push('HAS_VIDEO');
  if (a.container !== e.format) out.push('CONTAINER');
  if (a.audio.codec !== e.codec) out.push('AUDIO_CODEC');
  if (a.audio.channels !== e.channels) out.push('AUDIO_CHANNELS');
  if (a.audio.sampleRate !== e.sampleRate) out.push('AUDIO_RATE');
  if (!(Math.abs(a.audio.durationSec - e.samples / e.sampleRate) <= 0.1)) out.push('AUDIO_DURATION');
  if (a.sounds && !sameSound(e.sounds, a.sounds)) out.push('SOUND_MISMATCH');
  return out;
}

/**
 * @param {{job: unknown, format: 'm4a'|'wav', openSource: (key: string, kind?: 'video'|'audio') => Promise<any>,
 *   canEncodeAudio: (codec: string, bitrate: number, a: {channels: number, sampleRate: number}) => Promise<boolean>,
 *   createM4a: (o: {stream: any, codec: string, bitrate: number, sampleRate: number}) => {start: () => Promise<any>, addAudio: (channels: Float32Array[], start: number) => Promise<any>, finalize: () => Promise<any>, cancel: () => Promise<any>, blob: () => Blob},
 *   inspect: (file: Blob, expected: any) => Promise<any>, store: any, signal: AbortSignal, wasHidden: () => boolean,
 *   onProgress?: (p: {phase: 'prepare'|'encode'|'finish'|'verify', samples: number, totalSamples: number}) => void,
 *   pause?: () => Promise<void>, wait?: (ms: number) => Promise<void>, audioWindowSamples?: number, testing?: {audioCodec?: string}}} o
 *   job: planExport の依頼。範囲と音の設定（チャンネル・サンプルレート・ビットレート）だけを使う。wav にビットレートは無い。
 */
export async function runAudioExport(o) {
  const stopper = createStopper(), { guard } = stopper, wait = o.wait || (ms => new Promise(r => { setTimeout(r, ms); }));
  /** 記録のもと @type {any} */ const stats = { format: o.format, durationUs: null, audioCodec: null, audioBitrate: null, audioChannels: null, audioSampleRate: null, target: null, bytes: null, verify: null };
  const onAbort = () => stopper.halt(new ExportError('CANCELLED', '中止'));
  if (o.signal.aborted) onAbort(); else o.signal.addEventListener('abort', onAbort);
  try {
    if (!CHOICES_NEXT.audioFile.includes(o.format)) throw new ExportError('JOB_INVALID', '知らない形式');
    const job = validateExportJob(o.job);
    const r = await o.store.run(() => locked(job));
    if (!r.ran) throw new ExportError('BUSY', 'ほかの画面が書き出している');
    return { ok: /** @type {true} */ (true), output: r.value, stats };
  } catch (e) {
    return { ok: /** @type {false} */ (false), ...classify(e, { aborted: o.signal.aborted, hidden: o.wasHidden() }), stats };
  } finally { o.signal.removeEventListener('abort', onAbort); }

  /** @param {import('../../export/job.js').ExportJob} job */
  async function locked(job) {
    const { playlist, output: { audio: want } } = job, span = spanOf(job), R = want.sampleRate, m4a = o.format === 'm4a';
    const codec = m4a ? (o.testing && o.testing.audioCodec) || 'aac' : 'pcm-s16';
    const total = sampleAtOrAfter(span.startUs + span.durationUs, R) - sampleAtOrAfter(span.startUs, R);
    Object.assign(stats, { durationUs: span.durationUs, audioCodec: codec, audioChannels: want.channels, audioSampleRate: R });
    const report = (/** @type {'prepare'|'encode'|'finish'|'verify'} */ phase, /** @type {number} */ samples) => { if (o.onProgress) o.onProgress({ phase, samples, totalSamples: total }); };
    /** @type {Map<string, any>} */ const sources = new Map();
    /** @type {ReturnType<typeof createAudioMixer>|null} */ let mixer = null;
    /** @type {any} */ let file = null;
    /** @type {any} */ let out = null;
    let done = false;
    const fromSource = (/** @type {Promise<any>} */ p) => guard(p).catch(e => { stopper.check(); throw e instanceof ExportError ? e : new ExportError('SOURCE_FAILED', '元の素材を読めない', e); });
    try {
      report('prepare', 0);
      stopper.check();
      let bitrate = 0;
      if (m4a) {
        bitrate = await guard(pickAudioBitrate(want, codec, o.canEncodeAudio));
        if (!bitrate) throw new ExportError('AUDIO_SETTINGS_UNSUPPORTED', '音声のエンコーダーが使えない');
        stats.audioBitrate = bitrate;
      } else if (wavBytes(total, want.channels) > WAV_MAX_BYTES) throw new ExportError('TOO_LARGE_FOR_MEMORY', 'WAV に入らない長さ');
      const bytes = m4a ? Math.ceil(bitrate / 8 * span.durationUs / 1e6) : wavBytes(total, want.channels);
      try { file = await o.store.createFile(o.format); } catch (_) { file = null; }
      stats.target = file ? 'opfs' : 'memory';
      if (file) {
        const free = await guard(o.store.freeBytes());
        if (free !== null && free < Math.ceil(bytes * 1.1) + 1000000) throw new ExportError('NO_SPACE', '空きが足りない');
      } else if (bytes > MEMORY_LIMIT_BYTES) throw new ExportError('TOO_LARGE_FOR_MEMORY', 'メモリーで作るには大きすぎる');
      for (const { key, audio, image } of sourceKeysOf(playlist)) {
        if (image) continue;
        const opening = o.openSource(key, audio ? 'audio' : 'video');
        opening.then(s => { if (done) s.close(); else sources.set(key, s); }, () => {});
        await fromSource(opening);
      }
      stopper.check();

      if (m4a) out = o.createM4a({ stream: file ? file.stream : null, codec, bitrate, sampleRate: R });
      else out = wavWriter(file ? file.stream : null, total, want.channels, R);
      await guard(out.start());
      mixer = createAudioMixer({ playlist, sources, span, sampleRate: R, channels: want.channels });
      const sounds = createSoundNotes(R, mixer.totalSamples);
      for (;;) {
        const w = await fromSource(mixer.next(o.audioWindowSamples || AUDIO_WINDOW_SAMPLES));
        if (!w) break;
        sounds.add(w.channels);
        for (let a = 0; a < w.channels[0].length; a += AUDIO_PIECE_SAMPLES) await guard(out.addAudio(w.channels.map(c => c.subarray(a, a + AUDIO_PIECE_SAMPLES)), w.start + a));
        report('encode', mixer.rendered);
        if (o.pause) await guard(o.pause());
      }
      report('finish', total);
      await guard(out.finalize());
      const made = file ? await guard(file.getFile()) : out.blob();
      const blob = made.type === AUDIO_MIME[o.format] ? made : made.slice(0, made.size, AUDIO_MIME[o.format]);
      stats.bytes = blob.size;

      report('verify', total);
      const expected = { format: o.format, codec, channels: want.channels, sampleRate: R, samples: mixer.totalSamples, sounds: sounds.spots() };
      let actual;
      try { actual = await guard(o.inspect(blob, expected)); } catch (e) { stopper.check(); throw new ExportError('VERIFY_FAILED', 'できたファイルを開けない', e); }
      const problems = judgeAudio(actual, expected);
      stats.verify = { ok: problems.length === 0, problems, audio: actual.audio };
      if (problems.length) throw new ExportError(problems[0] === 'SOUND_MISMATCH' ? 'SOUND_MISMATCH' : 'VERIFY_FAILED', '検査に不合格: ' + problems.join());
      stopper.check();
      const kept = file;
      done = true;
      return { blob, remove: async () => (kept ? kept.remove() : true), exists: async () => (kept ? kept.exists() : true) };
    } finally {
      const ok = done;
      done = true;
      const step = async (/** @type {() => any} */ f) => { try { await Promise.race([Promise.resolve(f()), wait(CLEANUP_WAIT_MS)]); } catch (_) { /* 片付けの失敗は無視 */ } };
      if (mixer) { const m = mixer; await step(() => m.dispose()); }
      if (!ok) {
        if (out) await step(() => out.cancel());
        if (file) { await step(() => file.abort()); await step(() => file.remove()); }
      }
      for (const s of sources.values()) await step(() => s.close());
      sources.clear();
    }
  }
}

/** WAV を順に書く。長さは始める前に分かるので、頭から書くだけ。 @param {WritableStream|null} stream @param {number} samples @param {number} channels @param {number} sampleRate */
function wavWriter(stream, samples, channels, sampleRate) {
  /** @type {Uint8Array[]} */ const parts = [];
  const w = stream && stream.getWriter();
  const write = async (/** @type {Uint8Array} */ b) => { if (w) await w.write(b); else parts.push(b); };
  return {
    start: () => write(wavHeader(samples, channels, sampleRate)),
    addAudio: (/** @type {Float32Array[]} */ data) => write(pcm16(data)),
    finalize: async () => { if (w) await w.close(); },
    cancel: async () => { if (w) await w.abort(); },
    blob: () => new Blob(/** @type {any} */ (parts), { type: AUDIO_MIME.wav })
  };
}
