// できたファイルの検査。合格するまで「できました」と出さない。inspectOutput が読み、judgeOutput（純粋な関数）が決める。中身（絵・音）の比べ方は content-check.js。
import { sameSound, samePicture, loudestNear } from './content-check.js';

/**
 * @typedef {{width: number, height: number, frameRate: {num: number, den: number}, frameCount: number, durationUs: number, audioCodec: string, audioSamples: number, probeFrames: number[],
 *   looks?: {frame: number, look: number[]}[], sounds?: import('./content-check.js').Spot[],
 *   silent?: boolean, videoCodec?: string, channels?: number, sampleRate?: number, container?: string}} Expected looks・sounds: 書き出し中に覚えた絵と音（無ければ比べない）。後ろの 4 つが無ければ、第 1 弾の設定（H.264・ステレオ・48 kHz。入れ物は見ない）
 * @typedef {{video: {codec: any, width: any, height: any, frames: any, durationSec: any, shortFrames?: number}|null, audio: {codec: any, channels: any, sampleRate: any, durationSec: any}|null, decoded: {frame: number, ok: boolean, look?: number[]|null}[], sounds?: (number|null)[]|null, container?: string|null}} Actual
 */

/** 解読して確かめるコマ: 最初・真ん中・最後と、つなぎ目の直後（最大 5 か所。多ければ全体から均等に）。 @param {number} frameCount @param {readonly (number|null)[]} firstFrames */
export function probeFramesFor(frameCount, firstFrames) {
  const joins = firstFrames.slice(1).filter(k => k !== null), n = Math.min(5, joins.length);
  const picked = Array.from({ length: n }, (_, i) => /** @type {number} */ (joins[n === 1 ? 0 : Math.round(i * (joins.length - 1) / (n - 1))]));
  return [...new Set([0, Math.floor((frameCount - 1) / 2), frameCount - 1, ...picked])].sort((a, b) => a - b);
}

/** 合わない所の一覧（空なら合格）。 @param {Actual} a @param {Expected} e @returns {string[]} */
export function judgeOutput(a, e) {
  const out = [], frameSec = e.frameRate.den / e.frameRate.num, rate = e.sampleRate ?? 48000;
  /** @param {unknown} ok @param {string} code */
  const need = (ok, code) => { if (!ok) out.push(code); };
  const near = (/** @type {any} */ x, /** @type {number} */ want, /** @type {number} */ tol) => typeof x === 'number' && Math.abs(x - want) <= tol;
  if (!a.video) out.push('NO_VIDEO');
  else {
    need(a.video.codec === (e.videoCodec ?? 'avc'), 'VIDEO_CODEC');
    need(a.video.width === e.width && a.video.height === e.height, 'VIDEO_SIZE');
    need(a.video.frames === e.frameCount, 'VIDEO_FRAMES');
    // 長さが半コマに満たないコマ。全体の長さの検査は 1 コマの差を許すので、最後のコマが 0 でも通ってしまう（VS-41）
    need(!a.video.shortFrames, 'VIDEO_FRAME_LENGTH');
    need(near(a.video.durationSec, e.durationUs / 1e6, frameSec + 1e-4), 'VIDEO_DURATION');
  }
  if (e.silent) need(!a.audio, 'AUDIO_FOUND'); // 音を作らない依頼（区間のレンダリング）
  else if (!a.audio) out.push('NO_AUDIO');
  else {
    need(a.audio.codec === e.audioCodec, 'AUDIO_CODEC');
    need(a.audio.channels === (e.channels ?? 2), 'AUDIO_CHANNELS');
    need(a.audio.sampleRate === rate, 'AUDIO_RATE');
    need(near(a.audio.durationSec, e.audioSamples / rate, 0.1), 'AUDIO_DURATION');
  }
  if (e.container) need(a.container === e.container, 'CONTAINER');
  need(e.probeFrames.every(k => a.decoded.some(d => d.frame === k && d.ok)), 'DECODE');
  // 中身: 読めたものだけを比べる
  need((e.looks || []).every(w => { const d = a.decoded.find(x => x.frame === w.frame); return !d || !d.ok || !d.look || samePicture(w.look, d.look); }), 'PICTURE_MISMATCH');
  need(!e.sounds || !a.sounds || sameSound(e.sounds, a.sounds), 'SOUND_MISMATCH');
  return out;
}

