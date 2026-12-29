// 書き出しを、ブラウザーの部品（canvas・WebCodecs・OPFS・Wake Lock・画面が隠れた合図）とつなぐ。編集画面と確認ページで使う。
import { loadMediabunny } from '../playback/source.js';
import { STALL_MS } from './constants.js';
import { createLook } from './content-check.js';
import { createMp4Output } from './output.js';
import { runExport } from './run-export.js';
import { createStallWatch } from './stopper.js';
import { hevcUsable, lacksSpace, supportGuard, unsupportedReason } from './support.js';
import { inspectOutput } from './verify.js';

/** 画面の処理に順番をゆずる（setTimeout は隠れると 1 秒に間引かれるので使わない）。 */
const pause = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(undefined); }; c.port2.postMessage(0); });

/** 書き出し中だけ画面を消さない。断られても続ける。頼んでいる途中のものも含めて、いつも 1 つだけにする。 @param {any} [nav] @param {any} [doc] */
export function keepAwake(nav = navigator, doc = document) {
  const info = { supported: !!nav.wakeLock, acquired: 0, released: 0 };
  /** @type {any} */ let lock = null;
  let ended = false, asking = false, again = false;
  const take = async () => {
    if (asking) { again = true; return; } // 返事を待っている間に、隠れて戻った。返事のあとで、要れば頼み直す
    asking = true;
    try {
      do {
        again = false;
        if (!nav.wakeLock || ended || lock || doc.visibilityState !== 'visible') return;
        try {
          const l = await nav.wakeLock.request('screen');
          if (ended) { await l.release(); return; }
          info.acquired++;
          if (l.released) { info.released++; continue; }
          lock = l;
          l.addEventListener('release', () => { if (lock === l) { lock = null; if (!ended) info.released++; } });
        } catch (_) { /* 断られた */ }
      } while (again);
    } finally { asking = false; }
  };
  return { take, info, async end() { ended = true; const l = lock; lock = null; if (l) { try { await l.release(); } catch (_) { /* 片付け */ } } } };
}

/** H.265 は Windows では試しもしない（support.js）。 */
const videoSupported = supportGuard(() => navigator, () => (typeof VideoEncoder === 'undefined' ? null : VideoEncoder));
/** @param {any} mb @returns {(codec: string, bitrate: number, a: {channels: number, sampleRate: number}) => Promise<boolean>} */
const audioSupported = mb => (codec, bitrate, a) => mb.canEncodeAudio(codec, { numberOfChannels: a.channels, sampleRate: a.sampleRate, bitrate });

/** この端末で H.265 を選べるか（使えると分かったときだけ true）。 */
export const canUseHevc = () => hevcUsable(videoSupported);
/** その依頼を、この端末で始められるか。始められない理由（code）か null。何も作らない・消さない・始めない。
 * @param {any} job @param {{audioCodec?: string}} [testing] @param {{store: any, keptBytes: number}} [space] 渡せば空きも見る。keptBytes: 始めるときに消える、前の出力の大きさ */
export async function checkSettings(job, testing, space) {
  if (space && lacksSpace(job, await space.store.freeBytes(), space.keptBytes)) return 'NO_SPACE';
  return unsupportedReason(job, { isSupported: videoSupported, canEncodeAudio: audioSupported(await loadMediabunny()), audioCodec: (testing && testing.audioCodec) || 'aac' });
}

/**
 * 書き出しを始める。
 * @param {{job: any, createOpener: (mb: any) => (sourceKey: string, kind?: 'video'|'audio') => Promise<any>, store: any, testing?: {audioCodec?: string}, texts?: any, silent?: boolean,
 *   onUpdate: (s: {phase: string, frames: number, frameCount: number, elapsedMs: number, remainingMs: number|null, stalled: boolean}) => void}} o
 *   texts: 文字を描くもの（app/overlay の createTextLayer）。文字のある編集では要る。silent: 音を作らない（区間のレンダリング）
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
  const small = createLook(() => document.createElement('canvas'));
  const promise = (async () => {
    try {
      void awake.take();
      show();
      const mb = await loadMediabunny();
      const r = await runExport({
        job: o.job, openSource: o.createOpener(mb), store: o.store, signal: ctl.signal, wasHidden: () => hiddenCount > 0, pause, testing: o.testing, texts: o.texts, silent: o.silent,
        canvas: document.createElement('canvas'), look: small.look,
        createFrame: (canvas, init) => new VideoFrame(canvas, init),
        videoEncoder: {
          isConfigSupported: videoSupported,
          create: init => new VideoEncoder(init)
        },
        canEncodeAudio: audioSupported(mb),
        createOutput: x => createMp4Output(mb, x),
        inspect: (file, expected, check, lookAt) => inspectOutput(mb, file, expected, check, lookAt),
        onProgress: x => { if (x.phase === 'encode' && p.phase !== 'encode') encodeStart = performance.now(); p = x; }
      });
      return { ...r, wakeLock: awake.info, hiddenCount };
    } catch (_) { // Mediabunny を読み込めないなど
      return { ok: false, code: 'FAILED', cause: 'LOAD', stats: {}, wakeLock: awake.info, hiddenCount };
    } finally {
      clearInterval(timer);
      small.dispose();
      document.removeEventListener('visibilitychange', onVisibility);
      await awake.end();
    }
  })();
  return { promise, cancel: () => ctl.abort() };
}

/** 出来た動画のファイル名（この端末の時刻）。 @param {Date} d @param {string} [container] */
export function videoFileName(d, container) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return 'video-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + (container === 'mov' ? '.mov' : '.mp4');
}
