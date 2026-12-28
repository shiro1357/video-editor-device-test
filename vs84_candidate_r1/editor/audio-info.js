// 動画の音の情報（編集データの番号 2 に書く形）を読む。文字を初めて足すとき・番号 2 の編集を開くとき・番号 2 へ動画を足すときだけ使う（文字の無い編集では読まない）。
// 目次だけを読み、解読はしない。Mediabunny は渡してもらう。

/**
 * 動画の主の音 → 編集データの audioStreams（0 個か 1 個）。
 * durationUs は、動画の時刻 0 から音の終わりまで。音が、映像より前に終わっていれば、音は無いものとする。
 * 時刻 0 はここでは計算せず、再生と同じもの（playback/source.js の inspectSource が返す originUs）を渡してもらう。前を切った動画では、最初のコマではなく、見せる範囲の始まり（D-074）。
 * @param {any} mb @param {Blob} file @param {number} originUs 時刻 0（整数マイクロ秒。Mediabunny の時刻） @returns {Promise<any[]>}
 */
export async function readAudioStreams(mb, file, originUs) {
  if (!Number.isSafeInteger(originUs)) throw Object.assign(new Error('動画の時刻 0 が分からない'), { code: 'AUDIO_INFO_MISSING' });
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    if (!video || !audio) return [];
    const durationUs = Math.round(await audio.computeDuration() * 1e6) - originUs;
    if (!(durationUs > 0)) return [];
    const channelCount = await audio.getNumberOfChannels(), streamIndex = (await input.getTracks()).indexOf(audio);
    return [{ streamId: 'audio-' + streamIndex, streamIndex, durationUs, sampleRate: await audio.getSampleRate(), channelCount, channelLayout: channelCount === 1 ? 'mono' : 'stereo' }];
  } finally { try { input.dispose(); } catch (_) { /* 片付け */ } }
}