/** 不合格の理由（code）。中身だけが違うときは、そのまま PICTURE_MISMATCH か SOUND_MISMATCH。 @param {readonly string[]} problems judgeOutput の答え（中身の分は最後に並ぶ） */
export const codeOfProblems = problems => (['PICTURE_MISMATCH', 'SOUND_MISMATCH'].includes(problems[0]) ? problems[0] : 'VERIFY_FAILED');

/**
 * Mediabunny で開き直して読む。
 * @param {any} mb @param {Blob} file @param {Expected} e @param {() => void} [check] 中止されていたら例外を投げる
 * @param {(sample: any) => (number[]|null)} [lookAt] 解読したコマの小さな絵
 * @returns {Promise<Actual>}
 */
export async function inspectOutput(mb, file, e, check = () => {}, lookAt = () => null) {
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const vt = await input.getPrimaryVideoTrack(), at = await input.getPrimaryAudioTrack();
    /** @type {Actual} */
    const r = { video: null, audio: null, decoded: [], container: null };
    if (e.container) { const f = await input.getFormat(); r.container = f === mb.QTFF ? 'mov' : f === mb.MP4 ? 'mp4' : null; }
    if (vt) {
      let shortFrames = 0;
      const half = e.frameRate.den / e.frameRate.num / 2;
      for await (const p of new mb.EncodedPacketSink(vt).packets(undefined, undefined, { metadataOnly: true })) { if (!(p.duration >= half)) shortFrames++; check(); }
      r.video = { codec: await vt.getCodec(), width: await vt.getDisplayWidth(), height: await vt.getDisplayHeight(), frames: (await vt.computePacketStats()).packetCount, durationSec: await vt.computeDuration(), shortFrames };
      check();
      const sink = new mb.VideoSampleSink(vt), sec = e.frameRate.den / e.frameRate.num;
      for (const frame of e.probeFrames) {
        check();
        let ok = false, look = null;
        try {
          const s = await sink.getSample(frame * sec + sec / 4);
          if (s) { try { ok = Math.abs(s.timestamp - frame * sec) < sec / 2 && s.displayWidth === e.width && s.displayHeight === e.height; if (ok) look = lookAt(s); } finally { s.close(); } }
        } catch (_) { ok = false; }
        r.decoded.push({ frame, ok, look });
      }
    }
    if (at) r.audio = { codec: await at.getCodec(), channels: await at.getNumberOfChannels(), sampleRate: await at.getSampleRate(), durationSec: await at.computeDuration() };
    // 音: 解読できない端末・読めないときは比べない（長さなどの検査は上でしている）
    if (at && e.sounds && e.sounds.length && await at.canDecode()) {
      const sink = new mb.AudioBufferSink(at), found = [];
      for (const spot of e.sounds) { check(); found.push(await loudestNear(sink, spot, e.sampleRate ?? 48000).catch(() => null)); }
      r.sounds = found;
    }
    return r;
  } finally { try { input.dispose(); } catch (_) { /* 片付け */ } }
}

/**
 * 音だけの書き出し（VS-60。m4a・wav）で、できたファイルを読む。
 * @param {any} mb @param {Blob} file @param {{sampleRate: number, sounds: any[]}} e
 */
export async function inspectAudio(mb, file, e) {
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const at = await input.getPrimaryAudioTrack(), vt = await input.getPrimaryVideoTrack(), format = await input.getFormat();
    if (!at) return { video: !!vt, audio: null, container: null, sounds: null };
    const r = { video: !!vt, audio: { codec: await at.getCodec(), channels: await at.getNumberOfChannels(), sampleRate: await at.getSampleRate(), durationSec: await at.computeDuration() }, container: format === mb.WAVE ? 'wav' : format === mb.MP4 ? 'm4a' : null, sounds: /** @type {(number|null)[]|null} */ (null) };
    if (e.sounds.length && await at.canDecode()) {
      const sink = new mb.AudioBufferSink(at), found = [];
      for (const spot of e.sounds) found.push(await loudestNear(sink, spot, e.sampleRate).catch(() => null));
      r.sounds = found;
    }
    return r;
  } finally { try { input.dispose(); } catch (_) { /* 片付け */ } }
}
