// Service Worker の登録・状態の取得・更新の確認・「切り替える」。
// 新しい版は自動で切り替えない: applyUpdate() が呼ばれたときだけ、待っている版に SKIP_WAITING を送り、切り替わったらページを読み直す。
import { detectSupport, stateFromRegistration } from './shell-state.js';

/**
 * @param {{navigator?: any, window?: any, scriptUrl?: string, scope?: string, statusTimeoutMs?: number}} [opts]
 */
export function createShellController(opts = {}) {
  const nav = opts.navigator || navigator;
  const win = opts.window || window;
  const scriptUrl = opts.scriptUrl || './sw.js';
  const scope = opts.scope || './';
  const statusTimeoutMs = opts.statusTimeoutMs ?? 3000;
  /** @type {Set<(s: any) => void>} */ const subs = new Set();
  let reg = null, state = { kind: 'none' }, switching = false, started = false;
  const emit = () => { for (const fn of [...subs]) { try { fn(state); } catch (_) { /* 表示側の失敗で止めない */ } } };
  const set = s => { state = s; emit(); };

  /** 動いている Service Worker に版と保存数を聞く（返事が無ければ null）。 */
  function askStatus(worker) {
    return new Promise(resolve => {
      if (!worker || typeof MessageChannel === 'undefined') { resolve(null); return; }
      const ch = new MessageChannel();
      const done = v => { clearTimeout(timer); ch.port1.onmessage = null; ch.port1.close(); resolve(v); };
      const timer = setTimeout(() => done(null), statusTimeoutMs);
      ch.port1.onmessage = e => done(e.data && e.data.type === 'STATUS' ? e.data : null);
      try { worker.postMessage({ type: 'GET_STATUS' }, [ch.port2]); } catch (_) { done(null); }
    });
  }

  async function refresh() {
    const base = stateFromRegistration(reg);
    if (base.kind === 'ready' || base.kind === 'update') {
      const st = await askStatus(reg.active);
      if (st) { base.version = st.version; base.cached = st.cached; base.total = st.total; }
    }
    set(base);
  }

  function watch(r) {
    r.addEventListener('updatefound', () => {
      const w = r.installing;
      void refresh();
      if (w) w.addEventListener('statechange', () => { void refresh(); });
    });
    if (r.installing) r.installing.addEventListener('statechange', () => { void refresh(); });
  }

  return {
    get state() { return state; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    async start() {
      if (started) return state;
      started = true;
      const sup = detectSupport({ navigator: nav, isSecureContext: win.isSecureContext });
      if (!sup.ok) { set({ kind: 'unsupported', reason: sup.reason }); return state; }
      nav.serviceWorker.addEventListener('controllerchange', () => {
        if (switching) { switching = false; win.location.reload(); } // 利用者が「切り替える」を押したときだけ読み直す
        else void refresh();
      });
      try {
        reg = await nav.serviceWorker.register(scriptUrl, { scope, updateViaCache: 'none' }) /* 一覧（importScripts）も HTTP キャッシュを通さず確かめる */;
      } catch (e) { set({ kind: 'error', reason: String(e && e.name || 'Error') }); return state; }
      watch(reg);
      await refresh();
      return state;
    },
    /** 新しい版を探す（ネットが要る）。結果: 'checked' | 'unavailable' | 'failed'。見つかった版は reg の状態で表れる。 */
    async checkUpdate() {
      if (!reg) return 'unavailable';
      try { await reg.update(); await refresh(); return 'checked'; } catch (_) { return 'failed'; }
    },
    /** 待っている版があるときだけ、切り替えを頼む。切り替わると controllerchange でページを読み直す。 */
    applyUpdate() {
      if (!reg || !reg.waiting) return false;
      switching = true;
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      return true;
    }
  };
}
