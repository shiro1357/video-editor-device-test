// 音の重ね方の計算。再生（audio-engine.js）と書き出し（export/audio-mix.js）が、同じ関数を使う。純粋な関数（DOM・Web Audio に触らない）。
// 出力のサンプル n の値 = 全部の列の「元の音 × 左右の係数 × 音量 × 始まりのフェード × 終わりのフェード」の合計。
// 番号 5 の値（VS-67）: 場面・音ごとの音量（倍率 × gainDb。消音は 0）とフェードは「音量」に掛け、channel（L のみ・R のみ・入れ替え）と pan は、音量を掛けたあとの左右に当てる。
// どれも無いクリップは、前と同じ計算（1 サンプルも変わらない）。
// - 倍率は、毎回 n から計算する（足し算・掛け算を積み重ねない）。だから、窓の大きさ・始める位置を変えても、同じ n は同じ値になる。
// - ここでは限度（±1）で止めない。止めるのは、全部を足したあとに 1 回だけ（書き出しは audio-mix.js、再生は端末の出力）。音量を自動で下げない。
// - 元と出力のサンプルレートが違うときは、前後 4 サンプルずつ（足した分ちょうど）の Lanczos で補間する。
import { GUARD_SAMPLES } from './guard.js';
import { needsRender, stretchedClip } from './speed-audio.js';
// 効果音の上限（D-086）。中身は編集の命令と同じ 1 つ（再生の入口 from-project.js と、命令で食い違わないように）
export { effectExcess } from '../project/edit-v2.js';

const G = GUARD_SAMPLES;
/** 補間の重み（使い回す入れ物。作り直さないため） */
const W = new Float64Array(2 * G);

/**
 * かたまり 1 つを、出力のサンプル番号 [from, to) の分だけ out に書く（add なら足す）。
 * @param {readonly Float32Array[]} out 左・右 @param {number} base out[0] に当たる出力のサンプル番号 @param {number} from @param {number} to
 * @param {{buffer: any, p: import('./schedule.js').Placement, plan: {layout: 'mono'|'stereo', gain: number}}} part buffer: 前後に補間用のサンプルを足したもの（padBuffer）
 * @param {number} R 出力のサンプルレート @param {((n: number) => number)|null} level 倍率（null なら 1 倍） @param {boolean} [add]
 */
export function writePart(out, base, from, to, part, R, level, add = false) {
  if (part.mix) { writeMixed(out, base, from, to, part, R, level, add); return; }
  const { buffer, p, plan } = part, r = buffer.sampleRate, mono = plan.layout === 'mono', g = plan.gain;
  const l = buffer.getChannelData(0), rr = mono ? null : buffer.getChannelData(1), [L, Q] = out;
  const put = (/** @type {Float32Array} */ d, /** @type {number} */ i, /** @type {number} */ v) => { d[i] = add ? d[i] + v : v; };
  const at = G + Math.round(p.offset * r) - p.startSample;
  for (let n = from; n < to; n++) {
    const k = level ? level(n) : 1, i = n - base;
    if (r === R) {
      const a = level ? l[at + n] * g * k : l[at + n] * g;
      put(L, i, a); put(Q, i, rr ? (level ? rr[at + n] * g * k : rr[at + n] * g) : a);
      continue;
    }
    const x = G + p.offset * r + (n - p.startSample) * r / R, j = Math.floor(x), f = x - j;
    if (f < 1e-9 || f > 1 - 1e-9) {
      const e = f < 1e-9 ? j : Math.min(j + 1, l.length - 1), a = l[e] * g;
      put(L, i, level ? a * k : a); put(Q, i, rr ? (level ? rr[e] * g * k : rr[e] * g) : level ? a * k : a);
      continue;
    }
    const total = weights(f), a = sumAt(l, j) / total * g;
    put(L, i, level ? a * k : a);
    if (rr) { const b = sumAt(rr, j) / total * g; put(Q, i, level ? b * k : b); } else put(Q, i, level ? a * k : a);
  }
}

/**
 * channel と pan があるクリップ: いちど左右を作ってから、入れ替え・片側・左右の寄せを当てて書く。
 * @param {readonly Float32Array[]} out @param {number} base @param {number} from @param {number} to @param {any} part @param {number} R @param {((n: number) => number)|null} level @param {boolean} add
 */
function writeMixed(out, base, from, to, part, R, level, add) {
  if (to <= from) return;
  const tmp = [new Float32Array(to - from), new Float32Array(to - from)], { mix } = part;
  writePart(tmp, from, from, to, { ...part, mix: null }, R, level);
  for (let c = 0; c < 2; c++) {
    const s = tmp[mix.from[c]], d = out[c], k = mix.k[c];
    for (let i = 0, j = from - base; i < s.length; i++, j++) d[j] = add ? d[j] + s[i] * k : s[i] * k;
  }
}

