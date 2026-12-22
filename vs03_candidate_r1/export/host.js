// 書き出しを、ブラウザーの部品（canvas・WebCodecs・OPFS・Wake Lock・画面が隠れた合図）とつなぐ。編集画面と確認ページで使う。
import { loadMediabunny } from '../playback/source.js';
import { STALL_MS } from './constants.js';
import { createMp4Output } from './output.js';
import { runExport } from './run-export.js';
import { createStallWatch } from './stopper.js';
import { inspectOutput } from './verify.js';

/** 画面の処理に順番をゆずる（setTimeout は隠れると 1 秒に間引かれるので使わない）。 */
const pause = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(undefined); }; c.port2.postMessage(0); });

/** 書き出し中だけ画面を消さない。断られても続ける。 */
function keepAwake() {
  const nav = /** @type {any} */ (navigator), info = { supported: !!nav.wakeLock, acquired: 0, released: 0 };
  /** @type {any} */ let lock = null;
  let ended = false;
  const take = async () => {
    if (!nav.wakeLock || ended || lock || document.visibilityState !== 'visible') return;
    try {
      const l = await nav.wakeLock.request('screen');
      if (ended) { await l.release(); return; }
      lock = l; info.acquired++;
      l.addEventListener('release', () => { if (lock === l) { lock = null; if (!ended) info.released++; } });
    } catch (_) { /* 断られた */ }
  };
  return { take, info, async end() { ended = true; const l = lock; lock = null; if (l) { try { await l.release(); } catch (_) { /* 片付け */ } } } };
}

/**
 * 書き出しを始める。
 * @param {{job: any, createOpener: (mb: any) => (sourceKey: string) => Promise<any>, store: any, testing?: {audioCodec?: string},
 *   onUpdate: (s: {phase: string, frames: number, frameCount: number, elapsedMs: number, remainingMs: number|null, stalled: boolean}) => void}} o
 * @returns {{promise: Promise<any>, cancel: () => void}} promise は例外にならない（runExport の結果に、wakeLock・hiddenCount を足したもの）
 */
export function startExport(o) {
  const ctl = new AbortController(), awake = keepAwake(), t0 = performance.now();
  let hiddenCount = document.visibilityState === 'hidden' ? 1 : 0;
  /** @type {any} */ let p = { phase: 'prepare', frames: 0, frameCount: 0 };
  let encodeStart = 0;
  const stall = createStallWatch({ limitMs: STALL_MS, now: () => performance.now() });
  const show = () => {
    const t = performance.now(), ratio = p.frameCount ? p.frames / p.frameCount : 0, spent = t - encodeStart;
    o.onUpdate({ ...p, elapsedMs: t - t0, remainingMs: p.phase === 'encode' && spent > 3000 && ratio > 0.01 ? spent / ratio * (1 - ratio) : null, stalled: stall.tick(p.phase + p.frames, document.visibilityState === 'visible') });
  };
  const timer = setInterval(show, 500);
  const onVisibility = () => { if (document.visibilityState === 'hidden') hiddenCount++; else void awake.take(); };
  document.addEventListener('visibilitychange', onVisibility);
  const promise = (async () => {
    try {
      void awake.take();
      show();
      const mb = await loadMediabunny();
      const r = await runExport({
        job: o.job, openSource: o.createOpener(mb), store: o.store, signal: ctl.signal, wasHidden: () => hiddenCount > 0, pause, testing: o.testing,
        canvas: document.createElement('canvas'),
        createFrame: (canvas, init) => new VideoFrame(canvas, init),
        videoEncoder: {
          isConfigSupported: async c => (typeof VideoEncoder === 'undefined' ? { supported: false } : VideoEncoder.isConfigSupported(c)),
          create: init => new VideoEncoder(init)
        },
        canEncodeAudio: (codec, bitrate) => mb.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48000, bitrate }),
        createOutput: x => createMp4Output(mb, x),
        inspect: (file, expected, check) => inspectOutput(mb, file, expected, check),
        onProgress: x => { if (x.phase === 'encode' && p.phase !== 'encode') encodeStart = performance.now(); p = x; }
      });
      return { ...r, wakeLock: awake.info, hiddenCount };
    } catch (_) { // Mediabunny を読み込めないなど
      return { ok: false, code: 'FAILED', cause: 'LOAD', stats: {}, wakeLock: awake.info, hiddenCount };
    } finally {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      await awake.end();
    }
  })();
  return { promise, cancel: () => ctl.abort() };
}

/** 出来た動画のファイル名（この端末の時刻）。 @param {Date} d */
export function videoFileName(d) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return 'video-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.mp4';
}
