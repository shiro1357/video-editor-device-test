// 後片付けのための記帳: Object URL・イベント・タイマー・rVFC を、作った数と解除した数で数える。
// 「残っている数」（counts）を調べられるようにし、片付けで 0 に戻ったかを確かめる。
// 時計（setTimeout / clearTimeout / now）と URL の関数は外から渡す（Node のテストでは偽物）。

/**
 * @typedef {{now: () => number, setTimeout: (fn: () => void, ms: number) => any, clearTimeout: (id: any) => void}} Clock
 * @typedef {{createObjectURL: (blob: any) => string, revokeObjectURL: (url: string) => void}} UrlApi
 * @typedef {{objectUrls: number, listeners: number, timers: number, frameCallbacks: number}} ResourceCounts
 * @typedef {{
 *   createObjectURL: (blob: any) => string,
 *   revokeObjectURL: (url: string) => void,
 *   listen: (target: any, type: string, fn: (ev: any) => void) => () => void,
 *   adopt: (off: () => void) => () => void,
 *   setTimeout: (fn: () => void, ms: number) => any,
 *   clearTimeout: (id: any) => void,
 *   sleep: (ms: number) => Promise<void>,
 *   requestVideoFrame: (video: any, cb: (now: number, md: any) => void) => (() => void) | null,
 *   scope: () => ResourceScope,
 *   counts: () => ResourceCounts,
 *   now: () => number
 * }} ResourceScope
 *   scope() は子の記帳を作る。子の releaseAll() はその子が作ったもの（URL 以外）をまとめて解除する。数は親にも入る。
 */

/**
 * @param {{clock: Clock, urlApi?: UrlApi}} deps
 * @returns {ResourceScope & {releaseAll: () => void}}
 */
export function createResourceTracker(deps) {
  const { clock, urlApi } = deps;
  /** @type {Set<string>} */
  const urls = new Set();
  const totals = { listeners: 0, timers: 0, frameCallbacks: 0 };
  return makeScope();

  /** @returns {any} */
  function makeScope() {
    /** @type {Set<() => void>} 解除する関数 */
    const offs = new Set();
    /** @type {Map<any, () => void>} タイマー → 解除 */
    const timers = new Map();
    const self = {
      now: () => clock.now(),
      /** @param {any} blob */
      createObjectURL(blob) {
        if (!urlApi) throw new Error('URL の関数が渡されていない');
        const u = urlApi.createObjectURL(blob);
        urls.add(u);
        return u;
      },
      /** @param {string} u */
      revokeObjectURL(u) {
        if (!urls.has(u)) return;
        urls.delete(u);
        /** @type {UrlApi} */ (urlApi).revokeObjectURL(u);
      },
      /** @param {any} target @param {string} type @param {(ev: any) => void} fn */
      listen(target, type, fn) {
        target.addEventListener(type, fn);
        totals.listeners++;
        let on = true;
        const off = () => { if (!on) return; on = false; offs.delete(off); totals.listeners--; target.removeEventListener(type, fn); };
        offs.add(off);
        return off;
      },
      /**
       * listen 以外の方法で登録したイベント（解除する関数）を、イベント1つとして記帳する。
       * @param {() => void} offFn
       */
      adopt(offFn) {
        totals.listeners++;
        let on = true;
        const off = () => { if (!on) return; on = false; offs.delete(off); totals.listeners--; offFn(); };
        offs.add(off);
        return off;
      },
      /** @param {() => void} fn @param {number} ms */
      setTimeout(fn, ms) {
        /** @type {any} */
        let id = null;
        let live = true;
        const clear = () => { if (!live) return; live = false; timers.delete(id); totals.timers--; clock.clearTimeout(id); };
        id = clock.setTimeout(() => { if (!live) return; live = false; timers.delete(id); totals.timers--; fn(); }, ms);
        timers.set(id, clear);
        totals.timers++;
        return id;
      },
      /** @param {any} id */
      clearTimeout(id) { const c = timers.get(id); if (c) c(); },
      /** @param {number} ms @returns {Promise<void>} */
      sleep(ms) { return new Promise(r => { self.setTimeout(r, ms); }); },
      /**
       * rVFC を1回登録する。使えない video 要素では null。戻り値は取り消す関数。
       * @param {any} video @param {(now: number, md: any) => void} cb
       */
      requestVideoFrame(video, cb) {
        if (!video || typeof video.requestVideoFrameCallback !== 'function') return null;
        let live = true;
        /** @type {any} */
        let id = null;
        const cancel = () => {
          if (!live) return; live = false; offs.delete(cancel); totals.frameCallbacks--;
          try { video.cancelVideoFrameCallback(id); } catch (_) { /* 取り消せなくても、届いた通知は live で無視する */ }
        };
        id = video.requestVideoFrameCallback((/** @type {number} */ now, /** @type {any} */ md) => {
          if (!live) return;
          live = false; offs.delete(cancel); totals.frameCallbacks--;
          cb(now, md);
        });
        offs.add(cancel);
        totals.frameCallbacks++;
        return cancel;
      },
      scope() { return makeScope(); },
      /** この記帳で作ったイベント・タイマー・rVFC をすべて解除する（Object URL は revokeObjectURL で個別に解放する）。 */
      releaseAll() {
        for (const off of [...offs]) off();
        for (const clear of [...timers.values()]) clear();
      },
      counts() { return { objectUrls: urls.size, listeners: totals.listeners, timers: totals.timers, frameCallbacks: totals.frameCallbacks }; }
    };
    return self;
  }
}
