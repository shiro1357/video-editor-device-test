// いまの接続状態。navigator.onLine と online/offline イベントで見る。
// onLine は「つながっているふり」をしうる（Wi-Fi はあるがインターネットに出られない、など）ので、
// true のときも「オンラインと思われる」と呼び、つながっていると断定しない。offline は確かな「つながっていない」。
/**
 * @param {{navigator?: any, target?: any}} [env]  target: addEventListener を持つもの（通常は window）
 * @returns {{get: () => 'online'|'offline', subscribe: (fn: (s: string) => void) => () => void, dispose: () => void}}
 */
export function createConnectivity(env = {}) {
  const nav = env.navigator || (typeof navigator !== 'undefined' ? navigator : null);
  const target = env.target || (typeof window !== 'undefined' ? window : null);
  const read = () => (nav && nav.onLine === false ? 'offline' : 'online');
  let state = read();
  const subs = new Set();
  const update = () => { const s = read(); if (s === state) return; state = s; for (const fn of [...subs]) { try { fn(s); } catch (_) { /* 購読側の失敗で止めない */ } } };
  if (target) { target.addEventListener('online', update); target.addEventListener('offline', update); }
  return {
    get: () => { state = read(); return state; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    dispose() { subs.clear(); if (target) { target.removeEventListener('online', update); target.removeEventListener('offline', update); } }
  };
}

export const connectivityText = s => (s === 'offline' ? 'オフライン（ネットにつながっていません）' : 'オンラインと思われる');
