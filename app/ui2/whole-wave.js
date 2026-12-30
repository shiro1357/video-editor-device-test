// 動画全体の音の波形（目盛りの下の段）。素材ごとの音の大きさを 1 回だけ調べて覚え、編集の並び（切り方・速さ・音量・フェード・BGM・声）に合わせて重ねて描く。
// 切ったり並べ替えたりしても、素材を読み直さない。再生・書き出し・指で触っている間と、画面が隠れている間は、音の解読を止める。
// 絵としての目安: 音の加工・ノイズリダクション・左右の位置は入れない。重なった音は大きさを足して、上限で切る。表示だけで、編集データは変えない。
import { mediaSourceOpener } from '../export/output.js';
import { anyProjectToPlaylist, loadMediabunny } from '../playback/index.js';
import { stretchedClip } from '../playback/speed-audio.js';
import { contentUsAt } from '../project/speed.js';

/** 音の大きさを覚える間隔（1 秒に 100 個）。 */
export const BIN_US = 10000;
/** 続けて計算する時間の上限（ミリ秒）。過ぎたら画面にゆずる。 */
const SLICE_MS = 12;

/** 使う素材ごとの、調べた大きさ @typedef {{bins: Float32Array, atSec: number, done: boolean, failed: boolean}} Source */

/** @param {Float32Array} bins @param {number} n */
function room(bins, n) {
  if (n <= bins.length) return bins;
  const out = new Float32Array(Math.max(n, bins.length * 2));
  out.set(bins);
  return out;
}

/**
 * 再生リストと素材ごとの大きさから、編集の時刻の大きさ（0〜1）を作る。純粋な関数。
 * @param {any} playlist @param {(key: string) => Float32Array|null} binsOf
 */
export function composeWave(playlist, binsOf) {
  const out = new Float32Array(Math.ceil(playlist.durationUs / BIN_US));
  /** @param {any} c @param {number} gain @param {{fadeInUs?: number, fadeOutUs?: number, lengthUs?: number}|null} fade */
  function add(c, gain, fade) {
    const bins = binsOf(c.sourceKey), s = stretchedClip(c);
    if (!bins || c.image || s.muted || !(gain > 0)) return;
    const length = c.timelineEndUs - c.timelineStartUs, source = c.sourceOutUs - c.sourceInUs, rate = source / length;
    const inUs = fade?.fadeInUs || 0, outUs = fade?.fadeOutUs || 0, heard = fade?.lengthUs ?? length;
    const span = c.speedCurve ? { sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, timelineStartUs: 0, timelineEndUs: length, speedCurve: c.speedCurve, ...(c.reversed ? { reversed: true } : {}) } : null;
    // 帯の上の位置 → 元の時刻。逆再生は、終わりから戻る
    const at = (/** @type {number} */ us) => (span ? c.sourceInUs + contentUsAt(span, us) : us * rate + c.sourceInUs);
    const sourceAt = (/** @type {number} */ us) => (c.reversed ? c.sourceInUs + c.sourceOutUs - at(us) : at(us));
    const first = Math.floor(c.timelineStartUs / BIN_US), last = Math.min(out.length, Math.ceil(Math.min(c.timelineEndUs, c.timelineStartUs + heard) / BIN_US));
    for (let i = first; i < last; i++) {
      const us = Math.max(0, i * BIN_US - c.timelineStartUs), a = sourceAt(us), b = sourceAt(Math.min(length, us + BIN_US));
      let top = 0;
      for (let k = Math.max(0, Math.floor(Math.min(a, b) / BIN_US)), end = Math.min(bins.length, Math.max(k + 1, Math.ceil(Math.max(a, b) / BIN_US))); k < end; k++) if (bins[k] > top) top = bins[k];
      const up = inUs > 0 ? Math.min(1, us / inUs) : 1, down = outUs > 0 ? Math.max(0, Math.min(1, (heard - us) / outUs)) : 1;
      out[i] = Math.min(1, out[i] + top * gain * up * down);
    }
  }
  const original = playlist.audio ? playlist.audio.originalGain : 1;
  for (const c of playlist.clips) add(c, (c.sound ? c.sound.gain : 1) * original, c.sound || null);
  for (const c of playlist.audio ? playlist.audio.clips : []) add(c, c.gain, c);
  return out;
}

/**
 * @param {{edit: () => any, busy: () => boolean, onChange: () => void}} o busy: 解読してはいけない間（再生・書き出し・指で触っている）
 */
