// 段の並びと、吸い付きの計算（VS-75）。純粋な関数（DOM に触らない）。

/** 画面で、この距離以内なら吸い付く（承認した見本の値）。 */
export const SNAP_PX = 12;
/** 元の動画の音が入る段の ID（project/linked-audio.js の ORIGINAL_AUDIO_TRACK_ID と同じ）。 */
const ORIGINAL_AUDIO = 'track-original-audio';

/**
 * 動かしている端（edges。コマの位置）を delta コマ動かした所が、targets のどれかの SNAP_PX 以内なら、そこに合うコマ数。無ければ null。いちばん近いものを選ぶ。
 * @param {readonly number[]} edges @param {readonly number[]} targets @param {number} delta 指の移動（コマ。小数） @param {number} pxPerFrame
 */
export function pickSnap(edges, targets, delta, pxPerFrame) {
  let best = null, away = Infinity;
  for (const x of edges) for (const n of targets) {
    const d = Math.abs(n - x - delta) * pxPerFrame;
    if (d <= SNAP_PX && d < away) { away = d; best = Math.round(n - x); }
  }
  return best;
}

/**
 * 画面の上から下の順の段: 文字・声・BGM・重ねる物・メイン（メインより奥の段は、その下）。元の動画の音の段は、メインに含めて出さない。
 * @param {any} seq @returns {{kind: 'text'|'voice'|'bgm'|'overlay'|'main', track: any, name: string}[]}
 */
export function rowsOf(seq) {
  const main = seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId) || seq.videoTracks[0];
  if (!main) return [];
  const front = (/** @type {any[]} */ list) => list.slice().sort((a, b) => b.zOrder - a.zOrder);
  const texts = front(seq.textTracks || []), over = front(seq.videoTracks.filter((/** @type {any} */ t) => t !== main));
  const audio = seq.audioTracks.filter((/** @type {any} */ t) => t.id !== ORIGINAL_AUDIO && !t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined)).sort((/** @type {any} */ a, /** @type {any} */ b) => b.order - a.order);
  const below = (/** @type {any} */ t) => main.zOrder !== undefined && t.zOrder < main.zOrder;
  /** @param {'text'|'voice'|'bgm'|'overlay'} kind @param {any[]} tracks @param {string} name */
  const rows = (kind, tracks, name) => tracks.map((track, i) => ({ kind, track, name: tracks.length > 1 ? name + ' ' + (tracks.length - i) : name }));
  return [
    ...rows('text', texts.filter(t => !below(t)), '文字'),
    ...rows('voice', audio.filter((/** @type {any} */ t) => t.followMode === 'follow-main'), '声'),
    ...rows('bgm', audio.filter((/** @type {any} */ t) => t.followMode !== 'follow-main'), 'BGM'),
    ...rows('overlay', over.filter(t => !below(t)), '重ね'),
    { kind: 'main', track: main, name: 'メイン' },
    ...rows('overlay', over.filter(below), '奥の重ね'),
    ...rows('text', texts.filter(below), '奥の文字')
  ];
}
