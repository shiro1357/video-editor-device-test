// 映像の係への仕事の間引き。純粋な部品（DOM に触らない）。
// - 同時に動くのは 1 つ、待たせるのは最新の 1 つだけ（続けて来たら前の待ちは捨てる）。
// - 再生リストの差し替えも同じ列に入れる。待っている間に来たシークは、差し替えを消さずに位置だけ新しくする。
// - 最後に頼んだ位置は必ず実行する。差し替えに失敗したら、次の差し替えまでシークは受け付けない（映像と編集データが食い違うため）。
/**
 * @param {{seek: (timeUs: number) => Promise<any>, setPlaylist: (playlist: any, timeUs: number) => Promise<any>,
 *   onError?: (e: unknown, kind: 'seek'|'playlist') => void, onIdle?: () => void, now?: () => number}} o
 */
export function createSeekQueue(o) {
  const now = o.now || (() => performance.now());
  /** @type {{timeUs: number, playlist: any}|null} */
  let pending = null;
  /** @type {{timeUs: number, playlist: any}|null} */
  let current = null;
  /** @type {number|null} いま映っている位置 */
  let shownUs = null;
  let broken = false, closed = false;
  const stats = { requested: 0, replaced: 0, skipped: 0, seeks: 0, playlists: 0, failures: 0, maxInFlight: 0, /** @type {number[]} */ seekMs: [], /** @type {number[]} */ playlistMs: [] };
  let inFlight = 0;
  /** @type {(() => void)[]} */
  let idleWaiters = [];

  async function pump() {
    if (current || closed) return;
    while (pending && !closed) {
      const job = pending;
      pending = null; current = job;
      const isPl = job.playlist !== null;
      const t0 = now();
      inFlight++; stats.maxInFlight = Math.max(stats.maxInFlight, inFlight);
      try {
        if (isPl) { stats.playlists++; await o.setPlaylist(job.playlist, job.timeUs); broken = false; } else { stats.seeks++; await o.seek(job.timeUs); }
        shownUs = job.timeUs;
        const list = isPl ? stats.playlistMs : stats.seekMs;
        if (list.length < 5000) list.push(Math.round((now() - t0) * 10) / 10);
      } catch (e) {
        stats.failures++; shownUs = null;
        if (isPl) { broken = true; if (pending && /** @type {any} */ (pending).playlist === null) pending = null; }
        if (!closed && o.onError) o.onError(e, isPl ? 'playlist' : 'seek');
      } finally { inFlight--; current = null; }
    }
    const w = idleWaiters; idleWaiters = [];
    for (const f of w) f();
    if (!closed && o.onIdle) o.onIdle();
  }

  return {
    /** コマを見せる。すでに映っている（または、いま取りに行っている）位置なら何もしない。 @param {number} timeUs */
    seek(timeUs) {
      if (closed || broken) return;
      stats.requested++;
      if (pending) { if (pending.timeUs !== timeUs) stats.replaced++; pending = { timeUs, playlist: pending.playlist }; return; }
      if (current ? current.timeUs === timeUs : shownUs === timeUs) { stats.skipped++; return; }
      pending = { timeUs, playlist: null };
      void pump();
    },
    /** 再生リストを差し替えて、その位置のコマを見せる。 @param {any} playlist @param {number} timeUs */
    setPlaylist(playlist, timeUs) {
      if (closed) return;
      if (pending) stats.replaced++;
      pending = { timeUs, playlist };
      void pump();
    },
    /** いま映っている位置が分からなくなった（再生した）ので、次のシークを省略しない。 */
    invalidate() { shownUs = null; },
    isBusy: () => current !== null || pending !== null,
    isBroken: () => broken,
    /** 仕事が無くなるまで待つ。 */
    idle: () => (current === null && pending === null ? Promise.resolve() : new Promise(r => { idleWaiters.push(() => r(undefined)); })),
    /** 待っているものを捨てて、以後は受け付けない。 */
    close() { closed = true; pending = null; },
    stats: () => ({ ...stats, seekMs: stats.seekMs.slice(), playlistMs: stats.playlistMs.slice() })
  };
}
