// Service Worker の登録・状態の取得・更新の確認・「切り替える」。
// 新しい版は自動で切り替えない: applyUpdate() が呼ばれたときだけ、待っている版に SKIP_WAITING を送り、切り替わったらページを読み直す。
import { detectSupport, stateFromRegistration, withStatus } from './shell-state.js';

/**
 * @param {{navigator?: any, window?: any, scriptUrl?: string, scope?: string, statusTimeoutMs?: number, repairTimeoutMs?: number, isOnline?: () => boolean}} [opts]
 */
export function createShellController(opts = {}) {
  const nav = opts.navigator || navigator;
  const win = opts.window || window;
  const scriptUrl = opts.scriptUrl || './sw.js';
  const scope = opts.scope || './';
  const statusTimeoutMs = opts.statusTimeoutMs ?? 3000;
  const repairTimeoutMs = opts.repairTimeoutMs ?? 120000;
  const isOnline = opts.isOnline || (() => nav.onLine !== false);
  /** @type {Set<(s: any) => void>} */ const subs = new Set();
  let reg = null, state = { kind: 'none' }, switching = false, started = false;
  const emit = () => { for (const fn of [...subs]) { try { fn(state); } catch (_) { /* 表示側の失敗で止めない */ } } };
  const set = s => { state = s; emit(); };

  /** 見つけた新しい版の用意が、どう終わったか（まだ見つけていなければ null） @type {Promise<'installed'|'failed'>|null} */ let found = null;
  /** 取り直しの様子（足りないときだけ使う） @type {'running'|'offline'|'failed'|'version'|null} */ let repair = null;
  /** @type {Promise<void>|null} */ let repairing = null;

  /** 動いている Service Worker に頼んで、返事を待つ（返事が無ければ null）。 */
  function ask(worker, send, reply, timeoutMs) {
    return new Promise(resolve => {
      if (!worker || typeof MessageChannel === 'undefined') { resolve(null); return; }
      const ch = new MessageChannel();
      const done = v => { clearTimeout(timer); ch.port1.onmessage = null; ch.port1.close(); resolve(v); };
      const timer = setTimeout(() => done(null), timeoutMs);
      ch.port1.onmessage = e => done(e.data && e.data.type === reply ? e.data : null);
      try { worker.postMessage({ type: send }, [ch.port2]); } catch (_) { done(null); }
    });
  }

  async function refresh() {
    const base = stateFromRegistration(reg);
    if (base.kind === 'ready' || base.kind === 'update') {
      const s = withStatus(base, await ask(reg.active, 'GET_STATUS', 'STATUS', statusTimeoutMs));
      set(s.kind === 'incomplete' ? { ...s, repair: repair || (isOnline() ? 'failed' : 'offline') } : s);
      return;
    }
    set(base);
  }

  /** 保存が足りないときだけ、足りない分を取り直す（ネットが要る。自動でくり返さない）。 */
  function repairShell() {
    if (repairing) return repairing;
    if (state.kind !== 'incomplete') return Promise.resolve();
    if (!isOnline()) { repair = 'offline'; return refresh(); }
    repair = 'running';
    set({ ...state, repair });
    repairing = (async () => {
      const r = await ask(reg.active, 'REPAIR', 'REPAIRED', repairTimeoutMs);
      repair = r && r.result === 'version' ? 'version' : r && r.result === 'ok' ? null : 'failed';
      await refresh();
    })().finally(() => { repairing = null; });
    return repairing;
  }

  /** 用意が終わる（待ち・切り替え済み）か、失敗するまで待つ。 @param {any} w @returns {Promise<'installed'|'failed'>} */
  const settle = w => new Promise(resolve => {
    const look = () => { if (w.state === 'installing') return; w.removeEventListener('statechange', look); resolve(w.state === 'redundant' ? 'failed' : 'installed'); };
    w.addEventListener('statechange', look); look();
  });
  function watch(r) {
    r.addEventListener('updatefound', () => {
      const w = r.installing;
      void refresh();
      if (w) { w.addEventListener('statechange', () => { void refresh(); }); found = settle(w); }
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
      void repairShell();
      return state;
    },
    /** 足りない分を取り直す（ネットにつながったときに呼ぶ）。足りていれば何もしない。 */
    repair: repairShell,
    /** 新しい版を探す（ネットが要る）。結果: 'checked' | 'unavailable' | 'failed'。見つかった版は reg の状態で表れる。 */
    async checkUpdate() {
      if (!reg) return 'unavailable';
      found = reg.installing ? settle(reg.installing) : null;
      try { await reg.update(); if (!found && reg.installing) found = settle(reg.installing); await refresh(); await repairShell(); return 'checked'; } catch (_) { return 'failed'; }
    },
    /** 直前の checkUpdate で見つけた版の用意が、終わる・失敗するまで待つ。見つけていなければ、すぐに null。 @returns {Promise<'installed'|'failed'|null>} */
    async prepared() { const r = found ? await found : null; await refresh(); return r; },
    /** 待っている版があるときだけ、切り替えを頼む。切り替わると controllerchange でページを読み直す。 */
    applyUpdate() {
      if (!reg || !reg.waiting) return false;
      switching = true;
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      return true;
    }
  };
}
