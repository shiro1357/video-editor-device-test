// 止める合図（中止・エンコーダーの失敗など）と、上限つきの待ち。DOM に触らない。

/** 止める合図。halt のあとは、待っているもの・これから待つものが、全部その理由で終わる。 */
export function createStopper() {
  /** @type {{error: unknown}|null} */ let stopped = null;
  /** @type {Set<(e: unknown) => void>} */ const waiting = new Set();
  return {
    /** @param {unknown} error */
    halt(error) {
      if (stopped) return;
      stopped = { error };
      for (const f of [...waiting]) f(error);
      waiting.clear();
    },
    check() { if (stopped) throw stopped.error; },
    /** p を待つ。先に止める合図が来たら、p を待たずに例外で抜ける。 @template T @param {Promise<T>|T} p @returns {Promise<T>} */
    guard(p) {
      return new Promise((resolve, reject) => {
        const stop = (/** @type {unknown} */ e) => reject(e);
        if (stopped) stop(stopped.error); else waiting.add(stop);
        Promise.resolve(p).then(v => { waiting.delete(stop); resolve(v); }, e => { waiting.delete(stop); reject(e); });
      });
    },
    waitingCount: () => waiting.size
  };
}

/** 条件が満たされるまで待つ。様子が変わったら notify を呼ぶ。 @param {ReturnType<typeof createStopper>} stopper */
export function createGate(stopper) {
  /** @type {(() => void)[]} */ let waiters = [];
  return {
    notify() { const w = waiters; waiters = []; for (const f of w) f(); },
    /** @param {() => boolean} ready */
    async until(ready) {
      stopper.check();
      while (!ready()) await stopper.guard(new Promise(r => { waiters.push(() => r(undefined)); }));
    }
  };
}

/** 見えている時間だけを数えて、進みが止まったかを見る。tick を 1 秒くらいごとに呼ぶ。 @param {{limitMs: number, now: () => number}} o */
export function createStallWatch(o) {
  let at = o.now(), idleMs = 0;
  /** @type {unknown} */ let seen;
  return {
    /** @param {unknown} progress 進んだら変わる値 @param {boolean} visible @returns {boolean} 止まっているか */
    tick(progress, visible) {
      const t = o.now(), dt = Math.min(t - at, 2000); // 記録そのものが途切れた時間（端末の眠り）は数えない
      at = t;
      if (progress !== seen) { seen = progress; idleMs = 0; } else if (visible) idleMs += dt;
      return idleMs >= o.limitMs;
    }
  };
}
