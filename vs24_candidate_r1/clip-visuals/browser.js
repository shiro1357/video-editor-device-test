// ブラウザーの本物の部品（Mediabunny・canvas・IndexedDB）で組み立てる。
import { loadMediabunny } from '../playback/source.js';
import { createVisualCache, mediaIdOf } from './cache.js';
import { createClipVisuals } from './clip-visuals.js';
import { createBrowserHost } from './host.js';
import { createIdbVisualBackend } from './idb-backend.js';
import { openVisualSource } from './source.js';

const openCache = () => createVisualCache({
  backend: createIdbVisualBackend(), now: () => Date.now(),
  estimate: navigator.storage && navigator.storage.estimate ? () => navigator.storage.estimate() : undefined
});

/** @param {{createCanvas: () => HTMLCanvasElement, thumbHeight: number, onChange?: () => void, useCache?: boolean}} o thumbHeight: 絵の高さ（画面の画素。CSS px × devicePixelRatio） */
export const createBrowserClipVisuals = o => createClipVisuals({
  host: createBrowserHost({ createCanvas: o.createCanvas }), cache: o.useCache === false ? null : openCache(),
  openSource: async file => openVisualSource(await loadMediabunny(), file), thumbHeight: o.thumbHeight, onChange: o.onChange
});

/** 動画を保存庫から消したとき: その動画の分を消す（部品を開いていなくても呼べる）。消せたら true。 @param {{sha256: string, size: number}} fingerprint */
export async function forgetVisuals(fingerprint) {
  const c = openCache();
  try { return await c.forget(mediaIdOf(fingerprint)); } finally { await c.close(); }
}
