// P0: environment and capability report (no network, no credentials).
import { runBodyGuardSelfTest } from './self-test.js';

const unk = 'unknown';

export function collectEnvironment(g = globalThis) {
  const nav = g.navigator ?? {};
  const scr = g.screen ?? {};
  const perfTypes = g.PerformanceObserver?.supportedEntryTypes ?? [];
  const conn = nav.connection ?? null;
  return {
    userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : unk,
    platformHint: nav.userAgentData?.platform ?? unk,
    protocol: g.location?.protocol ?? unk,
    secureContext: typeof g.isSecureContext === 'boolean' ? g.isSecureContext : unk,
    hardwareConcurrency: Number.isInteger(nav.hardwareConcurrency) ? nav.hardwareConcurrency : unk,
    deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : unk, // browser-exposed bucket, not physical RAM
    screen: { width: scr.width ?? unk, height: scr.height ?? unk, devicePixelRatio: g.devicePixelRatio ?? unk },
    networkConditionLabel: unk, // set by the person running the test; the browser value below is a hint only
    connectionHint: conn ? { effectiveType: conn.effectiveType ?? unk, saveData: conn.saveData ?? unk } : unk,
    memoryApi: g.performance?.memory ? 'available' : unk,
  };
}

export function collectCapabilities(g = globalThis) {
  const perfTypes = g.PerformanceObserver?.supportedEntryTypes ?? [];
  return {
    fetch: typeof g.fetch === 'function',
    abortController: typeof g.AbortController === 'function',
    readableStream: typeof g.ReadableStream === 'function',
    cryptoSubtle: typeof g.crypto?.subtle?.digest === 'function',
    textDecoder: typeof g.TextDecoder === 'function',
    indexedDbPresent: typeof g.indexedDB !== 'undefined', // presence only; not used in M1
    videoDecoderPresent: typeof g.VideoDecoder === 'function', // information only; not used in M1
    requestVideoFrameCallbackPresent: typeof g.HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in g.HTMLVideoElement.prototype,
    longTaskObserver: perfTypes.includes('longtask') ? 'supported' : 'unsupported',
    eventTimingObserver: perfTypes.includes('event') ? 'supported' : 'unsupported',
  };
}

export async function collectStorageEstimate(g = globalThis) {
  try {
    if (g.navigator?.storage?.estimate) {
      const e = await g.navigator.storage.estimate();
      return { quotaBytes: e.quota ?? unk, usageBytes: e.usage ?? unk };
    }
  } catch { /* fall through */ }
  return unk;
}

export async function runP0({ g = globalThis, now = () => performance.now() } = {}) {
  const environment = collectEnvironment(g);
  const capabilities = collectCapabilities(g);
  environment.storageEstimate = await collectStorageEstimate(g);
  const requirements = [
    { id: 'secure-context', required: true, pass: environment.secureContext === true, note: 'Needed for Web Crypto and for Google sign-in origins.' },
    { id: 'fetch-abort-streams', required: true, pass: capabilities.fetch && capabilities.abortController && capabilities.readableStream, note: 'Needed for bounded Range reads and cancellation.' },
    { id: 'web-crypto-digest', required: true, pass: capabilities.cryptoSubtle, note: 'Needed for SHA-256 of the local fixture.' },
  ];
  const selfTest = await runBodyGuardSelfTest({ now });
  requirements.push({ id: 'stop-logic-self-test', required: true, pass: selfTest.passed, note: 'Synthetic, offline: 200 / overrun / short / missing Content-Range stop without whole-file reads.' });
  const status = requirements.filter((r) => r.required).every((r) => r.pass) ? 'passed' : 'failed';
  return { environment, phase: { id: 'P0', name: 'environment-and-capabilities', status, capabilities, requirements, selfTest } };
}
