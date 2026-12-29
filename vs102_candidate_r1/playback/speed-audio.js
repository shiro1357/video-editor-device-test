// 速さを変えた（VS-82）・逆再生の・加工を掛けた（VS-84）場面の音: 素材の音を作り直して、「1 倍の別の素材」に見せる。
// 並べる側（audio-engine.js・export/audio-mix.js）は、クリップの元の範囲を 0〜帯の長さに替えるだけで、今までと同じ計算になる。
// - 再生と書き出しは、この同じ計算を使う。出力を SEGMENT_US ごとに区切り、区切りごとに新しい処理係を作る。
//   だから、どこから聞き始めても、同じ時刻の音は同じ値になる（手前の区切り 1 つ分だけ作り直す）。
// - 区切りのつなぎ目は JOIN_US の長さで混ぜ、クリップの両端は EDGE_US の長さで 0 からなめらかにする（ぷつっと鳴らないように）。
// - 持つ音は、区切り 1 つの入力のうち、まだ処理係へ渡していない分だけ（素材全体は持たない）。
// 数値は、どれも「実験的な初期値」。
import { createChain } from '../audio/stream.js';
import { createTimeStretch } from '../audio/stretch.js';
import { contentUsAt } from '../project/speed.js';
import { denoisedAudio } from './denoise-audio.js';
import { createEffects, effectsPreroll } from '../audio/effect-chain.js';

/** 音を鳴らす速さの上限（これより速い場面は鳴らさない。素材を速さの分だけ余計に解読するため）。 */
export const SPEED_AUDIO_MAX = 8;
export const SEGMENT_US = 5000000;
const JOIN_US = 10000, EDGE_US = 3000;
/** 処理係へ 1 回に渡すサンプル数。 */
const STEP = 4096;

/** その速さ（元の長さ ÷ 帯の長さ）の場面の音を鳴らせるか。 @param {number} rate */
export const speedAudible = rate => rate <= SPEED_AUDIO_MAX * (1 + 1e-4);

/** この音に当てる加工（場面の音は sound の中、ほかの音はクリップ自身が持つ）。 @param {any} c @returns {readonly any[]} */
const effectsOf = c => (c.sound ? c.sound.effects : c.effects) || [];

/** 素材の音を作り直してから鳴らすクリップか（速さ・逆再生・音の加工・鳴らさない印）。 @param {any} c */
export const needsRender = c => !c.image && (!!c.speedCurve || c.sourceOutUs - c.sourceInUs !== c.timelineEndUs - c.timelineStartUs || !!c.reversed || !!c.noSound || effectsOf(c).length > 0);

/**
 * 速さを変えた・逆再生の・加工を掛けるクリップを、「元の範囲 0〜帯の長さ」の別の素材に替える（stretch に本当の範囲と作り方を残す）。
 * 鳴らさないもの（noSound・速すぎる）は、muted: true。どれでもないクリップはそのまま。
 * @param {any} c
 */
export function stretchedClip(c) {
  if (!needsRender(c)) return c;
  const source = c.sourceOutUs - c.sourceInUs, length = c.timelineEndUs - c.timelineStartUs;
  if (c.noSound || !speedAudible(source / length)) return { ...c, muted: true };
  const effects = effectsOf(c), { speedCurve, ...rest } = c;
  return { ...rest, sourceInUs: 0, sourceOutUs: length, stretch: { sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, ...(c.reversed ? { reversed: true } : {}), ...(effects.length ? { effects } : {}), ...(speedCurve ? { speedCurve } : {}) } };
}

/** 中の AudioBuffer と同じ形の入れ物。 @param {Float32Array[]} data @param {number} sampleRate */
const bufferOf = (data, sampleRate) => ({ numberOfChannels: data.length, length: data[0].length, sampleRate, duration: data[0].length / sampleRate, getChannelData: (/** @type {number} */ c) => data[c] });

/**
 * クリップの音の取り出し口。stretch があれば、伸び縮みした音（時刻 0 がクリップの始まり）を返す口に替える。
 * @param {any} audio 素材の取り出し口（sink・originUs・plan） @param {any} clip stretchedClip を通したクリップ
 */
