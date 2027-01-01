// canvas に描く部分（ブラウザー専用）。<video> 要素は使わない。
// - 元動画ごとに Mediabunny の VideoSampleSink を使い、クリップの sourceIn からコマを順に取り出す（クリップごとの「読み手」）。
// - 手元に溜めるコマは、今のクリップで最大 8 枚、準備中の次のクリップで最大 2 枚。使い終わったコマは必ず close する（frame-pick.js の待ち行列）。
// - 次のクリップは、つなぎ目の前に読み手を作って最初のコマを用意しておく（つなぎ目で黒い画面を出さない）。
// - 描くのが間に合わないコマは飛ばす（時計を映像に合わせて遅らせない）。
// - クリップの最後のコマは、時刻の丸めなどで終わりが 1 マイクロ秒足りなくても、クリップの終わりまで見せる（黒くしない。D-069）。
// - 文字（playlist.textTracks）は、動画の絵（隙間なら黒）の上に、app/overlay の関数で描く。出入りしたら、絵が同じでも描き直す。文字の形を読み終わるまでは出さない。
// - 重ねた写真（playlist.overlays。D-091）は、絵（と暗くなる切り替え）の上、文字の下に描く。絵は still の置き場から取り、止まっているときは読み終わるまで待つ。
//   再生中にまだ読めていなければ、その写真だけ出さずに進み、読めたら描き直す。
// - 写真の場面（clip.image。VS-26）では、解読器（読み手）を作らない。絵は still の置き場から取り、始まる前に用意しておく。写真の間も、次の動画の読み手を用意する。
// - 混ぜ合わせ（clip.crossfadeInUs）の時間は、前の場面の読み手も残して 2 本を読み、前の絵の上に後ろの絵を重ねる（draw-scene.js。書き出しと同じ）。2 つの絵がそろうまで描かない。
// - 向き（回転）は VideoSample.draw が 1 回だけ当てる（ここでは回さない）。canvas の大きさは Sequence の大きさ。縦横比を保って中央に収める。
// - 番号 5 の見た目（VS-64）がある再生リストは、場面と重ねた写真を look-scene.js（WebGL2）で描く。動くものがあれば、絵が同じでも描き直す。
// - 場面の見せ方（clip.transform・暗くなる切り替え。VS-40）は、書き出しと同じ draw-scene.js で当てる。明るさが変わったら、絵が同じでも描き直す。
import { fillOf } from '../project/background.js';
import { PlaybackError } from './errors.js';
import { createReverseReader } from './reverse-reader.js';
import { createFrameQueue, locate, timelineUsOfSource } from './frame-pick.js';
import { NO_TEXTS, sameTexts, textsAtTime } from './text-at.js';
import { createScratch, darken, drawMixed, drawOverlays, drawScene, sceneBrightnessAt, sceneMixAt } from './draw-scene.js';
import { shownSourceUsAt } from './shown-source.js';
import { neededOverlayKeys, overlaysAtTime } from './overlay-at.js';
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';
import { splitTextMotion } from './text-check.js';
import { tachie } from '../tachie/shared.js';
import { motionKey, needsGpu, paintBelowTexts, paintTextsWithMotion, splitCompoundTexts } from './look-scene.js';
import { OVERLAY_VIDEO_LIMIT } from './playlist.js';
import { nextPrepare } from './window-plan.js';
import { createPrerendered } from './prerendered.js';

export const CURRENT_QUEUE_MAX = 8;
export const PREPARE_QUEUE_MAX = 2;
/** 重ねた動画 1 本の読み手が持つコマの上限（実験的な初期値） */
export const OVERLAY_QUEUE_MAX = 3;
/** 前後の場面が混ざる時間の前後で、1 つの場面の読み手が持つコマの上限。2 本で 8 枚、次の準備の 2 枚を足しても 10 枚まで（実験的な初期値） */
export const CROSSFADE_QUEUE_MAX = 4;

/**
 * @typedef {{sink: {samples: (start: number, end: number) => AsyncIterable<any>}, originUs: number}} VideoSource
 */

/**
 * GPU の部品の失敗 → 再生の理由。画面の文（editor/messages.js）がある code だけを使う:
 * WebGL2 が使えないのは PROJECT_UNSUPPORTED、失効などの描けない失敗は DECODE_FAILED。くわしい理由は details.reason。
 * @param {any} e
 */
export function gpuError(e) {
  if (e instanceof PlaybackError) return e;
  const reason = (e && e.code) || (e && e.name) || null;
  return new PlaybackError(reason === 'WEBGL2_UNAVAILABLE' ? 'PROJECT_UNSUPPORTED' : 'DECODE_FAILED', e instanceof Error || (e && e.message) ? e.message : String(e), { reason });
}

/**
 * 1 つのクリップの読み手。
 * @param {VideoSource} source
 * @param {import('./playlist.js').PlaylistClip} clip
 * @param {number} fromSourceUs
 * @param {number} limit 溜めるコマの上限（あとで setLimit で増やせる。最大 CURRENT_QUEUE_MAX）
 * @param {{maxSide?: number, copy?: (sample: any, maxSide: number) => any}} [options] 逆再生の読み手だけが使う
 */
