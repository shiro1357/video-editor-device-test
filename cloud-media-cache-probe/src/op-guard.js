// One-at-a-time operation gate with generation numbers.
//
// reset() invalidates every in-flight operation at once: the busy flag is released immediately
// (the UI is usable again), the operation's AbortSignal fires, and anything the operation
// produces later is recognised as stale through ctx.alive() === false. A stale operation must
// never write state; a credential it obtained is simply not adopted (see adopt()): it is forgotten
// locally, with no network call and no OAuth revocation.
export class OperationGate {
  constructor() { this.gen = 0; this.busy = false; this._abort = null; this.onChange = null; }

  /** @returns {Promise<{status:'done'|'stale'|'error'|'busy', error?:any}>} never rejects */
  async run(fn) {
    if (this.busy) return { status: 'busy' };
    const gen = this.gen;
    const controller = new AbortController();
    this.busy = true;
    this._abort = controller;
    this.onChange?.();
    const ctx = { gen, signal: controller.signal, alive: () => this.gen === gen };
    let result;
    try {
      await fn(ctx);
      result = { status: ctx.alive() ? 'done' : 'stale' };
    } catch (error) {
      result = { status: ctx.alive() ? 'error' : 'stale', error };
    } finally {
      // Only the current generation may release the flag: a stale operation must not
      // clear the busy state of an operation that started after a reset.
      if (this.gen === gen) { this.busy = false; this._abort = null; }
      this.onChange?.();
    }
    return result;
  }

  reset() {
    this.gen += 1;
    this.busy = false;
    try { this._abort?.abort(); } catch { /* ignore */ }
    this._abort = null;
    this.onChange?.();
  }
}

/**
 * Accept the result of an async operation only if it is still current.
 *
 * A stale value is NOT adopted. `forget`, if given, is a purely LOCAL callback (clear a variable, drop a
 * reference). It must not perform network calls and must never revoke an OAuth grant: Google's revoke
 * removes every scope the user granted to the app, which is not a per-value "discard".
 * @returns {boolean} true if the caller may store `value`
 */
export function adopt(ctx, value, forget) {
  if (ctx.alive()) return true;
  try { forget?.(value); } catch { /* ignore */ }
  return false;
}
