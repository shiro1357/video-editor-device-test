// 変換を画面と別の場所で動かす（画面が固まらないように）。中止は、呼ぶ側がこの worker を止める。
import createFFmpegCore from '../vendor/ffmpeg/ffmpeg-core.js';
import { CONVERT_MAX_SECONDS, convertArgs, logSeconds } from './convert-args.js';

self.onmessage = async event => {
  const { file } = event.data;
  let stage = 'load';
  try {
    const coreURL = new URL('../vendor/ffmpeg/ffmpeg-core.js', import.meta.url).href;
    const wasmURL = new URL('../vendor/ffmpeg/ffmpeg-core.wasm', import.meta.url).href;
    const core = await createFFmpegCore({ mainScriptUrlOrBlob: coreURL + '#' + btoa(JSON.stringify({ wasmURL })) });
    let total = 0, tooLong = false, noSpace = false;
    core.setLogger(({ message }) => {
      const d = logSeconds(message, 'Duration: ');
      if (d !== null && !total) { total = d; tooLong = d > CONVERT_MAX_SECONDS; }
      if (/out of memory|Cannot enlarge memory|No space left/i.test(message)) noSpace = true;
      const t = logSeconds(message, 'time=');
      if (t !== null && total) self.postMessage({ progress: Math.min(1, t / total) });
    });
    stage = 'open';
    core.FS.mkdir('/in');
    // 元の動画はメモリーへ写さず、必要な所だけ読む（WORKERFS）。名前は固定（元の名前は使わない）
    core.FS.mount(core.FS.filesystems.WORKERFS, { blobs: [{ name: 'source', data: file }] }, '/in');
    // 先に長さだけを読む（出力を指定しないので、すぐ終わる）
    core.exec('-i', '/in/source');
    core.reset();
    if (tooLong) { self.postMessage({ code: 'CONVERT_TOO_LONG' }); return; }
    stage = 'run';
    core.exec(...convertArgs('/in/source', '/out.mp4'));
    if (core.ret !== 0) { self.postMessage({ code: noSpace ? 'CONVERT_NO_MEMORY' : 'CONVERT_FAILED' }); return; }
    const out = core.FS.readFile('/out.mp4');
    self.postMessage({ buffer: out.buffer }, [out.buffer]);
  } catch (e) {
    self.postMessage({ code: stage === 'load' ? 'CONVERT_UNAVAILABLE' : stage === 'run' ? 'CONVERT_NO_MEMORY' : 'CONVERT_FAILED' });
  }
};
