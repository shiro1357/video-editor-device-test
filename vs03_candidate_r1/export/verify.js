// できたファイルの検査。合格するまで「できました」と出さない。inspectOutput が読み、judgeOutput（純粋な関数）が決める。

/**
 * @typedef {{width: number, height: number, frameRate: {num: number, den: number}, frameCount: number, durationUs: number, audioCodec: string, audioSamples: number, probeFrames: number[]}} Expected
 * @typedef {{video: {codec: any, width: any, height: any, frames: any, durationSec: any}|null, audio: {codec: any, channels: any, sampleRate: any, durationSec: any}|null, decoded: {frame: number, ok: boolean}[]}} Actual
 */

/** 解読して確かめるコマ: 最初・真ん中・最後と、つなぎ目の直後（最大 5 か所。多ければ全体から均等に）。 @param {number} frameCount @param {readonly (number|null)[]} firstFrames */
export function probeFramesFor(frameCount, firstFrames) {
  const joins = firstFrames.slice(1).filter(k => k !== null), n = Math.min(5, joins.length);
  const picked = Array.from({ length: n }, (_, i) => /** @type {number} */ (joins[n === 1 ? 0 : Math.round(i * (joins.length - 1) / (n - 1))]));
  return [...new Set([0, Math.floor((frameCount - 1) / 2), frameCount - 1, ...picked])].sort((a, b) => a - b);
}

/** 合わない所の一覧（空なら合格）。 @param {Actual} a @param {Expected} e @returns {string[]} */
export function judgeOutput(a, e) {
  const out = [], frameSec = e.frameRate.den / e.frameRate.num;
  /** @param {unknown} ok @param {string} code */
  const need = (ok, code) => { if (!ok) out.push(code); };
  const near = (/** @type {any} */ x, /** @type {number} */ want, /** @type {number} */ tol) => typeof x === 'number' && Math.abs(x - want) <= tol;
  if (!a.video) out.push('NO_VIDEO');
  else {
    need(a.video.codec === 'avc', 'VIDEO_CODEC');
    need(a.video.width === e.width && a.video.height === e.height, 'VIDEO_SIZE');
    need(a.video.frames === e.frameCount, 'VIDEO_FRAMES');
    need(near(a.video.durationSec, e.durationUs / 1e6, frameSec + 1e-4), 'VIDEO_DURATION');
  }
  if (!a.audio) out.push('NO_AUDIO');
  else {
    need(a.audio.codec === e.audioCodec, 'AUDIO_CODEC');
    need(a.audio.channels === 2, 'AUDIO_CHANNELS');
    need(a.audio.sampleRate === 48000, 'AUDIO_RATE');
    need(near(a.audio.durationSec, e.audioSamples / 48000, 0.1), 'AUDIO_DURATION');
  }
  need(e.probeFrames.every(k => a.decoded.some(d => d.frame === k && d.ok)), 'DECODE');
  return out;
}

/**
 * Mediabunny で開き直して読む。
 * @param {any} mb @param {Blob} file @param {Expected} e @param {() => void} [check] 中止されていたら例外を投げる
 * @returns {Promise<Actual>}
 */
export async function inspectOutput(mb, file, e, check = () => {}) {
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
    /** @type {Actual} */
    const r = { video: null, audio: null, decoded: [] };
    if (vt) {
      r.video = { codec: await vt.getCodec(), width: await vt.getDisplayWidth(), height: await vt.getDisplayHeight(), frames: (await vt.computePacketStats()).packetCount, durationSec: await vt.computeDuration() };
      check();
      const sink = new mb.VideoSampleSink(vt), sec = e.frameRate.den / e.frameRate.num;
      for (const frame of e.probeFrames) {
        check();
        let ok = false;
        try {
          const s = await sink.getSample(frame * sec + sec / 4);
          if (s) { ok = Math.abs(s.timestamp - frame * sec) < sec / 2 && s.displayWidth === e.width && s.displayHeight === e.height; s.close(); }
        } catch (_) { ok = false; }
        r.decoded.push({ frame, ok });
      }
    }
    if (at) r.audio = { codec: await at.getCodec(), channels: await at.getNumberOfChannels(), sampleRate: await at.getSampleRate(), durationSec: await at.computeDuration() };
    return r;
  } finally { try { input.dispose(); } catch (_) { /* 片付け */ } }
}