export function createClipReader(source, clip, fromSourceUs, limit, options = {}) {
  if (/** @type {any} */ (clip).reversed) return createReverseReader(source, clip, fromSourceUs, options);
  const queue = createFrameQueue({ max: CURRENT_QUEUE_MAX });
  // 使い終わったかもしれない最後の 1 枚を持ったまま次を読むので、2 枚は要る
  const capOf = (/** @type {number} */ n) => Math.max(2, Math.min(n, CURRENT_QUEUE_MAX));
  let cap = capOf(limit);
  const it = source.sink.samples((source.originUs + fromSourceUs) / 1e6, (source.originUs + clip.sourceOutUs) / 1e6)[Symbol.asyncIterator]();
  let stopped = false, ended = false, pumping = false, pulled = 0;
  /** @type {unknown} */
  let error = null;
  /** @type {(() => void)[]} */
  let waiters = [];
  const wake = () => { const w = waiters; waiters = []; for (const f of w) f(); };

  /**
   * 時刻 s のコマ。まだ来ていなければ null（待たない）。最後まで読んでも s を含むコマが無ければ、クリップの最後のコマ。
   * 過ぎたコマは閉じるが、最後の 1 枚は（最後のコマかもしれないので）閉じずに持つ。次のコマが来るか、片付けるときに閉じる。
   * @param {number} s @param {(f: any) => boolean} [wasShown]
   */
  function advance(s, wasShown) {
    const a = queue.advance(s, wasShown, true);
    const last = a.frame || !ended ? null : queue.peek();
    return last && last.timestampUs <= s ? { ...a, frame: last } : a; // まだ始まっていないコマ（コマの間が空いた動画）は、先に出さない
  }

  /** @param {any} s */
  function wrap(s) {
    const timestampUs = Math.round(s.timestamp * 1e6) - source.originUs;
    // 長さは「終わりを丸めた値 − 始まりを丸めた値」。別々に丸めると、次のコマとの間に 1 マイクロ秒の隙間ができる
    let durationUs = Math.round((s.timestamp + s.duration) * 1e6) - source.originUs - timestampUs;
    if (!(durationUs > 0)) durationUs = Math.max(1, clip.sourceOutUs - timestampUs); // 長さの分からないコマは、クリップの終わりまで見せる
    return { timestampUs, durationUs, sample: s, close: () => s.close() };
  }

  async function pump() {
    if (pumping || stopped || ended || error) return; // 失敗のあとにもう一度読むと「終わり」と答える読み手がある。失敗を「最後まで読んだ」と取り違えない
    pumping = true;
    try {
      while (!stopped && queue.length < cap) {
        const r = await it.next();
        if (r.done) { ended = true; break; }
        if (stopped) { try { r.value.close(); } catch (_) { /* 片付け */ } break; }
        const f = wrap(r.value);
        // クリップの終わり以後に始まるコマ（丸めで混ざる）は、このクリップの絵ではない
        if (pulled > 0 && f.timestampUs >= clip.sourceOutUs) { f.close(); ended = true; break; }
        pulled++;
        queue.push(f);
        wake();
      }
    } catch (e) { error = e; } finally { pumping = false; wake(); }
  }

  return {
    clip, queue,
    kick() { void pump(); },
    /** @param {number} n */
    setLimit(n) { cap = capOf(n); void pump(); },
    advance,
    /** 最初のコマが来る（または終わる・失敗する）まで待つ。 */
    async firstReady() {
      void pump();
      while (!stopped && queue.length === 0 && !ended && !error) await new Promise(r => { waiters.push(() => r(undefined)); });
      if (error) throw error;
      return queue.peek();
    },
    /** 元動画の時刻 s を含むコマが来るまで読み進める（止まっているときのシーク・書き出し用）。無ければ、クリップの最後のコマ。 @param {number} s */
    async frameAt(s) {
      for (;;) {
        const { frame } = advance(s);
        if (frame) return frame;
        // s を含むコマが無く、先頭のコマが s より後ろなら、それを返す（s より前のコマはもう来ない）。
        // コマとコマの間が空いている動画で起きる（待ち行列が満杯だと待ち続けていた）。
        const head = queue.peek();
        if (head && head.timestampUs > s) return head;
        if (error) throw error;
        if (stopped || ended) return queue.peek();
        void pump();
        await new Promise(r => { waiters.push(() => r(undefined)); });
      }
    },
    get ended() { return ended; },
    get error() { return error; },
    get pulled() { return pulled; },
    async dispose() {
      stopped = true;
      queue.clear();
      wake();
      try { await it.return?.(undefined); } catch (_) { /* 片付けの失敗は無視 */ }
      queue.clear();
    }
  };
}

/**
 * @param {{canvas: HTMLCanvasElement, playlist: import('./playlist.js').Playlist, sources: Map<string, {video: VideoSource}>,
 *   windowOpt: {lookaheadUs: number, prepareLeadUs: number}, keepPicture?: boolean,
 *   texts?: import('../overlay/layer.js').TextPainter|null, onTextError?: (e: unknown) => void,
 *   looks?: () => ReturnType<typeof import('./look-scene.js').createLookScene>, prerender?: any,
 *   stills?: {peek: (sourceKey: string) => any, ensure: (sourceKey: string) => Promise<any>, hold?: (sourceKeys: Set<string>) => void}}} o texts: 文字を描く関数。onTextError: 描けなかったとき（同じ失敗は 1 回だけ）。stills: 写真の絵の置き場（写真の場面があるときに要る）
 */