export function createWholeWave(o) {
  /** @type {Map<string, Source>} */ const sources = new Map();
  let owner = /** @type {any} */ (null), project = /** @type {any} */ (null), playlist = /** @type {any} */ (null);
  let wave = /** @type {Float32Array} */ (new Float32Array(0)), stale = false, working = false, composedAt = 0;
  /** ドラッグで置く前の見積もり: 置いたとしたときの編集データ */
  let tried = /** @type {any} */ (null);
  const stop = () => o.busy() || document.hidden;

  /** 1 つの素材の音を、続きから調べる。 @param {string} key @param {boolean} audioOnly @param {Source} m */
  async function scan(key, audioOnly, m) {
    const e = owner;
    let source = null;
    try {
      const open = mediaSourceOpener(await loadMediabunny(), e.materials.fileOfAsset);
      source = await open(key, audioOnly ? 'audio' : 'video');
      const audio = source.audio;
      if (!audio) { m.done = true; return; }
      const originSec = audio.originUs / 1e6, perSec = 1e6 / BIN_US;
      let t0 = performance.now();
      for await (const { buffer, timestamp } of audio.sink.buffers(originSec + Math.max(0, m.atSec - 0.2))) {
        if (owner !== e || stop()) return;
        const sr = buffer.sampleRate, from = timestamp - originSec;
        m.bins = room(m.bins, Math.ceil((from + buffer.length / sr) * perSec) + 1);
        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
          const d = buffer.getChannelData(ch);
          for (let n = 0; n < d.length; n++) {
            const k = Math.floor((from + n / sr) * perSec), v = Math.abs(d[n]);
            if (k >= 0 && v > m.bins[k]) m.bins[k] = v;
          }
        }
        m.atSec = Math.max(m.atSec, from + buffer.length / sr);
        if (performance.now() - t0 >= SLICE_MS) { stale = true; await new Promise(r => setTimeout(r, 4)); t0 = performance.now(); }
      }
      m.done = true;
    } catch (_) {
      m.failed = true; // この素材の分は平らなまま。自動ではやり直さない
    } finally {
      stale = true;
      try { source?.close(); } catch (_) { /* 片付け */ }
    }
  }
  async function work() {
    if (working) return;
    working = true;
    try {
      while (owner && playlist && !stop()) {
        const next = [...playlist.clips.filter((/** @type {any} */ c) => !c.image).map((/** @type {any} */ c) => [c.sourceKey, false]),
          ...(playlist.audio ? playlist.audio.clips : []).map((/** @type {any} */ c) => [c.sourceKey, !c.fromVideo])]
          .find(([key]) => { const m = sources.get(key); return !m || (!m.done && !m.failed); });
        if (!next) return;
        const [key, audioOnly] = next;
        let m = sources.get(key);
        if (!m) { m = { bins: new Float32Array(1024), atSec: 0, done: false, failed: false }; sources.set(key, m); }
        const e = owner;
        await scan(key, audioOnly, m);
        if (owner !== e) return;
      }
    } finally { working = false; }
  }

  return {
    /** 毎フレーム呼ぶ。返すのは、編集の時刻の大きさ（BIN_US ごと）。 */
    read() {
      const e = o.edit();
      if (owner !== e) { tried = null; owner = e; sources.clear(); project = playlist = null; wave = new Float32Array(0); stale = false; }
      if (!e) return wave;
      const now = tried || e.session.project;
      if (project !== now) {
        project = now; stale = true; composedAt = 0;
        try { playlist = e.session.clips.length ? anyProjectToPlaylist(project, { sourceKeyOf: (/** @type {any} */ a) => a.id }) : null; } catch (_) { playlist = null; }
        if (!playlist) wave = new Float32Array(0);
      }
      // 調べている間は、何回分かをまとめて描き直す
      if (stale && playlist && performance.now() - composedAt > 250) {
        stale = false; composedAt = performance.now();
        wave = composeWave(playlist, key => sources.get(key)?.bins || null);
        o.onChange();
      }
      if (playlist && !working && !stop()) void work();
      return wave;
    },
    /** 置いたとしたときの波形を出す（null で今の編集に戻す）。 @param {any} p */
    preview(p) { tried = p; },
    /** まだ調べていない素材がある。試験用。 */
    pending: () => working || stale
  };
}
