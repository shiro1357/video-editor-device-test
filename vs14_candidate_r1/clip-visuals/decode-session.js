// 1 つの解読器を使う間（取り出しの始まりから、解読器が閉じ終わるまで）。
// Mediabunny の取り出しは、return() で「やめる」を受け付けるが、解読器が閉じるのを待たずに返る（コマの長い組を解読している途中だと、しばらく残る）。
// ここでは、取り出し口が作った解読器を捕まえておき、close() は、解読器を閉じてから返る。これで「同時に 1 つ」「止めたら 0」を守る。
// 捕まえる所（sink._createDecoder）は Mediabunny の公開の窓口ではない。同梱の版は固定で、形が違えば LIBRARY_MISMATCH で止まる（黙って 2 つ目を作らない）。
import { ClipVisualsError } from './errors.js';

/**
 * @template T
 * @param {any} sink Mediabunny の VideoSampleSink・AudioSampleSink（この 1 回だけに使う新しいもの）
 * @param {(sink: any) => AsyncIterable<T>} start
 */
export function openDecodeSession(sink, start) {
  const make = sink._createDecoder;
  if (typeof make !== 'function') throw new ClipVisualsError('LIBRARY_MISMATCH', 'Mediabunny の中の形が変わった');
  let aborted = false;
  /** @type {any} */ let live = null;
  /** @type {() => void} */ let settle = () => {};
  const closed = new Promise(r => { settle = () => r(undefined); });
  sink._createDecoder = async (/** @type {any[]} */ ...args) => {
    let d;
    try { d = await make.apply(sink, args); } catch (e) { settle(); throw e; }
    const close = d.close.bind(d);
    let done = false;
    // Mediabunny も最後に close() を呼ぶので、2 回目は何もしない
    d.close = () => { if (done) return; done = true; try { close(); } catch (_) { /* もう閉じている */ } settle(); };
    live = d;
    if (aborted) d.close();
    return d;
  };
  const it = start(sink)[Symbol.asyncIterator]();
  /** @type {Promise<void>|null} */ let closing = null;
  return {
    get aborted() { return aborted; },
    /** 次のもの。終わり・やめたあとは done。 */
    async next() {
      if (aborted) return { done: true, value: undefined };
      try { return await it.next(); } catch (e) { if (aborted) return { done: true, value: undefined }; throw e; }
    },
    /** やめて、解読器が閉じるまで待つ。 */
    close() {
      aborted = true;
      if (!closing) closing = (async () => {
        // 動いている解読器は、close() を呼んだその場で閉じる（再生のボタンを押した中で、待たずに再生を始められるように）
        const stopping = Promise.resolve(it.return?.(undefined)).catch(() => {});
        if (live) live.close();
        await stopping;
        await closed;
      })();
      return closing;
    }
  };
}
