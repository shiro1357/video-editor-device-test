// 映像と音の組（linkedGroupId）。音のクリップを、いつも映像のクリップから作り直す（命令ごとに音の動きを書かないので、ずれない）。
// 仕様: docs/design/project-model-v1.1.md §5。純粋な関数。
import { isSpeedChanged } from './speed.js';

export const ORIGINAL_AUDIO_TRACK_ID = 'track-original-audio';

/** 使われていない ID を作る（乱数を使わない。同じ入力なら同じ ID）。 @param {string} base @param {(id: string) => boolean} used */
export function deriveId(base, used) {
  const b = [...base].slice(0, 240).join('');
  if (!used(b)) return b;
  for (let n = 2; ; n++) if (!used(b + '~' + n)) return b + '~' + n;
}

/** 中身が同じか（項目の並び順は問わない）。 @param {any} a @param {any} b @returns {boolean} */
export function sameValue(a, b) {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  return Array.isArray(a) === Array.isArray(b) && ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameValue(a[k], b[k]));
}

/** Sequence の全クリップ。 @param {any} seq @returns {any[]} */
export const allClips = seq => [...seq.videoTracks, ...seq.audioTracks, ...(seq.textTracks || [])].flatMap(t => t.clips);
/** @param {any} seq */
const allTracks = seq => [...seq.videoTracks, ...seq.audioTracks, ...(seq.textTracks || [])];
/** @param {any} seq @param {string} base */
export const newTrackId = (seq, base) => deriveId(base, id => allTracks(seq).some(t => t.id === id));
/** @param {any} seq @param {string} base */
export const newClipIdFor = (seq, base) => deriveId(base, id => allClips(seq).some(c => c.id === id));
/** @param {any} seq @param {string} base */
export const newGroupId = (seq, base) => deriveId(base, id => allClips(seq).some(c => c.linkedGroupId === id));

/** フェードが長さに収まらなければ短くする（終わりを先に決める）。 @param {number} inUs @param {number} outUs @param {number} len */
export function fitFades(inUs, outUs, len) {
  const fadeOutUs = Math.min(outUs, len);
  return { fadeInUs: Math.min(inUs, len - fadeOutUs), fadeOutUs };
}

/** 場面の暗さ（番号 3）を長さに収める。両方あれば、両方を残す（片方を 0 にしない）。 @param {number} inUs @param {number} outUs @param {number} len */
export function fitSceneFades(inUs, outUs, len) {
  if (inUs + outUs <= len) return { fadeInUs: inUs, fadeOutUs: outUs };
  const fadeInUs = Math.min(inUs, Math.max(Math.floor(len / 2), len - outUs));
  return { fadeInUs, fadeOutUs: Math.min(outUs, len - fadeInUs) };
}

/**
 * 映像のクリップから決まる、音のクリップの区間。1 倍でない映像・音が無い・音が終わったあとの区間なら null。
 * 同じ動画の中では時刻 0 は 1 つ（音のストリームの durationUs は、その 0 から音の終わりまで）。
 * 使うのは、動画の最初の音のストリームだけ。1 倍でない映像は、組の音のクリップを持たない（組の印は残すので、1 倍に戻すと音が作り直される。D-089）。
 * @param {any} clip 映像のクリップ @param {any} asset
 */
export function linkedAudioTimes(clip, asset) {
  const stream = asset && Array.isArray(asset.audioStreams) ? asset.audioStreams[0] : null;
  if (!stream || isSpeedChanged(clip)) return null;
  const sourceOutUs = Math.min(clip.sourceOutUs, stream.durationUs);
  if (!(sourceOutUs > clip.sourceInUs)) return null;
  return {
    streamId: stream.streamId, timelineStartUs: clip.timelineStartUs, timelineEndUs: clip.timelineStartUs + (sourceOutUs - clip.sourceInUs),
    sourceInUs: clip.sourceInUs, sourceOutUs
  };
}

