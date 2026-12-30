// 無音の区間を探す（VS-82）。書き出しと同じ音の作り方（export/audio-mix.js）で、編集の時刻の音を作り、audio/silence.js に入れる。
// - 見るのは、動画の音と声・効果音。BGM は呼ぶ側が外して渡す（鳴り続ける BGM があると、無音が無くなるため）。
// - 大きさは素材そのままで見る（場面の音量・フェード・消音・ノイズリダクション、動画の音の段の音量は使わない）。
// - 音の無い場面（写真・音の無い動画・リンクを解いた場面・速すぎて鳴らさない場面）は、無音とは数えない（黙って削らないため）。
import { createSilenceDetector, silenceRangeUs } from '../audio/silence.js';
import { stretchedClip } from '../playback/speed-audio.js';
import { createAudioMixer } from './audio-mix.js';

const RATE = 48000, BLOCK = RATE;

/** 調べるための再生リスト（音量の設定を外したもの）。 @param {any} playlist */
function rawPlaylist(playlist) {
  const clips = playlist.clips.map((/** @type {any} */ c) => { const { sound: _, noiseReduction: _n, ...rest } = c; return rest; });
  const audio = playlist.audio && { originalGain: 1, clips: playlist.audio.clips.map((/** @type {any} */ { noiseReduction: _n, ...c }) => (c.fromVideo ? { ...c, gain: 1, fadeInUs: 0, fadeOutUs: 0 } : c)) };
  return { ...playlist, clips, ...(audio ? { audio } : {}) };
}

/** 区間の一覧から、守る区間を抜く。 @param {{startUs: number, endUs: number}[]} ranges @param {{startUs: number, endUs: number}[]} keep */
export function subtractRanges(ranges, keep) {
  let out = ranges;
  for (const k of keep) {
    out = out.flatMap(r => (k.endUs <= r.startUs || k.startUs >= r.endUs ? [r] : [
      ...(r.startUs < k.startUs ? [{ startUs: r.startUs, endUs: k.startUs }] : []),
      ...(k.endUs < r.endUs ? [{ startUs: k.endUs, endUs: r.endUs }] : [])
    ]));
  }
  return out;
}

/**
 * @param {{playlist: any, sources: Map<string, {audio: any}>, thresholdDb: number, minSilenceMs: number, padMs: number,
 *   signal?: AbortSignal, onProgress?: (ratio: number) => void, pause?: () => Promise<unknown>}} o
 *   sources: sourceKey → 音の取り出し口（音が無ければ audio: null）
 * @returns {Promise<{startUs: number, endUs: number}[]|null>} 編集の時刻の区間。中止なら null
 */
export async function scanSilence(o) {
  const playlist = rawPlaylist(o.playlist);
  const detector = createSilenceDetector({ sampleRate: RATE, channels: 2, thresholdDb: o.thresholdDb, minSilenceMs: o.minSilenceMs, padMs: o.padMs });
  const mixer = createAudioMixer({ playlist, sources: o.sources, sampleRate: RATE, channels: 2 });
  try {
    for (;;) {
      if (o.signal && o.signal.aborted) return null;
      const part = await mixer.next(BLOCK);
      if (!part) break;
      detector.push(part.channels);
      if (o.onProgress) o.onProgress(mixer.rendered / mixer.totalSamples);
      if (o.pause) await o.pause();
    }
  } finally { await mixer.dispose(); }
  const silent = playlist.clips.filter((/** @type {any} */ c) => c.image || !o.sources.get(c.sourceKey)?.audio || stretchedClip(c).muted)
    .map((/** @type {any} */ c) => ({ startUs: c.timelineStartUs, endUs: c.timelineEndUs }));
  const frameUs = Math.ceil(1e6 * playlist.frameRate.den / playlist.frameRate.num);
  return subtractRanges(detector.finish().map(r => silenceRangeUs(r, RATE)), silent).filter(r => r.endUs - r.startUs >= frameUs);
}