/**
 * channel と pan の当て方。何も変えないなら null。モノラルの素材は左右が同じ音なので、channel では変わらない。
 * left・right は「その側の音だけを、左右の両方から出す」、pan は「寄せた反対側を小さくする」（どちらも実験的な解釈）。
 * @param {{channel?: string, pan?: number}|undefined} s @returns {{from: number[], k: number[]}|null}
 */
export function mixOf(s) {
  const mode = (s && s.channel) || 'stereo', pan = (s && s.pan) || 0;
  if (mode === 'stereo' && !pan) return null;
  return { from: mode === 'left' ? [0, 0] : mode === 'right' ? [1, 1] : mode === 'swap' ? [1, 0] : [0, 1], k: [pan > 0 ? 1 - pan : 1, pan < 0 ? 1 + pan : 1] };
}

/**
 * 動画の音の倍率: 全体の音量（と混ぜ合わせの傾き）× その場面の音の設定。
 * @param {any} clip @param {{gain: number, fadeInUs?: number, fadeOutUs?: number}} whole @param {number} R @returns {((n: number) => number)|null}
 */
function sceneLevel(clip, whole, R) {
  const all = levelOf(clip, whole, R), s = clip.sound;
  // 逆再生は、素材の音の無い部分が始めの側になるので、音の区間は帯の終わり側
  const from = s && clip.reversed ? clip.timelineEndUs - s.lengthUs : clip.timelineStartUs;
  const own = s ? levelOf({ timelineStartUs: from, timelineEndUs: from + s.lengthUs }, s, R) : null;
  return all && own ? n => all(n) * own(n) : all || own;
}

/** 位置の端数 f（0〜1）の重みを W に入れ、その合計を返す（合計で割るので、一定の値は変わらない）。 @param {number} f */
function weights(f) {
  const s = Math.sin(Math.PI * f);
  let total = 0;
  for (let k = 1 - G; k <= G; k++) {
    const u = Math.PI * (f - k), w = (k % 2 ? -s : s) * Math.sin(u / G) / (u * u);
    W[k + G - 1] = w; total += w;
  }
  return total;
}
/** @param {Float32Array} d @param {number} j */
function sumAt(d, j) {
  let sum = 0;
  for (let k = 1 - G; k <= G; k++) sum += W[k + G - 1] * d[Math.max(0, Math.min(d.length - 1, j + k))];
  return sum;
}

/**
 * クリップの倍率。何も変えないなら null。
 * @param {{timelineStartUs: number, timelineEndUs: number}} clip @param {{gain: number, fadeInUs?: number, fadeOutUs?: number}} s @param {number} R
 * @returns {((n: number) => number)|null}
 */
export function levelOf(clip, s, R) {
  const { gain } = s, fi = s.fadeInUs || 0, fo = s.fadeOutUs || 0, start = clip.timelineStartUs, len = clip.timelineEndUs - start;
  if (!fi && !fo) return gain === 1 ? null : () => gain;
  return n => {
    const u = n * 1e6 / R - start;
    let k = gain;
    if (fi && u < fi) k *= Math.max(0, u / fi);
    if (fo && u >= len - fo) k *= Math.max(0, (len - u) / fo);
    return k;
  };
}

/**
 * 重ねる音の列。1 列の中のクリップは重ならない。先頭は動画の音（original。混ぜ合わせがあれば 2 列）で、あとは BGM（始まりの順に、空いている列へ入れる）。足す順は、列の順。
 * @param {import('./playlist.js').Playlist} playlist
 * @returns {{original: boolean, silent: boolean, playlist: import('./playlist.js').Playlist, levelFor: (clipIndex: number, R: number) => (((n: number) => number)|null), mixFor: (clipIndex: number) => ({from: number[], k: number[]}|null)}[]}
 */
