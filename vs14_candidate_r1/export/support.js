// 選んだ設定を、この端末で使えるか（VS-06）。始める前に確かめるだけで、エンコーダーは作らない。navigator・VideoEncoder は外から渡す。
// 【大事】Windows では H.265 を試しもしない（この PC の GPU の障害の記録があるため。CLAUDE.md §2）。画面と実行の両方が、ここを通る。
import { AUDIO_BITRATES } from './constants.js';
import { pickVideoConfig } from './encoder-config.js';
import { isStandardJob, requiredBytes } from './job.js';

/** @param {any} nav */
export function isWindows(nav) {
  const n = nav || {}, hint = n.userAgentData && n.userAgentData.platform;
  return /^win/i.test(hint || '') || /Windows/i.test(n.userAgent || '') || /^win/i.test(n.platform || '');
}

/** isConfigSupported の入口。エンコーダーが無い・Windows の H.265 は、聞かずに「使えない」。 @param {() => any} getNavigator @param {() => any} getEncoder @returns {(c: any) => Promise<{supported?: boolean}>} */
export const supportGuard = (getNavigator, getEncoder) => async c => {
  const E = getEncoder();
  if (!E || (/^(hvc1|hev1)\./.test(c.codec) && isWindows(getNavigator()))) return { supported: false };
  return E.isConfigSupported(c);
};

/** H.265 が使えるか（FHD・30 コマで聞く。ほかの大きさは、選んだときに確かめる）。 @param {(c: any) => Promise<{supported?: boolean}>} isSupported */
export const hevcUsable = async isSupported => (await pickVideoConfig({ width: 1920, height: 1080, frameRate: { num: 30, den: 1 }, video: { codec: 'hevc', bitrate: 8000000 } }, isSupported)) !== null;

/** 空きが足りないか（前の出力を消す前に断るため）。空きが分からなければ、足りるとみなす。 @param {import('./job.js').ExportJob} job @param {number|null} free @param {number} keptBytes 始めるときに消える、前の出力 */
export const lacksSpace = (job, free, keptBytes) => free !== null && free + keptBytes < requiredBytes(job);

/**
 * 使う音のビットレート。初めの値の 192 kbps だけは、使えなければ 128 kbps にする（画面にも書いてある）。ほかは、選んだ値そのもの。無ければ 0。
 * @param {{channels: number, sampleRate: number, bitrate: number}} a @param {string} codec @param {(codec: string, bitrate: number, a: any) => Promise<boolean>} can
 */
export async function pickAudioBitrate(a, codec, can) {
  for (const b of a.bitrate === AUDIO_BITRATES[0] ? AUDIO_BITRATES : [a.bitrate]) if (await can(codec, b, a)) return b;
  return 0;
}

/**
 * 始められない理由（code）。始められるなら null。
 * @param {import('./job.js').ExportJob} job @param {{isSupported: (c: any) => Promise<any>, canEncodeAudio: (codec: string, bitrate: number, a: any) => Promise<boolean>, audioCodec: string}} o
 */
export async function unsupportedReason(job, o) {
  const standard = isStandardJob(job);
  if (!await pickVideoConfig(job.output, o.isSupported)) return standard ? 'VIDEO_ENCODER_UNSUPPORTED' : 'VIDEO_SETTINGS_UNSUPPORTED';
  if (!await pickAudioBitrate(job.output.audio, o.audioCodec, o.canEncodeAudio)) return standard ? 'AUDIO_ENCODER_UNSUPPORTED' : 'AUDIO_SETTINGS_UNSUPPORTED';
  return null;
}
