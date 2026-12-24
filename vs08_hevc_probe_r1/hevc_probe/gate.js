// 解読器・エンコーダーの番人。ページの VideoDecoder・AudioDecoder・VideoEncoder・AudioEncoder を差し替え、
// - 測ってよいとき（iPad・測定中）以外は 1 つも作らせない（Windows・OS 不明では必ず例外）
// - 解読器は同時に 1 つまで
// - 終わったら、残っているものを全部閉じる
// Mediabunny が中で作るものも、ここを通る。

const refuse = (code, message) => Object.assign(new Error(message), { name: 'GateError', code });

/** @param {any} g globalThis @param {() => boolean} isAllowed */
export function installGate(g, isAllowed) {
  /** @type {Set<any>} */ const decoders = new Set();
  /** @type {Set<any>} */ const encoders = new Set();
  const stats = { decodersCreated: 0, encodersCreated: 0, maxOpenDecoders: 0, refused: 0 };
  for (const [name, set, limit] of /** @type {[string, Set<any>, number][]} */ ([['VideoDecoder', decoders, 1], ['AudioDecoder', decoders, 1], ['VideoEncoder', encoders, Infinity], ['AudioEncoder', encoders, Infinity]])) {
    const Native = g[name];
    if (typeof Native !== 'function') continue;
    g[name] = class extends Native {
      constructor(/** @type {any} */ init) {
        if (!isAllowed()) { stats.refused++; throw refuse('NOT_ALLOWED', 'この環境では ' + name + ' を作らない'); }
        if (set.size >= limit) { stats.refused++; throw refuse('DECODER_BUSY', '前の解読器がまだ閉じていない'); }
        /** @type {any} */ let self = null;
        super({ output: init.output, error: (/** @type {any} */ e) => { set.delete(self); init.error(e); } }); // エラーのあとは、ブラウザーが閉じている
        self = this;
        set.add(this);
        if (set === decoders) { stats.decodersCreated++; stats.maxOpenDecoders = Math.max(stats.maxOpenDecoders, decoders.size); } else stats.encodersCreated++;
      }
      close() { set.delete(this); return super.close(); }
    };
  }
  return {
    stats: () => ({ ...stats, open: decoders.size + encoders.size }),
    resetStats() { Object.assign(stats, { decodersCreated: 0, encodersCreated: 0, maxOpenDecoders: 0, refused: 0 }); },
    openDecoders: () => decoders.size,
    /** 残っているものを全部閉じる。閉じた数を返す。 */
    closeAll() { let n = 0; for (const x of [...decoders, ...encoders]) { try { x.close(); } catch (_) { /* もう閉じている */ } n++; } decoders.clear(); encoders.clear(); return n; }
  };
}