/** 動画の音を置くトラック。組の音があるトラック → 決まった ID のトラック → 新しく作る。 @param {any} seq */
export function originalAudioTrack(seq) {
  const byOrder = seq.audioTracks.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.order - b.order);
  const found = byOrder.find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId !== undefined)) ||
    byOrder.find((/** @type {any} */ t) => t.id === ORIGINAL_AUDIO_TRACK_ID && t.followMode === 'follow-main');
  return found || addAudioTrack(seq, ORIGINAL_AUDIO_TRACK_ID, '動画の音', 'follow-main');
}

/** @param {any} seq @param {string} idBase @param {string} name @param {string} followMode */
export function addAudioTrack(seq, idBase, name, followMode) {
  const order = seq.audioTracks.reduce((/** @type {number} */ m, /** @type {any} */ t) => Math.max(m, t.order), -1) + 1;
  const track = { id: newTrackId(seq, idBase), name, order, enabled: true, muted: false, gain: 1, followMode, clips: /** @type {any[]} */ ([]) };
  seq.audioTracks.push(track);
  return track;
}

/**
 * 組の音を、今の映像から作り直す（seq を書き換える）。音量・左右・消音・フェードは引き継ぐ。
 * 組の映像が無くなった音は消す。組があるのに音が無い映像には、既定の設定で作る（音のある区間へ戻したとき）。
 * @param {any} seq @param {any[]} assets
 * @returns {{removed: string[], created: string[]}} 消えた音・既定の設定で作った音の ID
 */
export function rebuildLinkedAudio(seq, assets) {
  const byId = new Map(assets.map(a => [a.id, a]));
  /** @type {Map<string, any>} */
  const videos = new Map();
  for (const t of seq.videoTracks) for (const c of t.clips) if (c.kind === 'video' && c.linkedGroupId !== undefined) videos.set(c.linkedGroupId, c);
  const have = new Set();
  /** @type {{removed: string[], created: string[]}} */
  const result = { removed: [], created: [] };
  for (const t of seq.audioTracks) {
    t.clips = t.clips.filter((/** @type {any} */ a) => {
      if (a.linkedGroupId === undefined) return true;
      const v = videos.get(a.linkedGroupId);
      const times = v && linkedAudioTimes(v, byId.get(v.assetId));
      if (!times) { result.removed.push(a.id); return false; }
      have.add(a.linkedGroupId);
      Object.assign(a, times, fitFades(a.fadeInUs, a.fadeOutUs, times.timelineEndUs - times.timelineStartUs));
      return true;
    });
  }
  for (const [g, v] of videos) {
    const times = have.has(g) ? null : linkedAudioTimes(v, byId.get(v.assetId));
    if (!times) continue;
    const id = newClipIdFor(seq, 'a-' + v.id);
    originalAudioTrack(seq).clips.push({ kind: 'audio', id, assetId: v.assetId, ...times, gain: 1, pan: 0, fadeInUs: 0, fadeOutUs: 0, muted: false, linkedGroupId: g });
    result.created.push(id);
  }
  for (const t of seq.audioTracks) sortByStart(t.clips);
  return result;
}

/** 分割でできた右側に、新しい組と、設定を引き継いだ音を作る（始まりのフェードは左、終わりのフェードは右）。 @param {any} seq @param {any[]} assets @param {any} right */
export function splitLinkedAudio(seq, assets, right) {
  const old = right.linkedGroupId;
  if (old === undefined) return;
  right.linkedGroupId = newGroupId(seq, 'g-' + right.id);
  const track = seq.audioTracks.find((/** @type {any} */ t) => t.clips.some((/** @type {any} */ c) => c.linkedGroupId === old));
  if (!track) return;
  const a = track.clips.find((/** @type {any} */ c) => c.linkedGroupId === old);
  const times = linkedAudioTimes(right, assets.find(x => x.id === right.assetId));
  if (!times) return; // 音は左だけで終わっている（終わりのフェードも左に残す）
  track.clips.push({ ...a, ...times, id: newClipIdFor(seq, 'a-' + right.id), linkedGroupId: right.linkedGroupId, fadeInUs: 0 });
  a.fadeOutUs = 0;
}

/** @param {any[]} clips */
export const sortByStart = clips => clips.sort((a, b) => a.timelineStartUs - b.timelineStartUs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
