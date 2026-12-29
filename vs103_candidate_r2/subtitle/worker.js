// 聞き取り（Whisper）を、画面を止めないように Worker で動かす。音は外へ送らない。
// 最初の 1 回だけ、聞き取りの部品（約 80 MB）を huggingface.co から受け取り、ブラウザーに残す。
import { env, pipeline } from '../vendor/transformers/transformers.min.js';

const MODEL = 'onnx-community/whisper-base', REVISION = '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c';
env.allowLocalModels = false;
const wasm = /** @type {any} */ (env.backends.onnx.wasm);
wasm.wasmPaths = new URL('../vendor/transformers/', import.meta.url).href;
wasm.numThreads = 1;
wasm.proxy = false;

self.onmessage = async ({ data }) => {
  try {
    const loaded = /** @type {Record<string, [number, number]>} */ ({});
    const recognize = await pipeline('automatic-speech-recognition', MODEL, {
      revision: REVISION, device: 'wasm', dtype: 'q8',
      progress_callback: (/** @type {any} */ p) => {
        if (p.status !== 'progress' || !p.total) return;
        loaded[p.file] = [p.loaded, p.total];
        const sum = Object.values(loaded).reduce((a, [l, t]) => [a[0] + l, a[1] + t], [0, 0]);
        self.postMessage({ type: 'download', loaded: sum[0], total: sum[1] });
      }
    });
    self.postMessage({ type: 'listening' });
    const result = await recognize(data.samples, { language: data.language, task: 'transcribe', return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 });
    self.postMessage({ type: 'done', chunks: /** @type {any} */ (result).chunks || [] });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(/** @type {any} */ (e)?.message || e) });
  }
};
