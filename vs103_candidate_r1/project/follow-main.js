// 主の映像トラックの場面に「ついて動く」（followMode: 'follow-main'）ものの計算。純粋な関数。仕様: docs/design/project-model-v1.1.md §6
// 場面 = 主の映像トラックのクリップ。どの場面に付いているかは、ものの「始まりの時刻」で決める。'fixed'（BGM など）は動かさない。

import { newTrackId, sortByStart } from './linked-audio.js';
import { followSpeed } from './speed.js';
import { sameCurve } from './speed-curve.js';

/** @param {any[]} clips 主のクリップの終わり（= 動画の長さ） */
const endOf = clips => clips.reduce((m, c) => Math.max(m, c.timelineEndUs), 0);

/** 動画の長さ（主の映像トラックの終わり。空なら 0）。 @param {any} seq v2 の Sequence @returns {number} */
export function mainDurationUs(seq) {
  return endOf(seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId).clips);
}

/** 場面についていて、組の音でないものが入るトラック。 @param {any} seq @returns {any[]} */
export const followTracks = seq => [...seq.videoTracks.filter((/** @type {any} */ t) => t.id !== seq.primaryVideoTrackId), ...seq.audioTracks, ...seq.textTracks].filter(t => t.followMode === 'follow-main');

/**
 * 主のクリップが before から after に変わったあと、ついて動くものの時刻を直す（seq を書き換える）。場面ごと消えたものは消す。
 * before・after の画像クリップにも、命令が付けた仮の sourceInUs / sourceOutUs がある（isImage で見分ける）。
 * @param {any} seq @param {any[]} before @param {any[]} after
 * @param {{isImage: (clip: any) => boolean, shiftAt?: (startUs: number) => number}} o shiftAt: 場面の上に無いものを動かす量（削除・差し込み）。省くと、次の場面との間隔を保つ
 * @returns {{text: string[], audio: string[], video: string[]}} 場面と一緒に消したものの ID
 */
export function followMain(seq, before, after, o) {
  const old = sortByStart(before.slice()), now = sortByStart(after.slice());
  const byId = new Map(now.map(c => [c.id, c]));
  /** @param {number} s @param {number} len @returns {number|null} 新しい始まり。null は場面ごと消えた */
  const place = (s, len) => {
    const own = old.find(c => c.timelineStartUs <= s && s < c.timelineEndUs);
    if (own) {
      const c = byId.get(own.id);
      if (!c) return null;
      if (c.sourceInUs === own.sourceInUs && c.sourceOutUs === own.sourceOutUs && sameCurve(c.speedCurve, own.speedCurve) && c.timelineEndUs - c.timelineStartUs === own.timelineEndUs - own.timelineStartUs) return s + (c.timelineStartUs - own.timelineStartUs);
      // 端を動かした・速さを変えた場面: 動画は同じ絵の上（元の動画の時刻）、画像は同じ時刻に残す
      let t = o.isImage(own) ? s : followSpeed(own, c, s);
      // 速さだけを変えた（元の範囲は同じ）なら、何も削れていない。丸めで終わりに届いても、場面の中に残す
      if (!o.isImage(own) && c.sourceInUs === own.sourceInUs && c.sourceOutUs === own.sourceOutUs) t = Math.min(t, c.timelineEndUs - 1);
      if (t < c.timelineStartUs) return c.timelineStartUs;
      return t < c.timelineEndUs ? t : Math.max(c.timelineStartUs, c.timelineEndUs - len); // 削られたら、残った場面の終わりに終わりを合わせる
    }
    if (o.shiftAt) return s + o.shiftAt(s);
    const next = old.find(c => c.timelineStartUs > s);
    if (!next) return endOf(now) + (s - endOf(old));
    const i = now.findIndex(c => c.id === next.id);
    return Math.max(now[i].timelineStartUs - (next.timelineStartUs - s), i > 0 ? now[i - 1].timelineEndUs : 0); // 手前の別の場面の上には乗せない
  };
  /** @type {{text: string[], audio: string[], video: string[]}} */
  const removed = { text: [], audio: [], video: [] };
  for (const track of followTracks(seq)) {
    track.clips = track.clips.filter((/** @type {any} */ c) => {
      if (c.kind === 'audio' && c.linkedGroupId !== undefined) return true; // 組の音は rebuildLinkedAudio が映像から作る
      const len = c.timelineEndUs - c.timelineStartUs;
      const s = place(c.timelineStartUs, len);
      if (s === null) { removed[c.kind === 'text' ? 'text' : c.kind === 'audio' ? 'audio' : 'video'].push(c.id); return false; }
      c.timelineStartUs = s; c.timelineEndUs = s + len;
      return true;
    });
    sortByStart(track.clips);
  }
  return removed;
}

