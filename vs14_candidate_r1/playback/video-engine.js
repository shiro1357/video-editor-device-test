// canvas に描く部分（ブラウザー専用）。<video> 要素は使わない。
// - 元動画ごとに Mediabunny の VideoSampleSink を使い、クリップの sourceIn からコマを順に取り出す（クリップごとの「読み手」）。
// - 手元に溜めるコマは、今のクリップで最大 8 枚、準備中の次のクリップで最大 2 枚。使い終わったコマは必ず close する（frame-pick.js の待ち行列）。
// - 次のクリップは、つなぎ目の前に読み手を作って最初のコマを用意しておく（つなぎ目で黒い画面を出さない）。
// - 描くのが間に合わないコマは飛ばす（時計を映像に合わせて遅らせない）。
// - クリップの最後のコマは、時刻の丸めなどで終わりが 1 マイクロ秒足りなくても、クリップの終わりまで見せる（黒くしない。D-069）。
// - 向き（回転）は VideoSample.draw が 1 回だけ当てる（ここでは回さない）。canvas の大きさは Sequence の大きさ。縦横比を保って中央に収める。
import { createFrameQueue, locate, timelineUsOfSource } from './frame-pick.js';
import { nextPrepare } from './window-plan.js';

export const CURRENT_QUEUE_MAX = 8;
export const PREPARE_QUEUE_MAX = 2;

/**
 * @typedef {{sink: {samples: (start: number, end: number) => AsyncIterable<any>}, originUs: number}} VideoSource
 */

/**
 * 1 つのクリップの読み手。
 * @param {VideoSource} source
 * @param {import('./playlist.js').PlaylistClip} clip
 * @param {number} fromSourceUs
 * @param {number} limit 溜めるコマの上限（あとで setLimit で増やせる。最大 CURRENT_QUEUE_MAX）
 */
export function createClipReader(source, clip, fromSourceUs, limit) {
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
 *   windowOpt: {lookaheadUs: number, prepareLeadUs: number}, keepPicture?: boolean}} o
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
  let showingBlack = false;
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

  function drawBlack() {
    fitCanvas();
    g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
    showingBlack = true; lastDrawn = null; black++;
  }

  /** @param {any} f */
  function drawFrame(f) {
    fitCanvas();
    const s = f.sample;
    const sw = s.displayWidth, sh = s.displayHeight;
    const k = Math.min(canvas.width / sw, canvas.height / sh);
    const dw = sw * k, dh = sh * k;
    g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
    s.draw(g, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    shown.add(f); lastDrawn = f; showingBlack = false; drawn++;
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
    for (const [i, r] of readers) if (!keep.has(i)) { readers.delete(i); void r.dispose(); }
  }

  /**
   * 再生中の 1 コマ分の処理（requestAnimationFrame ごとに呼ぶ）。
   * @param {number} tUs 時計の時刻（タイムライン）
   * @returns {{junction: {index: number, boundaryUs: number}|null}}
   */
  function tick(tUs) {
    /** @type {{index: number, boundaryUs: number}|null} */
    let crossed = null;
    const loc = locate(playlist, Math.max(0, Math.min(tUs, playlist.durationUs)));
    if (loc.kind === 'clip') {
      if (loc.clipIndex !== currentClip) {
        if (lastSeenClip >= 0 && loc.clipIndex > lastSeenClip) {
          const boundaryUs = playlist.clips[loc.clipIndex].timelineStartUs;
          const prepared = readers.has(loc.clipIndex);
          pendingJunction = { index: loc.clipIndex, boundaryUs, prepared };
          junctionLog.push({ index: loc.clipIndex, boundaryUs, prepared, firstFrameDelayMs: null });
          crossed = { index: loc.clipIndex, boundaryUs };
        }
        currentClip = loc.clipIndex; lastSeenClip = loc.clipIndex;
        disposeExcept(new Set([loc.clipIndex]));
      }
      const r = readerFor(loc.clipIndex, loc.sourceUs, CURRENT_QUEUE_MAX);
      r.setLimit(CURRENT_QUEUE_MAX);
      const a = r.advance(loc.sourceUs, f => shown.has(f));
      skipped += a.skipped;
      if (a.frame && a.frame !== lastDrawn) {
        drawFrame(a.frame);
        const clip = playlist.clips[loc.clipIndex];
        if (drift.length < 20000) drift.push((tUs - timelineUsOfSource(clip, a.frame.timestampUs)) / 1000);
        if (pendingJunction && pendingJunction.index === loc.clipIndex) {
          junctionLog[junctionLog.length - 1].firstFrameDelayMs = (tUs - pendingJunction.boundaryUs) / 1000;
          pendingJunction = null;
        }
      }
      r.kick();
    } else if (loc.kind === 'gap') {
      if (!showingBlack) drawBlack();
      if (currentClip >= 0) { currentClip = -1; disposeExcept(new Set(readers.has(loc.nextClipIndex) ? [loc.nextClipIndex] : [])); }
    }
    // 次のクリップの準備（つなぎ目の prepareLeadUs 前から）
    const np = nextPrepare(playlist, tUs, o.windowOpt);
    if (np && np.due && !readers.has(np.clipIndex)) readerFor(np.clipIndex, playlist.clips[np.clipIndex].sourceInUs, PREPARE_QUEUE_MAX);
    return { junction: crossed };
  }

  /**
   * 止まっているときに、時刻 t のコマ（隙間なら黒）を描く。読み手は作り直す。
   * @param {number} tUs @param {() => boolean} isStale 新しい要求が来たら true（古い結果は描かずに捨てる）
   */
  async function showAt(tUs, isStale) {
    disposeExcept(new Set());
    currentClip = -1; lastSeenClip = -1; pendingJunction = null;
    const loc = locate(playlist, Math.max(0, Math.min(tUs, playlist.durationUs - 1)));
    if (loc.kind !== 'clip') { drawBlack(); return { drawn: false }; }
    const r = readerFor(loc.clipIndex, loc.sourceUs, CURRENT_QUEUE_MAX);
    const f = await r.frameAt(loc.sourceUs);
    if (isStale()) return { drawn: false, stale: true };
    if (f) { drawFrame(f); currentClip = loc.clipIndex; lastSeenClip = loc.clipIndex; return { drawn: true }; }
    drawBlack();
    return { drawn: false };
  }

  /** 再生の区切り（新しい再生の記録を始める）。 */
  function resetRun() { drift = []; junctionLog = []; drawn = 0; skipped = 0; black = 0; pendingJunction = null; }

  function framesHeld() { let n = 0; for (const r of readers.values()) n += r.queue.length; return n; }

  async function dispose() { const rs = [...readers.values()]; readers.clear(); await Promise.all(rs.map(r => r.dispose())); lastDrawn = null; }

  return {
    tick, showAt, resetRun, dispose, framesHeld,
    /** 再生を止めるとき（読み手は片付ける。canvas の絵はそのまま）。 */
    async stop() { await dispose(); currentClip = -1; lastSeenClip = -1; pendingJunction = null; },
    readersCount: () => readers.size,
    /** 読み手の解読の失敗（最初の 1 つ）。無ければ null。 */
    firstError() { for (const r of readers.values()) if (r.error) return r.error; return null; },
    runStats: () => ({ drawn, skipped, black, drift: drift.slice(), junctions: junctionLog.map(j => ({ ...j })) })
  };
}