export function clipAudioOf(audio, clip) {
  // ノイズリダクションは素材の音そのものに掛ける（逆向き・速さ・加工・音量より前。分割しても同じ音）
  if (audio && clip.noiseReduction) audio = denoisedAudio(audio, clip.noiseReduction);
  if (!audio || !clip.stretch) return audio;
  const { sourceInUs, sourceOutUs, reversed = false, effects = [], speedCurve } = clip.stretch, length = clip.sourceOutUs, rate = (sourceOutUs - sourceInUs) / length;
  // 速度カーブ: 映像と同じ変換（speed.js）で、帯の上の位置 → 使う範囲の始まりからの位置
  const span = speedCurve && { sourceInUs, sourceOutUs, timelineStartUs: 0, timelineEndUs: length, speedCurve, ...(reversed ? { reversed } : {}) };
  const contentUs = span ? (/** @type {number} */ us) => contentUsAt(span, us) : null;
  return { originUs: 0, plan: audio.plan, sink: { buffers: (/** @type {number} */ fromSec) => iterate(audio, { inUs: sourceInUs, outUs: sourceOutUs, lengthUs: length, rate, reversed, effects, contentUs }, Math.max(0, Math.round(fromSec * 1e6))) } };
}

/** 読み手を閉じる（失敗は無視）。 @param {AsyncIterator<any>|null} it */
const closeIterator = it => (it && it.return ? Promise.resolve(it.return(undefined)).catch(() => {}) : Promise.resolve());

/**
 * クリップの始まりを 0 とする音を、区切りごとに作る。順番: 素材（→ ノイズリダクション） → 逆向き → 速さ → 加工（並んだ順）。音量とフェードは、このあと（audio-level.js）。
 * @param {any} audio @param {{inUs: number, outUs: number, lengthUs: number, rate: number, reversed: boolean, effects: readonly any[], contentUs: ((us: number) => number)|null}} o contentUs: 速度カーブ（無ければ rate で一定）
 * @param {number} fromUs クリップの始まりからの時刻
 */