/** 重なりなしで置けるか。 @param {any[]} clips @param {any} c */
export const fits = (clips, c) => clips.every(x => x.id === c.id || x.timelineEndUs <= c.timelineStartUs || c.timelineEndUs <= x.timelineStartUs);

/** 文字のトラックを、いちばん手前に足す。 @param {any} seq @param {string} followMode @param {boolean} [enabled] */
export function addTextTrack(seq, followMode, enabled = true) {
  const track = { id: newTrackId(seq, 'track-text'), name: '文字', zOrder: topZ(seq) + 1, enabled, followMode, clips: /** @type {any[]} */ ([]) };
  seq.textTracks.push(track);
  return track;
}
/** @param {any} seq @returns {number} */
const topZ = seq => [...seq.videoTracks, ...seq.textTracks].reduce((m, t) => Math.max(m, t.zOrder), 0);

/** 重ねた絵（主でない映像トラック）のトラック。 @param {any} seq @returns {any[]} */
export const overlayTracks = seq => seq.videoTracks.filter((/** @type {any} */ t) => t.id !== seq.primaryVideoTrackId);

/**
 * 重ねた絵のトラックを、いまある絵より手前に足す。描く順番は「主の映像 → 重ねた絵 → 文字」なので、
 * 番号がぶつかる文字のトラックは、順番を変えずに上へ送る（D-091）。
 * @param {any} seq @param {string} followMode @param {boolean} [enabled]
 */
export function addOverlayTrack(seq, followMode, enabled = true) {
  const zOrder = seq.videoTracks.reduce((/** @type {number} */ m, /** @type {any} */ t) => Math.max(m, t.zOrder), 0) + 1;
  if (seq.textTracks.some((/** @type {any} */ t) => t.zOrder === zOrder)) for (const t of seq.textTracks) if (t.zOrder >= zOrder) t.zOrder++;
  const track = { id: newTrackId(seq, 'track-video'), name: '重ねた写真', zOrder, enabled, followMode, clips: /** @type {any[]} */ ([]) };
  seq.videoTracks.push(track);
  return track;
}

/**
 * ついて動いた結果、同じトラックで重なったもの（文字・重ねた絵）を、場面より手前の、空いている別のトラックへ移す。無ければ足す。中身・時刻は変えない（消さない・縮めない）。
 * @param {any} seq @returns {string[]} トラックを移したものの ID
 */
export function separateOverlaps(seq) {
  /** @type {string[]} */
  const moved = [];
  const mainZ = seq.videoTracks.find((/** @type {any} */ t) => t.id === seq.primaryVideoTrackId).zOrder;
  for (const track of followTracks(seq).filter(t => !seq.audioTracks.includes(t))) {
    const isText = seq.textTracks.includes(track);
    let last = -1;
    /** @type {any[]} */
    const over = [];
    track.clips = sortByStart(track.clips).filter((/** @type {any} */ c) => {
      if (c.timelineStartUs < last) { over.push(c); return false; }
      last = c.timelineEndUs;
      return true;
    });
    for (const c of over) {
      // 場面より奥のトラックのもの（番号 5）は、奥のまま
      const below = track.zOrder < mainZ;
      let to = (isText ? seq.textTracks : seq.videoTracks).find((/** @type {any} */ t) => t !== track && t.id !== seq.primaryVideoTrackId && !t.locked && (t.zOrder < mainZ) === below && t.followMode === track.followMode && t.enabled === track.enabled && fits(t.clips, c));
      if (!to) {
        to = isText ? addTextTrack(seq, track.followMode, track.enabled) : addOverlayTrack(seq, track.followMode, track.enabled);
        if (below) to.zOrder = [...seq.videoTracks, ...seq.textTracks].reduce((/** @type {number} */ m, /** @type {any} */ t) => Math.min(m, t.zOrder), 0) - 1;
      }
      to.clips.push(c);
      sortByStart(to.clips);
      moved.push(c.id);
    }
  }
  return moved;
}
