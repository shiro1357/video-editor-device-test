// マイクの録音。録った音は、取り込みで必ず読める WAV（16 ビット・モノラル・48 kHz）にする。
// ブラウザーが録る形（Safari は MP4/AAC、Chrome は WebM/Opus）は端末で違うので、録り終えてから 1 回だけ解読して作り直す。
// 数値は「実験的な初期値」。

export const RECORD_RATE = 48000;
/** 録音の長さの上限（WAV で約 58 MB）。 */
export const RECORD_MAX_MS = 10 * 60 * 1000;

/** -1〜1 の音の並び（チャンネルごと）を混ぜて、モノラル 16 ビットの WAV にする。 @param {readonly Float32Array[]} channels @param {number} rate @returns {ArrayBuffer} */
export function encodeWav(channels, rate) {
  const frames = channels.length ? channels[0].length : 0;
  const buffer = new ArrayBuffer(44 + frames * 2), v = new DataView(buffer);
  const tag = (/** @type {number} */ at, /** @type {string} */ s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i++) {
    let x = 0;
    for (const c of channels) x += c[i];
    x = Math.max(-1, Math.min(1, x / channels.length));
    v.setInt16(44 + i * 2, Math.round(x * 32767), true);
  }
  return buffer;
}

/** 録音中は「録りながら鳴らす」にして、終わったら戻す（この設定があるのは Safari だけ）。 @param {string} type */
function audioSession(type) {
  const s = /** @type {any} */ (navigator).audioSession;
  if (s) try { s.type = type; } catch (_) { /* 使えなければ、そのまま */ }
}

/**
 * マイクを開く（許可を聞かれるのはここ）。start で録り始め、stop で WAV を返す。cancel は捨てる。どちらもマイクを放す。
 */
export async function openMicrophone() {
  audioSession('play-and-record');
  /** @type {MediaStream} */ let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { audioSession('auto'); throw e; }
  const release = () => { for (const t of stream.getTracks()) t.stop(); audioSession('auto'); };
  /** @type {MediaRecorder} */ let recorder;
  try { recorder = new MediaRecorder(stream); } catch (e) { release(); throw e; }
  /** @type {Blob[]} */ const chunks = [];
  recorder.addEventListener('dataavailable', e => { if (e.data.size) chunks.push(e.data); });
  return {
    start: () => recorder.start(1000),
    cancel() { if (recorder.state !== 'inactive') recorder.stop(); release(); },
    async stop() {
      try {
        if (recorder.state !== 'inactive') await new Promise(done => { recorder.addEventListener('stop', done, { once: true }); recorder.stop(); });
      } finally { release(); }
      const bytes = await new Blob(chunks).arrayBuffer();
      const sound = await new OfflineAudioContext(1, 1, RECORD_RATE).decodeAudioData(bytes); // 48 kHz に直して読む
      return encodeWav(Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i)), sound.sampleRate);
    }
  };
}
