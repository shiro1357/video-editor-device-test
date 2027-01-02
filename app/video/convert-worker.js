// SPDX-License-Identifier: GPL-2.0-or-later（ffmpeg.wasm を直接呼ぶ部分。全文は ../vendor/ffmpeg/LICENSE-GPL-2.0.txt）
// 変換を画面と別の場所で動かす（画面が固まらないように）。中止は、呼ぶ側がこの worker を止める。
import createFFmpegCore from '../vendor/ffmpeg/ffmpeg-core.js';
import { CONVERT_MAX_AUDIO_SECONDS, CONVERT_MAX_SECONDS, audioArgs, convertArgs, logSeconds } from './convert-args.js';

self.onmessage = async event => {
  const { file, audio } = event.data;
  const max = audio ? CONVERT_MAX_AUDIO_SECONDS : CONVERT_MAX_SECONDS, output = audio ? '/out.wav' : '/out.mp4';
  let stage = 'load';
  try {
    const coreURL = new URL('../vendor/ffmpeg/ffmpeg-core.js', import.meta.url).href;
    const wasmURL = new URL('../vendor/ffmpeg/ffmpeg-core.wasm', import.meta.url).href;
    const core = await createFFmpegCore({ mainScriptUrlOrBlob: coreURL + '#' + btoa(JSON.stringify({ wasmURL })) });
    let total = 0, done = 0, tooLong = false, noSpace = false;
    core.setLogger(({ message }) => {
      const d = logSeconds(message, 'Duration: ');
      if (d !== null && !total) { total = d; tooLong = d > max; }
      if (/out of memory|Cannot enlarge memory|No space left/i.test(message)) noSpace = true;
      const t = logSeconds(message, 'time=');
      if (t !== null) done = t;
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
    core.exec(...(audio ? audioArgs : convertArgs)('/in/source', output));
    if (core.ret !== 0) { self.postMessage({ code: noSpace ? 'CONVERT_NO_MEMORY' : 'CONVERT_FAILED' }); return; }
    // 長さが書かれていないファイルは、出来上がりの長さで確かめる
    if (done > max) { self.postMessage({ code: 'CONVERT_TOO_LONG' }); return; }
    const out = core.FS.readFile(output);
    self.postMessage({ buffer: out.buffer }, [out.buffer]);
  } catch (e) {
    self.postMessage({ code: stage === 'load' ? 'CONVERT_UNAVAILABLE' : stage === 'run' ? 'CONVERT_NO_MEMORY' : 'CONVERT_FAILED' });
  }
};
