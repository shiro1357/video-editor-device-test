// そのままでは取り込めない動画を MP4（H.264）に、音を WAV に、この端末の中で変換する。ファイルはどこへも送らない。
// - 変換は ffmpeg.wasm（app/vendor/ffmpeg。GPL）。約 32 MB あるので、初めて使うときに読み込む（オフライン用の保存には入れない）。
// - 出来上がりはメモリーで作るので、長さと大きさに上限がある（convert-args.js）。

/** @param {string} code */
const fail = code => Object.assign(new Error(code), { code });

/**
 * @param {File} file
 * @param {{signal?: AbortSignal, onProgress?: (ratio: number) => void, makeWorker?: () => any}} [o]
 * @returns {Promise<File>}
 */
export const convertVideo = (file, o = {}) => run(file, o, false);

/** 音だけを WAV にする（映像があれば捨てる）。 @param {File} file @param {Parameters<typeof convertVideo>[1]} [o] @returns {Promise<File>} */
export const convertAudio = (file, o = {}) => run(file, o, true);

/** @param {File} file @param {{signal?: AbortSignal, onProgress?: (ratio: number) => void, makeWorker?: () => any}} o @param {boolean} audio @returns {Promise<File>} */
function run(file, o, audio) {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) { reject(fail('ABORTED')); return; }
    const worker = o.makeWorker ? o.makeWorker() : new Worker(new URL('./convert-worker.js', import.meta.url), { type: 'module' });
    /** @param {() => void} done */
    const end = done => { o.signal?.removeEventListener('abort', stop); worker.terminate(); done(); };
    const stop = () => end(() => reject(fail('ABORTED')));
    o.signal?.addEventListener('abort', stop, { once: true });
    worker.onerror = () => end(() => reject(fail('CONVERT_UNAVAILABLE')));
    worker.onmessage = (/** @type {any} */ e) => {
      const d = e.data;
      if (typeof d.progress === 'number') { o.onProgress?.(d.progress); return; }
      if (d.code) { end(() => reject(fail(d.code))); return; }
      const name = file.name.replace(/\.[^.]*$/, '') + (audio ? '.wav' : '.mp4');
      end(() => resolve(new File([d.buffer], name, { type: audio ? 'audio/wav' : 'video/mp4', lastModified: file.lastModified })));
    };
    worker.postMessage({ file, audio });
  });
}