function iterate(audio, o, fromUs) {
  const { inUs, outUs, lengthUs, rate, reversed, effects, contentUs } = o;
  /** 帯の上の時刻 → 使う範囲の始まりからの元の時刻（マイクロ秒） */ const usIn = contentUs || ((/** @type {number} */ us) => us * rate);
  /** 出力のサンプル番号 → 入力のサンプル番号（小数） @param {number} n @param {number} sr */ const inputAt = (n, sr) => (contentUs ? contentUs(n * 1e6 / sr) * sr / 1e6 : n * rate);
  /** 素材の取り出し（途中で止めるときに、その場で閉じる） @type {AsyncIterator<any>|null} */
  let inner = null;
  let stopped = false;
  /** @param {number} fromSource @param {number} toSource 素材の時刻（マイクロ秒） */
  const openInner = (fromSource, toSource) => (inner = audio.sink.buffers((audio.originUs + fromSource) / 1e6, (audio.originUs + toSource) / 1e6)[Symbol.asyncIterator]());
  async function* run() {
    const first = Math.max(0, Math.floor(fromUs / SEGMENT_US) - 1); // つなぎ目のために、1 つ手前から作る
    let sr = 0, channels = 0, done = false;
    /** 手元の入力。base は held[c][0] の、作る側の入力の始まりから数えたサンプル番号 @type {Float32Array[]} */ let held = [];
    let base = 0, filled = 0;
    /** 素材の 1 かたまりが、inUs から数えて何番目から始まるか。 @param {number} timestamp */
    const indexOf = timestamp => Math.round((timestamp * 1e6 - audio.originUs - inUs) * sr / 1e6);
    /** 音の形を最初のかたまりから決める（途中で変わったら止める）。 @param {any} buffer */
    function shapeOf(buffer) {
      if (!sr) { sr = buffer.sampleRate; channels = buffer.numberOfChannels; }
      else if (buffer.sampleRate !== sr || buffer.numberOfChannels !== channels) throw new Error('音の形が途中で変わった');
    }
    if (reversed || effects.length) { // 区切りを決める前に、サンプルレートが要る
      const r = await openInner(inUs, outUs).next();
      if (r.done || stopped) return;
      shapeOf(r.value.buffer);
      await closeIterator(inner); inner = null;
    }
    // 前向きは、最初の区切り（加工があれば、その手前）から続けて読む
    const firstAt = Math.round(first * SEGMENT_US * (sr || 0) / 1e6), lead = effects.length ? Math.max(0, firstAt - effectsPreroll(effects, sr, channels)) : firstAt;
    if (!reversed) openInner(inUs + (effects.length ? Math.round(contentUs ? usIn(lead * 1e6 / sr) : lead * rate * 1e6 / sr) : Math.round(usIn(first * SEGMENT_US))), outUs);

    /** 前向き: 次の区切りが要る入力の終わりまで読む（足りなければ、素材の終わり）。 @param {number} until */
    async function read(until) {
      while (!done && (!sr || base + filled < until)) {
        const r = await /** @type {AsyncIterator<any>} */ (inner).next();
        if (r.done || stopped) { done = true; break; }
        const { buffer, timestamp } = r.value, fresh = !sr;
        shapeOf(buffer);
        if (fresh || !held.length) {
          base = effects.length ? Math.round(inputAt(lead, sr)) : Math.round(usIn(first * SEGMENT_US) * sr / 1e6);
          held = Array.from({ length: channels }, () => new Float32Array(buffer.length * 2));
        }
        // 時刻からサンプル番号を決める（隙間は無音、重なりは後ろが勝つ）。クリップの外の分は入れない
        const at = indexOf(timestamp), end = Math.min(at + buffer.length, Math.ceil((outUs - inUs) * sr / 1e6));
        if (end <= base) continue;
        const need = end - base;
        if (need > held[0].length) held = held.map(d => { const bigger = new Float32Array(need * 2); bigger.set(d.subarray(0, filled)); return bigger; });
        const skip = Math.max(0, base - at);
        for (let c = 0; c < channels; c++) if (end - at > skip) held[c].set(buffer.getChannelData(c).subarray(skip, end - at), at + skip - base);
        filled = Math.max(filled, need);
      }
    }
    /**
     * 逆向き: 使う範囲の終わりから数えた [a, b) を、素材を前向きに読んでから逆にして持つ（区切り 1 つ分だけ）。素材の音が無い所は無音。
     * @param {number} a @param {number} b
     */
    async function readReversed(a, b) {
      const total = Math.round((outUs - inUs) * sr / 1e6), lo = Math.max(0, total - b), hi = Math.max(0, total - a);
      const data = Array.from({ length: channels }, () => new Float32Array(b - a));
      if (hi > lo) {
        const it = openInner(inUs + Math.floor(lo * 1e6 / sr), inUs + Math.ceil(hi * 1e6 / sr));
        while (!stopped) {
          const r = await it.next();
          if (r.done) break;
          const { buffer, timestamp } = r.value;
          shapeOf(buffer);
          const at = indexOf(timestamp);
          if (at >= hi) break;
          const s = Math.max(at, lo), e = Math.min(at + buffer.length, hi);
          for (let c = 0; c < channels; c++) {
            const from = buffer.getChannelData(c), to = data[c];
            for (let i = s; i < e; i++) to[total - 1 - i - a] = from[i - at];
          }
        }
        await closeIterator(it);
        if (inner === it) inner = null;
      }
      held = data; base = a; filled = b - a;
    }
    /** @param {number} from これより前の入力は、もう要らない */
    function drop(from) {
      const n = Math.min(filled, from - base);
      if (n <= 0) return;
      for (const d of held) { d.copyWithin(0, n, filled); d.fill(0, filled - n, filled); }
      base += n; filled -= n;
    }
    /** 前の区切りの、終わりからはみ出した分（次の区切りの頭と混ぜる） @type {Float32Array[]|null} */
    let tail = null;
    for (let k = first; k * SEGMENT_US < lengthUs && !stopped; k++) {
      if (!reversed) await read(1);
      if (!sr) return; // 音が無い区間
      const total = Math.round(lengthUs * sr / 1e6), at = Math.round(k * SEGMENT_US * sr / 1e6), next = Math.round((k + 1) * SEGMENT_US * sr / 1e6);
      const join = Math.round(JOIN_US * sr / 1e6), edge = Math.max(1, Math.round(EDGE_US * sr / 1e6));
      const own = Math.min(next, total) - at, more = next < total ? Math.min(join, total - next) : 0;
      // 加工は前の音に左右されるので、手前から通して、手前の出力は捨てる
      const start = Math.max(0, at - effectsPreroll(effects, sr, channels));
      let skip = at - start;
      const fx = createEffects(effects, sr, channels);
      // 先読みする加工（リミッター・ピッチ）の分だけ、区切りの後ろの音も要る
      const ahead = effects.length ? Math.round(sr / 4) : 0;
      const a = Math.round(inputAt(start, sr)), b = contentUs ? Math.max(a, Math.ceil(inputAt(start + skip + own + more + ahead, sr))) + 1 : a + Math.ceil((skip + own + more + ahead) * rate) + 1;
      const position = contentUs ? (/** @type {number} */ n) => inputAt(start + n, sr) - a : undefined;
      const chain = createChain([createTimeStretch({ sampleRate: sr, channels, rate, position }), ...fx]);
      let made = 0, fed = a;
      if (reversed) await readReversed(a, b); else drop(a);
      /** 出来た分を、混ぜ・端の処理をして返す形にする。 @param {Float32Array[]} raw */
      const shape = raw => {
        const cut = Math.min(skip, raw[0].length);
        skip -= cut;
        const out = cut ? raw.map(d => d.subarray(cut)) : raw;
        const n = Math.max(0, Math.min(out[0].length, own + more - made)), keep = Math.max(0, Math.min(n, own - made));
        const head = out.map(d => d.slice(0, keep));
        for (let c = 0; c < channels; c++) {
          for (let i = 0; i < keep; i++) {
            const p = made + i, g = at + p;
            if (tail && p < tail[c].length) head[c][i] = tail[c][p] * (1 - (p + 0.5) / tail[c].length) + head[c][i] * ((p + 0.5) / tail[c].length);
            if (g < edge) head[c][i] *= g / edge;
            if (total - 1 - g < edge) head[c][i] *= Math.max(0, total - 1 - g) / edge;
          }
        }
        const rest = out.map(d => d.slice(keep, n));
        const chunk = keep ? { buffer: bufferOf(head, sr), timestamp: (at + made) / sr } : null;
        made += n;
        return { chunk, rest };
      };
      /** @type {Float32Array[][]} */ const rests = [];
      while (fed < b && !stopped) {
        const step = Math.min(STEP, b - fed);
        if (!reversed) await read(fed + step);
        const part = held.map(d => { const x = new Float32Array(step); x.set(d.subarray(Math.max(0, fed - base), Math.max(0, Math.min(filled, fed - base + step)))); return x; });
        fed += step;
        const { chunk, rest } = shape(chain.process(part));
        if (rest[0].length) rests.push(rest);
        if (chunk && (chunk.timestamp * 1e6 + chunk.buffer.duration * 1e6 > fromUs)) yield chunk;
      }
      if (stopped) return;
      const { chunk, rest } = shape(chain.flush());
      if (rest[0].length) rests.push(rest);
      if (chunk && (chunk.timestamp * 1e6 + chunk.buffer.duration * 1e6 > fromUs)) yield chunk;
      tail = Array.from({ length: channels }, (_, c) => { const x = new Float32Array(more); let p = 0; for (const r of rests) { x.set(r[c].subarray(0, more - p), p); p += Math.min(r[c].length, more - p); } return x; });
    }
  }
  const generator = run();
  const close = () => { const it = inner; inner = null; return closeIterator(it); };
  return {
    [Symbol.asyncIterator]() { return this; },
    next: () => generator.next(),
    /** 素材の取り出しは、次の 1 つを待っている途中でも、すぐ閉じるよう頼む。 */
    async return() { stopped = true; const closing = close(); await generator.return(undefined); await closing; return { done: true, value: undefined }; }
  };
}
