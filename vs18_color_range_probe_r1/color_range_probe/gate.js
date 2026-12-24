// 番人。ページの VideoEncoder・VideoDecoder などを差し替え、許しているとき（iPad で、ボタンを押して作っている間）以外は 1 つも作らせない。
// Mediabunny が中で作るものも、ここを通る。終わったら残りを全部閉じる。

/** @param {any} g globalThis @param {() => boolean} isAllowed */
export function installGate(g, isAllowed) {
  /** @type {Set<any>} */ const open = new Set();
  const stats = { created: 0, refused: 0 };
  for (const name of ['VideoEncoder', 'AudioEncoder', 'VideoDecoder', 'AudioDecoder']) {
    const Native = g[name];
    if (typeof Native !== 'function') continue;
    g[name] = class extends Native {
      constructor(/** @type {any} */ init) {
        if (!isAllowed()) { stats.refused++; throw Object.assign(new Error('この環境では ' + name + ' を作らない'), { code: 'NOT_ALLOWED' }); }
        /** @type {any} */ let self = null;
        super({ output: init.output, error: (/** @type {any} */ e) => { open.delete(self); init.error(e); } }); // エラーのあとは、ブラウザーが閉じている
        self = this; open.add(this); stats.created++;
      }
      close() { open.delete(this); return super.close(); }
    };
  }
  return {
    stats: () => ({ ...stats, open: open.size }),
    /** 残っているものを全部閉じる。閉じた数を返す。 */
    closeAll() { const left = [...open]; open.clear(); for (const x of left) { try { x.close(); } catch (_) { /* もう閉じている */ } } return left.length; }
  };
}
