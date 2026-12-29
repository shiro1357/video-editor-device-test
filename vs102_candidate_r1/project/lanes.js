// 段（lane）の共通の決まり（番号 7。v1.7）。純粋な関数。仕様: docs/design/project-model-v1.7.md
// 主の映像の段を 0 として、上が +1・+2…（T+1・T+2）、下が -1・-2…（T-1・T-2）。文字・声・効果音・BGM・重ねる物のトラックは、どの段にも置ける。
// 同じ段に、種類の違うトラックを何本でも置ける（画面では 1 段に見える）。映像と文字は、上の段ほど手前（zOrder が大きい）。
// 主の映像と、動画の音（組の音）のトラックは段を持たない。

/** 段の番号の範囲（±）。実験的な初期値。 */
export const LANE_LIMIT = 99;
/** project/linked-audio.js の ORIGINAL_AUDIO_TRACK_ID と同じ。 */
const ORIGINAL_AUDIO = 'track-original-audio';

/** @param {any} seq */
const mainOf = seq => seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId) || seq.videoTracks[0];

/** 段を持てるトラック（画面に出る順は決めない）。 @param {any} seq @returns {{track: any, visual: boolean}[]} */
export function laneTracks(seq) {
  const main = mainOf(seq);
  if (!main) return [];
  const visual = [...seq.videoTracks, ...(seq.textTracks || [])].filter((/** @type {any} */ t) => t !== main);
  const sound = (seq.audioTracks || []).filter((/** @type {any} */ t) => t.id !== ORIGINAL_AUDIO && !t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined));
  return [...visual.map(track => ({ track, visual: true })), ...sound.map((/** @type {any} */ track) => ({ track, visual: false }))];
}

/** 段の番号を書いたトラックがあるか（番号 7 になる）。 @param {any} project */
export const usesLanes = project => (project?.sequences || []).some((/** @type {any} */ s) => laneTracks(s).some(x => 'lane' in x.track));

/**
 * トラックごとの段の番号。書いてある番号はそのまま。書いていないトラックは:
 * どこにも番号が無い編集（今まで）では、映像と文字は今の前後の順に主の上下へ 1 本ずつ、音は下へ（声・効果音が主の近く、BGM がその下）。
 * 番号がある編集に足されたトラックは、映像と文字はいちばん上（主より奥なら、いちばん下）、音はいちばん下。
 * @param {any} seq @returns {Map<any, number>} トラック → 段
 */
export function laneMap(seq) {
  const all = laneTracks(seq), main = mainOf(seq);
  /** @type {Map<any, number>} */
  const map = new Map();
  for (const { track } of all) if (Number.isInteger(track.lane)) map.set(track, track.lane);
  let top = Math.max(0, ...map.values()), bottom = Math.min(0, ...map.values());
  const rest = all.filter(x => !map.has(x.track));
  const visual = rest.filter(x => x.visual).map(x => x.track);
  for (const t of visual.filter(t => t.zOrder > main.zOrder).sort((a, b) => a.zOrder - b.zOrder)) map.set(t, ++top);
  for (const t of visual.filter(t => t.zOrder <= main.zOrder).sort((a, b) => b.zOrder - a.zOrder)) map.set(t, --bottom);
  const sound = rest.filter(x => !x.visual).map(x => x.track).sort((a, b) => Number(a.followMode === 'fixed') - Number(b.followMode === 'fixed') || a.order - b.order);
  for (const t of sound) map.set(t, --bottom);
  return map;
}

/**
 * 全部のトラックに段の番号を書き、映像と文字の zOrder を段の順にそろえる（seq を書き換える）。同じ段の中の前後は、今の順を保つ。
 * @param {any} seq
 */
export function writeLanes(seq) {
  const map = laneMap(seq), main = mainOf(seq);
  for (const [track, lane] of map) track.lane = lane;
  const visual = laneTracks(seq).filter(x => x.visual).map(x => x.track).sort((a, b) => a.lane - b.lane || a.zOrder - b.zOrder);
  const above = visual.filter(t => t.lane > 0), below = visual.filter(t => t.lane < 0);
  above.forEach((t, i) => { t.zOrder = main.zOrder + 1 + i; });
  below.forEach((t, i) => { t.zOrder = main.zOrder - below.length + i; });
}