export function audioLanes(playlist) {
  const a = playlist.audio, gain = a ? a.originalGain : 1;
  /** @type {any[]} */
  const lanes = [];
  if (!playlist.clips.some(c => c.crossfadeInUs)) lanes.push({ original: true, silent: gain === 0, playlist, levelFor: (/** @type {number} */ i, /** @type {number} */ R) => sceneLevel(playlist.clips[i], { gain }, R), mixFor: (/** @type {number} */ i) => mixOf(playlist.clips[i].sound) });
  else {
    // 混ざる所では 2 つの場面の音が重なるので、2 列に分ける。列を替えるのは、前と混ざる場面（crossfadeInUs > 0）に来たときだけ
    // （3 つは同時に重ならないので、列の中は重ならない。混ざらない所は同じ列に続くので、分割しただけの所は 1 続きにまとめられる）。
    // 音量は、前の場面が 1 − u/D、後ろの場面が u/D（直線）。編集データの音のクリップには書き込まず、ここで再生リストから決める
    const ramped = playlist.clips.map((c, i) => ({ ...c, audioInUs: c.crossfadeInUs || 0, audioOutUs: (playlist.clips[i + 1] && playlist.clips[i + 1].crossfadeInUs) || 0 }));
    let at = 0;
    const laneOf = ramped.map(c => (c.crossfadeInUs ? (at = 1 - at) : at));
    for (const side of [0, 1]) {
      const clips = ramped.filter((_, i) => laneOf[i] === side);
      lanes.push({ original: true, silent: !gain, playlist: { ...playlist, clips }, levelFor: (/** @type {number} */ i, /** @type {number} */ R) => sceneLevel(clips[i], { gain, fadeInUs: clips[i].audioInUs, fadeOutUs: clips[i].audioOutUs }, R), mixFor: (/** @type {number} */ i) => mixOf(clips[i].sound) });
    }
  }
  /** @type {import('./playlist.js').AudioClip[][]} */
  const rows = [];
  for (const c of a ? a.clips : []) {
    const row = rows.find(r => r[r.length - 1].timelineEndUs <= c.timelineStartUs);
    if (row) row.push(c); else rows.push([c]);
  }
  for (const clips of rows) lanes.push({ original: false, silent: false, playlist: { ...playlist, clips }, levelFor: (/** @type {number} */ i, /** @type {number} */ R) => levelOf(clips[i], clips[i], R), mixFor: (/** @type {number} */ i) => mixOf(clips[i]) });
  // 速さを変えたクリップは、伸び縮みした「1 倍の素材」に替える（帯の位置は変わらないので、倍率の計算はそのまま）
  return lanes.map(l => (l.playlist.clips.some(needsRender) ? { ...l, playlist: { ...l.playlist, clips: l.playlist.clips.map(stretchedClip) } } : l));
}

/** 再生リストが使う素材の sourceKey（重複なし）。audio: 音だけのファイル。image: 写真（あるときだけ付く）。 @param {import('./playlist.js').Playlist} playlist @returns {{key: string, audio: boolean, image?: true}[]} */
export function sourceKeysOf(playlist) {
  const video = [...new Set(playlist.clips.map(c => c.sourceKey))], audio = [...new Set((playlist.audio ? playlist.audio.clips : []).filter(c => !c.fromVideo).map(c => c.sourceKey))];
  const images = new Set(playlist.clips.filter(c => c.image).map(c => c.sourceKey));
  for (const o of playlist.overlays || []) if (!video.includes(o.sourceKey)) { video.push(o.sourceKey); if (!o.video) images.add(o.sourceKey); } // 重ねた写真・動画（D-091・VS-76）。動画の音は、同じ元から読む
  // 分けた動画の音は、映像が帯から消えていても、動画のファイルから読む（VS-84）
  for (const c of playlist.audio ? playlist.audio.clips : []) if (c.fromVideo && !video.includes(c.sourceKey)) video.push(c.sourceKey);
  return [...video.map(key => ({ key, audio: false, ...(images.has(key) ? { image: /** @type {true} */ (true) } : {}) })), ...audio.map(key => ({ key, audio: true }))];
}

/**
 * BGM の取り出しを始める位置（元の音の時刻）。圧縮した音は、途中から解読すると最初の少しが正しくないので、手前から解読して捨てる（鳴らす範囲は変わらない）。
 * 動画の音は今までどおり（書き出しの音を変えないため）。
 */
export const PREROLL_US = 200000;
/**
 * BGM のかたまりの時刻の、1 マイクロ秒未満の端数（schedule.js の restUs）。丸めたままだと、始める位置（シーク）によって、補間の位置がわずかに変わる。
 * 動画の音は今までどおり（端数を使わない。書き出しの音を変えないため）。
 * @param {number} timestamp かたまりの時刻（秒） @param {boolean} original
 */
export const restUsOf = (timestamp, original) => (original ? 0 : timestamp * 1e6 - Math.round(timestamp * 1e6));
/** @param {number} fromUs @param {boolean} original */
export const readFromUs = (fromUs, original) => (original ? fromUs : Math.max(0, fromUs - PREROLL_US));