export function createVideoEngine(o) {
  const { canvas, playlist } = o;
  // canvas の大きさを代入すると絵が消える。keepPicture なら、同じ大きさのときは触らず、違うときは描く直前に変える（差し替えの途中で黒くしない）
  const fitCanvas = () => { if (canvas.width !== playlist.width) canvas.width = playlist.width; if (canvas.height !== playlist.height) canvas.height = playlist.height; };
  if (!o.keepPicture) { canvas.width = playlist.width; canvas.height = playlist.height; }
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
  /** @type {Map<number, ReturnType<typeof createClipReader>>} */
  const readers = new Map();
  /** @type {any} */
  let lastDrawn = null;
  /** lastDrawn を持っている読み手のクリップ番号 */ let lastDrawnClip = -1;
  let showingBlack = false;
  /** 最後に描いた時刻と、そのとき出した文字 */
  let drawnUs = 0;
  /** @type {readonly any[]} */ let drawnTexts = NO_TEXTS;
  /** 指で動かしている間・入力中の見本（無ければ再生リストのもの） @type {any} */ let previewTracks = null;
  let textFailed = false;
  /** 最後に描いた絵の明るさ（暗くなる切り替え） */ let drawnBright = 1;
  /** 混ざる時間に描いた、前の場面の絵 @type {{frame: any, clipIndex: number}|null} */ let lastUnder = null;
  /** 最後に描いた、後ろの場面の濃さ（混ざっていなければ null） @type {number|null} */ let drawnMix = null;
  /** @type {any} */ let scratch = null;
  const gpu = needsGpu(playlist);
  /** 変形する文字を描く canvas @type {any} */ let textScratch = null, textCast = /** @type {any} */ (null);
  /** 最後に描いた、動くものの見せ方 */ let drawnMotion = '';
  /** 時刻 tUs を含む編集のコマの始まり。 @param {number} tUs */
  const atOf = tUs => frameToUs(usToFrame(tUs, playlist.frameRate), playlist.frameRate);
  /** @param {number} tUs @param {number} clipIndex */
  const motionOf = (tUs, clipIndex) => motionKey(playlist, atOf(tUs), clipIndex, [...textsFor(tUs), ...belowFor(tUs).flatMap(x => x.texts)]) + tachie.signature(playlist.tachie, atOf(tUs));
  /** 混ざる時間に手元に持ったコマの最大（2 本と準備中の分の合計） */ let mixFramesMax = 0;
  /** 時刻 tUs の後ろの場面の濃さ。 @param {number} clipIndex @param {number} tUs */
  const mixOf = (clipIndex, tUs) => (clipIndex > 0 ? sceneMixAt(playlist.clips[clipIndex], tUs, playlist.frameRate) : null);
  /** この場面の読み手が持ってよいコマの数。前後と混ざる所（これから混ざる所も）では減らす。 @param {number} i @param {number} tUs */
  const capFor = (i, tUs) => {
    const c = playlist.clips[i], next = playlist.clips[i + 1];
    const mixing = mixOf(i, tUs) !== null || (!!next && !!next.crossfadeInUs && tUs >= next.timelineStartUs - o.windowOpt.prepareLeadUs);
    return mixing ? CROSSFADE_QUEUE_MAX : CURRENT_QUEUE_MAX;
  };
  /** @param {number} clipIndex @param {number} tUs */
  const brightOf = (clipIndex, tUs) => sceneBrightnessAt(playlist.clips[clipIndex], tUs, playlist.frameRate);
  /** 絵が同じでも、描き直す必要があるか（文字の出入り・明るさ）。 @param {number} tUs */
  const stale = tUs => motionOf(tUs, lastDrawn ? lastDrawnClip : -1) !== drawnMotion || !sameTexts(textsFor(tUs), drawnTexts) || !sameTexts(belowFor(tUs).flatMap(x => x.texts), drawnBelow) || !sameOverlays(overlaysFor(tUs), drawnOverlays) || (!!lastDrawn && (brightOf(lastDrawnClip, tUs) !== drawnBright || mixOf(lastDrawnClip, tUs) !== drawnMix));
  /** 再生を始める前からある読み手（止まっている間に作ったもの） @type {WeakSet<object>} */ let carried = new WeakSet();
  let currentClip = -1;
  let lastSeenClip = -1; // この再生で最後に見せたクリップ（隙間を挟んだつなぎ目も数える）
  /** @type {{index: number, boundaryUs: number, prepared: boolean}|null} */
  let pendingJunction = null;
  const shown = new WeakSet();
  let drawn = 0, skipped = 0, black = 0;
  /** @type {number[]} */
  let drift = [];
  /** @type {{index: number, boundaryUs: number, prepared: boolean, firstFrameDelayMs: number|null}[]} */
  let junctionLog = [];

  /** 絵の間に重ねる文字（belowTextTracks）の ID。指で動かしている間の見本も、こちらは絵の間のまま出す */
  const midIds = new Set((playlist.belowTextTracks || []).flatMap((/** @type {any} */ t) => t.clips.map((/** @type {any} */ c) => c.id)));
  const previewed = (/** @type {any} */ t) => (previewTracks ? { ...t, clips: t.clips.map((/** @type {any} */ c) => previewTracks.flatMap((/** @type {any} */ p) => p.clips).find((/** @type {any} */ p) => p.id === c.id) || c) } : t);
  /** 時刻 tUs に出す文字。形をまだ読んでいなければ、出さない。 @param {number} tUs @returns {readonly any[]} */
  const textsFor = tUs => (o.texts && o.texts.isReady() ? textsAtTime(previewTracks ? previewTracks.map((/** @type {any} */ t) => ({ ...t, clips: t.clips.filter((/** @type {any} */ c) => !midIds.has(c.id)) })) : playlist.textTracks, tUs, playlist.frameRate) : NO_TEXTS);
  /** 場面より奥の文字（段ごと） @param {number} tUs @returns {{zOrder: number, texts: readonly any[]}[]} */
  const belowFor = tUs => (o.texts && o.texts.isReady() ? (playlist.belowTextTracks || []).map(t => ({ zOrder: t.zOrder, texts: textsAtTime([previewed(t)], tUs, playlist.frameRate) })).filter(x => x.texts.length) : []);
  /** 最後に描いた、奥の文字 @type {readonly any[]} */ let drawnBelow = NO_TEXTS;
  /** 奥の文字を描く canvas @type {any[]} */ const belowPool = [], tachiePool = /** @type {any[]} */ ([]);
  /** 描けなくても再生は続け、知らせる。 @param {number} tUs */
  function belowLayers(tUs) {
    const groups = belowFor(tUs);
    drawnBelow = groups.flatMap(x => x.texts);
    const open = groups.map(x => ({ ...x, texts: splitCompoundTexts(playlist, x.texts).rest })).filter(x => x.texts.length);
    const people = tachie.layers(tachiePool, { width: canvas.width, height: canvas.height }, playlist, atOf(tUs), () => createScratch(canvas));
    try { return [...people, ...paintBelowTexts(belowPool, { width: canvas.width, height: canvas.height }, playlist, /** @type {any} */ (o.texts), open, atOf(tUs), () => createScratch(canvas))]; } catch (e) { if (!textFailed && o.onTextError) o.onTextError(e); textFailed = true; return people; }
  }
  /** 文字を描く canvas（コンパウンドの中の文字） @type {any[]} */ const compoundPool = [];
  /** コンパウンドの中の文字を、まとまりごとに透明の canvas へ描く。 @param {number} tUs */
  function compoundTexts(tUs) {
    if (!playlist.compounds) return [];
    const { groups } = splitCompoundTexts(playlist, [...textsFor(tUs), ...belowFor(tUs).flatMap(x => x.texts)]);
    try { return paintBelowTexts(compoundPool, { width: canvas.width, height: canvas.height }, playlist, /** @type {any} */ (o.texts), groups, atOf(tUs), () => createScratch(canvas)); } catch (e) { if (!textFailed && o.onTextError) o.onTextError(e); textFailed = true; return []; }
  }
  /**
   * 指で動かしている間・つまみの途中の見本。transform は重ねた写真の置き方の差し替え。
   * override は場面にも重ねた物にも使い、位置と大きさを差し替える（位置・大きさの点は、見本の間は使わない）。
   * @type {{clipId: string, transform?: any, override?: any}|null}
   */
  let previewOverlay = null;
  /** override を当てたクリップ（同じ見本の間は、同じ入れ物を返す） @type {{of: any, by: any, clip: any}|null} */ let previewMade = null;
  /** @param {any} clip */
  function withPreview(clip) {
    const p = previewOverlay;
    if (!p || !p.override || p.clipId !== clip.clipId) return clip;
    if (!previewMade || previewMade.of !== clip || previewMade.by !== p) {
      const { position, scale, ...keyframes } = clip.keyframes || {};
      previewMade = { of: clip, by: p, clip: { ...clip, keyframes, transform: { positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, ...clip.transform, ...p.override } } };
    }
    return previewMade.clip;
  }
  /** 最後に描いた、重ねた写真 @type {readonly any[]} */ let drawnOverlays = [];
  /** 重ねた動画の読み手（クリップの id ごと） @type {Map<string, ReturnType<typeof createClipReader>>} */
  const overlayReaders = new Map();
  /** @param {any} item @param {number} fromSourceUs */
  function overlayReader(item, fromSourceUs) {
    let r = overlayReaders.get(item.clipId);
    if (!r) { r = createClipReader(o.sources.get(item.sourceKey).video, item, fromSourceUs, OVERLAY_QUEUE_MAX); overlayReaders.set(item.clipId, r); r.kick(); }
    return r;
  }
  /** 重ねた動画の、時刻 tUs のコマ。まだ読めていなければ null。 @param {any} item @param {number} tUs */
  function overlayFrame(item, tUs) {
    const r = overlayReaders.get(item.clipId);
    if (!r) return null;
    const us = shownSourceUsAt(item, Math.max(item.timelineStartUs, atOf(tUs)), playlist.frameRate), a = r.advance(us), head = r.queue.peek();
    r.kick();
    return a.frame || (head && head.timestampUs <= us ? head : null);
  }
  function disposeOverlayReaders() { const rs = [...overlayReaders.values()]; overlayReaders.clear(); return Promise.all(rs.map(r => r.dispose())); }
  /** 出ている・まもなく出る重ねた動画の読み手を用意し、終わったものは閉じる。同時に開く数は OVERLAY_VIDEO_LIMIT まで。 @param {number} tUs */
  function prepareOverlayVideos(tUs) {
    const items = (playlist.overlays || []).filter((/** @type {any} */ x) => x.video);
    const wanted = items.filter((/** @type {any} */ x) => x.timelineStartUs - o.windowOpt.prepareLeadUs <= tUs && atOf(tUs) < x.timelineEndUs).sort((/** @type {any} */ a, /** @type {any} */ b) => a.timelineStartUs - b.timelineStartUs);
    for (const [id, r] of overlayReaders) if (!wanted.some((/** @type {any} */ x) => x.clipId === id)) { overlayReaders.delete(id); void r.dispose(); }
    for (const x of wanted) if (x.timelineStartUs <= atOf(tUs) || overlayReaders.size < OVERLAY_VIDEO_LIMIT) overlayReader(x, shownSourceUsAt(x, Math.max(x.timelineStartUs, atOf(tUs)), playlist.frameRate));
  }
  /** 時刻 tUs に描く写真と動画（奥 → 手前）。まだ読めていないものは、入れない。 @param {number} tUs */
  function overlaysFor(tUs) {
    return overlaysAtTime(playlist.overlays, tUs, playlist.frameRate).flatMap((/** @type {any} */ item) => {
      const shownItem = withPreview(item);
      const transform = previewOverlay && previewOverlay.clipId === item.clipId && previewOverlay.transform ? previewOverlay.transform : shownItem.transform;
      if (item.video) { const frame = overlayFrame(item, tUs); return frame ? [{ item: shownItem, still: null, frame, transform }] : []; }
      const still = /** @type {any} */ (o.stills).peek(item.sourceKey);
      return still ? [{ item: shownItem, still, frame: null, transform }] : [];
    });
  }
  /** @param {readonly any[]} a @param {readonly any[]} b */
  const sameOverlays = (a, b) => a.length === b.length && a.every((x, i) => x.still === b[i].still && x.frame === b[i].frame && x.transform === b[i].transform);
  /** @param {number} tUs */
  function paintOverlays(tUs) {
    drawnOverlays = overlaysFor(tUs);
    if (drawnOverlays.length) drawOverlays(g, canvas, playlist, drawnOverlays);
  }
  /** 今と、まもなく出る写真を用意し、使い終わったものは手放す。 @param {number} tUs */
  function prepareOverlays(tUs) {
    if (!playlist.overlays) return;
    const keys = neededOverlayKeys(playlist.overlays, tUs, o.windowOpt.prepareLeadUs), now = new Set(overlaysAtTime(playlist.overlays, tUs, playlist.frameRate).filter((/** @type {any} */ x) => !x.video).map(x => x.sourceKey));
    /** @type {any} */ (o.stills)?.hold?.(keys);
    for (const k of new Set([...now, ...keys])) { // 解読は順番待ちになるので、今出ている写真を先に頼む
      if (/** @type {any} */ (o.stills).peek(k)) continue;
      void /** @type {any} */ (o.stills).ensure(k).catch((/** @type {any} */ e) => { if (now.has(k) && !(e && e.code === 'IMAGE_DROPPED')) stillError = e; });
    }
  }

  /** 絵の上に文字を描く。描けなくても再生は続け、知らせる。 @param {number} tUs */
  function paintTexts(tUs) {
    drawnUs = tUs; drawnTexts = textsFor(tUs);
    tachie.paintOver(g, { width: canvas.width, height: canvas.height }, playlist, atOf(tUs));
    const texts = splitCompoundTexts(playlist, drawnTexts).rest;
    if (!texts.length) return;
    try { paintTextsWithMotion(g, { width: canvas.width, height: canvas.height }, playlist, /** @type {any} */ (o.texts), texts, atOf(tUs), () => textScratch || (textScratch = createScratch(canvas)), () => textCast || (textCast = createScratch(canvas))); } catch (e) { if (!textFailed && o.onTextError) o.onTextError(e); textFailed = true; }
  }

  /** @param {number} tUs */
  function paintBlack(tUs) {
    fitCanvas();
    const overlays = gpu ? overlaysFor(tUs) : [], belowTexts = gpu ? belowLayers(tUs) : [], inCompound = gpu ? compoundTexts(tUs) : [];
    if (overlays.length || belowTexts.length || inCompound.length) { drawnOverlays = overlays; paintLooks({ atUs: atOf(tUs), overlays, belowTexts, compoundTexts: inCompound }); }
    else { g.fillStyle = fillOf(playlist); g.fillRect(0, 0, canvas.width, canvas.height); paintOverlays(tUs); }
    drawnMotion = motionOf(tUs, -1);
    paintTexts(tUs);
  }
  /** @param {number} tUs */
  function drawBlack(tUs) { paintBlack(tUs); showingBlack = true; lastDrawn = null; black++; }

  /** 写真の解読の失敗（今の場面の分） @type {unknown} */ let stillError = null;
  /** 写真の場面の絵を用意する。 @param {number} i @param {boolean} [needed] 今の場面の分（失敗を知らせる） */
  function loadStill(i, needed) {
    void /** @type {any} */ (o.stills).ensure(playlist.clips[i].sourceKey).catch((/** @type {any} */ e) => { if (needed && !(e && e.code === 'IMAGE_DROPPED')) stillError = e; }); // 先読みの失敗は、その場面の番でもう一度試す
  }

  /** GPU で、場面と重ねた写真を描く。失敗は PlaybackError にする。 @param {any} frame */
  function paintLooks(frame) {
    try { /** @type {any} */ (o.looks)().paint(g, canvas, playlist, frame); } catch (e) { throw gpuError(e); }
  }
  /** 場面 1 つぶんの絵（見せ方と暗さまで）。 @param {any} to @param {any} size @param {any} f @param {number} tUs @param {number} clipIndex */
  function paintScene(to, size, f, tUs, clipIndex) {
    drawScene(to, size, f, playlist, withPreview(playlist.clips[clipIndex]).transform);
    darken(to, size, brightOf(clipIndex, tUs));
  }
  /** @param {any} f コマ（sample）か、写真の絵（still） @param {number} tUs @param {number} clipIndex その絵の場面 */
  function paintFrame(f, tUs, clipIndex) {
    fitCanvas();
    const mix = mixOf(clipIndex, tUs), under = mix === null ? null : lastUnder;
    drawnBright = brightOf(clipIndex, tUs); drawnMix = mix;
    if (gpu) {
      drawnOverlays = overlaysFor(tUs);
      paintLooks({ atUs: atOf(tUs), scene: { clip: withPreview(playlist.clips[clipIndex]), picture: f }, under: under ? { clip: withPreview(playlist.clips[under.clipIndex]), picture: under.frame } : null, mix, overlays: drawnOverlays, belowTexts: belowLayers(tUs), compoundTexts: compoundTexts(tUs) });
    } else {
      if (mix === null || !under) paintScene(g, canvas, f, tUs, clipIndex);
      else {
        if (!scratch) scratch = createScratch(canvas);
        drawMixed(g, canvas, scratch, mix, (to, size) => paintScene(to, size, under.frame, tUs, under.clipIndex), (to, size) => paintScene(to, size, f, tUs, clipIndex));
      }
      paintOverlays(tUs);
    }
    drawnMotion = motionOf(tUs, clipIndex);
    paintTexts(tUs);
  }
  /** @param {any} f @param {number} tUs @param {number} clipIndex */
  function drawFrame(f, tUs, clipIndex) { paintFrame(f, tUs, clipIndex); shown.add(f); lastDrawn = f; lastDrawnClip = clipIndex; showingBlack = false; drawn++; }

  /** 今の絵のまま、文字だけを描き直す。絵をもう持っていなければ false（呼ぶ側がシークし直す）。 @param {number} [tUs] */
  function repaint(tUs = drawnUs) {
    if (lastDrawn) {
      if (lastDrawn.still && lastDrawn.still.canvas.width !== lastDrawn.still.width) return false;
      if (mixOf(lastDrawnClip, tUs) !== null && !(lastUnder && lastUnder.clipIndex === lastDrawnClip - 1 && usable(lastUnder))) return false;
      paintFrame(lastDrawn, tUs, lastDrawnClip);
    } else if (showingBlack) paintBlack(tUs); else return false;
    return true;
  }

  /** 持っている絵が、まだ閉じられていないか。 @param {{frame: any, clipIndex: number}} x */
  function usable(x) {
    if (x.frame.still) return x.frame.still.canvas.width === x.frame.still.width;
    const r = readers.get(x.clipIndex);
    return !!r && r.queue.peek() === x.frame;
  }
  /**
   * 混ざる時間の、前の場面の今の絵。まだ用意できていなければ null（呼ぶ側は描かずに待つ。片方だけは描かない）。
   * @param {number} i 後ろの場面の番号 @param {number} tUs
   */
  function underFor(i, tUs) {
    const c = playlist.clips[i - 1];
    if (c.image) {
      const still = /** @type {any} */ (o.stills).peek(c.sourceKey);
      if (!still) { loadStill(i - 1, true); return null; }
      return lastUnder && lastUnder.frame.still === still && lastUnder.clipIndex === i - 1 ? lastUnder : { frame: { still }, clipIndex: i - 1 };
    }
    const sourceUs = shownSourceUsAt(c, tUs, playlist.frameRate), r = readerFor(i - 1, sourceUs, CROSSFADE_QUEUE_MAX);
    r.setLimit(CROSSFADE_QUEUE_MAX);
    const a = r.advance(sourceUs, f => shown.has(f));
    r.kick();
    if (a.frame) return lastUnder && lastUnder.frame === a.frame ? lastUnder : { frame: a.frame, clipIndex: i - 1 };
    return lastUnder && lastUnder.clipIndex === i - 1 && usable(lastUnder) ? lastUnder : null;
  }

  /** @param {number} clipIndex @param {number} fromSourceUs @param {number} limit */
  function readerFor(clipIndex, fromSourceUs, limit) {
    let r = readers.get(clipIndex);
    if (!r) {
      const clip = playlist.clips[clipIndex];
      r = createClipReader(o.sources.get(clip.sourceKey).video, clip, fromSourceUs, limit);
      readers.set(clipIndex, r);
      r.kick();
    }
    return r;
  }

  /** 指定のクリップ以外の読み手を片付ける（keep に入っているものは残す）。 @param {Set<number>} keep */
  function disposeExcept(keep) {
    for (const [i, r] of readers) if (!keep.has(i)) { readers.delete(i); if (i === lastDrawnClip) lastDrawn = null; if (lastUnder && i === lastUnder.clipIndex) lastUnder = null; void r.dispose(); } // 閉じるコマは、描き直しに使わない
  }

  /** 写真の場面の 1 コマ分。絵がまだなら、前の絵のまま待つ。 @param {number} tUs @param {number} clipIndex */
  function tickStill(tUs, clipIndex) {
    const mixing = mixOf(clipIndex, tUs) !== null, under = mixing ? underFor(clipIndex, tUs) : null;
    const still = /** @type {any} */ (o.stills).peek(playlist.clips[clipIndex].sourceKey);
    if (!still) { loadStill(clipIndex, true); return; }
    if (mixing && !under) return; // 前の場面の絵がまだ
    const changed = mixing && (under !== lastUnder || mixOf(clipIndex, tUs) !== drawnMix);
    lastUnder = under;
    if (changed || !lastDrawn || lastDrawn.still !== still || lastDrawnClip !== clipIndex) {
      drawFrame({ still }, tUs, clipIndex);
      if (pendingJunction && pendingJunction.index === clipIndex) { junctionLog[junctionLog.length - 1].firstFrameDelayMs = (tUs - pendingJunction.boundaryUs) / 1000; pendingJunction = null; }
    } else if (stale(tUs)) repaint(tUs);
  }

  /**
   * 写真の場面がからむ先読み。準備の時間内に始まる写真の絵と、写真をはさんだ先の動画の読み手を用意する（短い写真の後ろで、動画が遅れないように）。
   * 写真が無ければ何もしない。 @param {number} tUs
   */
  function prepareAround(tUs) {
    const cs = playlist.clips;
    let i = cs.findIndex(c => c.timelineEndUs > tUs);
    if (i < 0) return;
    if (cs[i + 1] && cs[i + 1].timelineStartUs <= tUs) i++; // 混ざる時間は、後ろの場面を「今」とする
    let seenImage = false, images = 0;
    if (cs[i].timelineStartUs <= tUs) { seenImage = !!cs[i].image; i++; }
    for (; i < cs.length && cs[i].timelineStartUs - tUs <= o.windowOpt.prepareLeadUs; i++) {
      if (cs[i].image) { seenImage = true; if (images++ < 2) loadStill(i); continue; }
      if (seenImage && !readers.has(i)) readerFor(i, shownSourceUsAt(cs[i], cs[i].timelineStartUs, playlist.frameRate), PREPARE_QUEUE_MAX);
      return;
    }
  }
  /** クリップが切り替わったときに残す読み手（今のもの。写真なら、その先の準備済みの動画も）。 @param {number} i */
  function keptAt(i) {
    const keep = new Set([i]);
    if (i > 0 && playlist.clips[i].crossfadeInUs) keep.add(i - 1); // 混ざる間は、前の場面の読み手も使う
    if (playlist.clips[i].image) { const n = playlist.clips.findIndex((c, k) => k > i && !c.image); if (n >= 0) keep.add(n); }
    return keep;
  }

  /**
   * 再生中の 1 コマ分の処理（requestAnimationFrame ごとに呼ぶ）。
   * @param {number} tUs 時計の時刻（タイムライン）
   * @returns {{junction: {index: number, boundaryUs: number}|null}}
   */
  function tick(tUs) {
    /** @type {{index: number, boundaryUs: number}|null} */
    let crossed = null;
    if (prerendered.tick(tUs)) return { junction: null }; // 作っておいた映像がある区間（VS-100）。無ければ、下の今までの道
    const loc = locate(playlist, Math.max(0, Math.min(tUs, playlist.durationUs)));
    if (loc.kind === 'clip') {
      if (loc.clipIndex !== currentClip) {
        if (lastSeenClip >= 0 && loc.clipIndex > lastSeenClip) {
          const boundaryUs = playlist.clips[loc.clipIndex].timelineStartUs;
          const clip = playlist.clips[loc.clipIndex], prepared = clip.image ? !!(/** @type {any} */ (o.stills).peek(clip.sourceKey)) : readers.has(loc.clipIndex);
          pendingJunction = { index: loc.clipIndex, boundaryUs, prepared };
          junctionLog.push({ index: loc.clipIndex, boundaryUs, prepared, firstFrameDelayMs: null });
          crossed = { index: loc.clipIndex, boundaryUs };
        }
        currentClip = loc.clipIndex; lastSeenClip = loc.clipIndex;
        stillError = null;
        disposeExcept(keptAt(loc.clipIndex));
      }
      const mixing = mixOf(loc.clipIndex, tUs) !== null;
      // 混ざり終わったら、前の場面の読み手を片付ける
      if (!mixing && playlist.clips[loc.clipIndex].crossfadeInUs && readers.has(loc.clipIndex - 1)) { const keep = new Set(readers.keys()); keep.delete(loc.clipIndex - 1); disposeExcept(keep); }
      if (playlist.clips[loc.clipIndex].image) tickStill(tUs, loc.clipIndex);
      else {
      const cap = capFor(loc.clipIndex, tUs), r = readerFor(loc.clipIndex, loc.sourceUs, cap);
      r.setLimit(cap);
      const under = mixing ? underFor(loc.clipIndex, tUs) : null;
      const a = r.advance(loc.sourceUs, f => shown.has(f));
      skipped += a.skipped;
      // 混ざる時間は、2 つの絵がそろったときだけ描く（そろわなければ前の絵のまま。時計は遅らせない）
      const held = lastDrawn && lastDrawnClip === loc.clipIndex && r.queue.peek() === lastDrawn ? lastDrawn : null;
      const frame = mixing ? (under ? a.frame || held : null) : a.frame;
      const changed = !!frame && mixing && (under !== lastUnder || mixOf(loc.clipIndex, tUs) !== drawnMix);
      if (frame) lastUnder = under;
      if (frame && (frame !== lastDrawn || changed)) {
        drawFrame(frame, tUs, loc.clipIndex);
        const clip = playlist.clips[loc.clipIndex];
        if (drift.length < 20000) drift.push((tUs - timelineUsOfSource(clip, frame.timestampUs)) / 1000);
        if (pendingJunction && pendingJunction.index === loc.clipIndex) {
          junctionLog[junctionLog.length - 1].firstFrameDelayMs = (tUs - pendingJunction.boundaryUs) / 1000;
          pendingJunction = null;
        }
      } else if (lastDrawn && r.queue.peek() === lastDrawn && stale(tUs)) repaint(tUs); // 絵は同じで、文字が出た・消えた、明るさが変わった
      r.kick();
      }
      if (mixing) mixFramesMax = Math.max(mixFramesMax, framesHeld());
    } else if (loc.kind === 'gap') {
      if (!showingBlack) drawBlack(tUs); else if (stale(tUs)) repaint(tUs);
      if (currentClip >= 0) { currentClip = -1; disposeExcept(new Set(readers.has(loc.nextClipIndex) ? [loc.nextClipIndex] : [])); }
    }
    // 次のクリップの準備（つなぎ目の prepareLeadUs 前から）
    const np = nextPrepare(playlist, tUs, o.windowOpt);
    if (np && np.due && !playlist.clips[np.clipIndex].image && !readers.has(np.clipIndex)) readerFor(np.clipIndex, shownSourceUsAt(playlist.clips[np.clipIndex], playlist.clips[np.clipIndex].timelineStartUs, playlist.frameRate), PREPARE_QUEUE_MAX);
    prepareAround(tUs);
    prepareOverlays(tUs);
    prepareOverlayVideos(tUs);
    return { junction: crossed };
  }

  /**
   * 止まっているときに、時刻 t のコマ（隙間なら黒）を描く。読み手は作り直す。
   * @param {number} tUs @param {() => boolean} isStale 新しい要求が来たら true（古い結果は描かずに捨てる）
   */
  async function showAt(tUs, isStale) {
    lastDrawn = null; lastUnder = null; // これから閉じるコマなので、描き直しに使わない
    prerendered.reset();
    disposeExcept(new Set());
    void disposeOverlayReaders();
    currentClip = -1; lastSeenClip = -1; pendingJunction = null;
    const at = Math.max(0, Math.min(tUs, playlist.durationUs - 1)), loc = locate(playlist, at);
    stillError = null;
    if (playlist.overlays) { // 重ねた写真は、読み終わってから描く
      /** @type {any} */ (o.stills).hold?.(neededOverlayKeys(playlist.overlays, at, o.windowOpt.prepareLeadUs));
      try { await Promise.all(overlaysAtTime(playlist.overlays, at, playlist.frameRate).filter((/** @type {any} */ x) => !x.video).map(x => /** @type {any} */ (o.stills).ensure(x.sourceKey))); } catch (e) { if (isStale()) return { drawn: false, stale: true }; throw e; }
      if (isStale()) return { drawn: false, stale: true };
      // 重ねた動画も、コマが読めてから描く
      await Promise.all(overlaysAtTime(playlist.overlays, at, playlist.frameRate).filter((/** @type {any} */ x) => x.video).map((/** @type {any} */ x) => {
        const us = shownSourceUsAt(x, Math.max(x.timelineStartUs, atOf(at)), playlist.frameRate);
        return overlayReader(x, us).frameAt(us);
      }));
      if (isStale()) return { drawn: false, stale: true };
    }
    if (loc.kind !== 'clip') { drawBlack(at); return { drawn: false }; }
    const clip = playlist.clips[loc.clipIndex], mixing = mixOf(loc.clipIndex, at) !== null;
    if (mixing) { // 混ざる時間は、前の場面の絵も用意してから描く
      const prev = playlist.clips[loc.clipIndex - 1];
      let below;
      if (prev.image) {
        try { below = { still: await /** @type {any} */ (o.stills).ensure(prev.sourceKey) }; } catch (e) { if (isStale()) return { drawn: false, stale: true }; throw e; }
      } else { const us = shownSourceUsAt(prev, at, playlist.frameRate); below = await readerFor(loc.clipIndex - 1, us, CROSSFADE_QUEUE_MAX).frameAt(us); }
      if (isStale()) return { drawn: false, stale: true };
      if (!below) { drawBlack(at); return { drawn: false }; }
      lastUnder = { frame: below, clipIndex: loc.clipIndex - 1 };
    }
    let f;
    if (clip.image) {
      try { f = { still: await /** @type {any} */ (o.stills).ensure(clip.sourceKey) }; } catch (e) { if (isStale()) return { drawn: false, stale: true }; throw e; }
    } else f = await readerFor(loc.clipIndex, loc.sourceUs, capFor(loc.clipIndex, at)).frameAt(loc.sourceUs);
    if (isStale()) return { drawn: false, stale: true };
    if (f) { drawFrame(f, at, loc.clipIndex); currentClip = loc.clipIndex; lastSeenClip = loc.clipIndex; return { drawn: true }; }
    drawBlack(at);
    return { drawn: false };
  }

  /** 再生の区切り（新しい再生の記録を始める）。 */
  function resetRun() {
    drift = []; junctionLog = []; drawn = 0; skipped = 0; black = 0; pendingJunction = null; mixFramesMax = 0; prerendered.reset();
    carried = new WeakSet([...readers.values(), ...overlayReaders.values()]);
  }

  function framesHeld() { let n = 0; for (const r of [...readers.values(), ...overlayReaders.values()]) n += r.queue.length; return n; }

  async function dispose() { lastDrawn = null; lastUnder = null; const rs = [...readers.values()]; readers.clear(); await Promise.all([...rs.map(r => r.dispose()), disposeOverlayReaders()]); }

  /** 作っておいた映像への差し替え（VS-100。prerendered.js） */
  const prerendered = createPrerendered({
    player: o.prerender, playlist, leadUs: o.windowOpt.prepareLeadUs,
    /** 区間に入った: 本物の読み手を手放す。 */
    enter() { lastDrawn = null; lastUnder = null; showingBlack = false; pendingJunction = null; currentClip = -1; disposeExcept(new Set()); void disposeOverlayReaders(); },
    draw(/** @type {any} */ sample) { fitCanvas(); sample.draw(g, 0, 0, canvas.width, canvas.height); drawn++; },
    /** 通り過ぎた場面を覚える（区間を出たときに、つなぎ目を数え違えない）。 */
    pass(/** @type {number} */ i) { lastSeenClip = i; },
    /** 区間の終わり atUs の絵に要るものを、先に用意する。 */
    warm(/** @type {number} */ atUs) {
      const loc = locate(playlist, atUs);
      if (loc.kind === 'clip') {
        if (mixOf(loc.clipIndex, atUs) !== null) underFor(loc.clipIndex, atUs);
        if (playlist.clips[loc.clipIndex].image) loadStill(loc.clipIndex); else readerFor(loc.clipIndex, loc.sourceUs, PREPARE_QUEUE_MAX);
      } else if (loc.kind === 'gap' && !playlist.clips[loc.nextClipIndex].image && playlist.clips[loc.nextClipIndex].timelineStartUs - atUs <= o.windowOpt.prepareLeadUs) readerFor(loc.nextClipIndex, shownSourceUsAt(playlist.clips[loc.nextClipIndex], playlist.clips[loc.nextClipIndex].timelineStartUs, playlist.frameRate), PREPARE_QUEUE_MAX);
      prepareAround(atUs); prepareOverlays(atUs); prepareOverlayVideos(atUs);
    }
  });

  return {
    tick, showAt, resetRun, dispose, framesHeld, repaint,
    /** 文字の見本（再生リストの textTracks と同じ形）を出す。null で、再生リストのものに戻す。 @param {any} tracks @returns {boolean} 描き直せたか */
    setTextPreview(tracks) { previewTracks = tracks && tracks.map((/** @type {any} */ t) => ({ ...t, clips: t.clips.map(splitTextMotion) })); return repaint(); },
    /** 重ねた写真の見本（位置・大きさ）を出す。null で、再生リストのものに戻す。 @param {{clipId: string, transform: any}|null} preview @returns {boolean} 描き直せたか */
    setOverlayPreview(preview) { previewOverlay = preview; return repaint(); },
    /** 再生を止めるとき（読み手は片付ける。canvas の絵はそのまま）。 */
    async stop() { await dispose(); currentClip = -1; lastSeenClip = -1; pendingJunction = null; },
    /** 最後に描いたのは、作っておいた映像か */
    showsPrerendered: prerendered.isOn,
    readersCount: () => readers.size + overlayReaders.size,
    /**
     * 読み手の解読の失敗（最初の 1 つ）。無ければ null。
     * 再生の前からある読み手（止まっている間に解読器が閉じられうる）の失敗は、知らせずに捨てる。次の tick が作り直す。
     * 作り直した読み手の失敗は知らせるので、作り直すのは 1 回だけ。
     */
    firstError() {
      for (const [i, r] of readers) {
        if (!r.error) continue;
        if (!carried.has(r)) return r.error;
        readers.delete(i); if (i === lastDrawnClip) lastDrawn = null; if (lastUnder && i === lastUnder.clipIndex) lastUnder = null; void r.dispose();
      }
      for (const [id, r] of overlayReaders) {
        if (!r.error) continue;
        if (!carried.has(r)) return r.error;
        overlayReaders.delete(id); void r.dispose();
      }
      return stillError;
    },
    runStats: () => ({ drawn, skipped, black, drift: drift.slice(), junctions: junctionLog.map(j => ({ ...j })), ...(mixFramesMax ? { mixFramesMax } : {}) })
  };
}
