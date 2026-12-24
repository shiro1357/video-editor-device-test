// 待ちの部品: 中止・時間切れで必ず戻る。
export const WAIT_MS = 20000;
const fail = (/** @type {string} */ code, /** @type {string} */ message) => Object.assign(new Error(message), { code });

/**
 * @param {{signal: AbortSignal, waitMs?: number, hiddenCount?: () => number, isHidden?: () => boolean}} o hiddenCount: 画面が隠れた回数。isHidden: いま隠れているか。隠れていた間は時計が当てにならないので、待ち直す
 */
export function createWaiter(o) {
  const ms = o.waitMs || WAIT_MS, hidden = o.hiddenCount || (() => 0), isHidden = o.isHidden || (() => false);
  const check = () => { if (o.signal.aborted) throw fail('CANCELLED', '中止した'); };
  return {
    check,
    /** @template T @param {Promise<T>|T} p @returns {Promise<T>} */
    within(p) {
      return new Promise((resolve, reject) => {
        /** @type {any} */ let timer = null;
        const end = () => { clearTimeout(timer); o.signal.removeEventListener('abort', onAbort); };
        const onAbort = () => { end(); reject(fail('CANCELLED', '中止した')); };
        const arm = () => { const n = hidden(), was = isHidden(); timer = setTimeout(() => { if (was || hidden() !== n) { arm(); return; } end(); reject(fail('TIMEOUT', ms / 1000 + ' 秒待っても応答が無い')); }, ms); };
        Promise.resolve(p).then(v => { end(); resolve(v); }, e => { end(); reject(e); });
        if (o.signal.aborted) { onAbort(); return; }
        o.signal.addEventListener('abort', onAbort); arm();
      });
    }
  };
}
