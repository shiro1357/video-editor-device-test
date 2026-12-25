// 自動保存の係。時計・タイマー・保存先（store）は外から渡す。DOM に触らない。
// - 編集が変わったら少し待って保存し、続けて変わったら最後のものだけ書く。書き込みは同時に 1 つ。
// - 失敗したら知らせるだけで、自分では繰り返さない。次の編集（または flush）のときに、もう一度試す。
// - 別の画面が先に保存していたら（conflict）止まる。keepMine() か、この係を捨てる（別の編集を開く）まで、何も書かない。
import { SAVE_DELAY_MS, VIEW_DELAY_MS } from './constants.js';

/**
 * @typedef {{state: 'idle'|'saving'|'saved'|'failed'|'conflict', savedAt: string|null, reason: string|null}} SaveStatus
 * @param {{store: any, projectId: string, token: string|null|undefined, savedAt?: string|null,
 *   unsaved?: {project: any, moveCurrent: boolean, reason: string}, view?: {frame: number, pxPerFrame: number}|null,
 *   setTimeout: (fn: () => void, ms: number) => any, clearTimeout: (t: any) => void, now: () => number,
 *   delayMs?: number, viewDelayMs?: number,
 *   onStatus?: (s: SaveStatus) => void, onWrite?: (r: {status: string, ms: number}) => void}} o
 *   token: 今の枠の saveToken。
 *   unsaved: まだ枠に入れられていない編集から始めるとき。moveCurrent なら、最初に書けるときに、今の枠を 1 つ前へ移す。reason は書けなかった理由。
 */
export function createAutosave(o) {
  const delay = o.delayMs === undefined ? SAVE_DELAY_MS : o.delayMs, viewDelay = o.viewDelayMs === undefined ? VIEW_DELAY_MS : o.viewDelayMs;
  let token = o.token;
  let moveCurrent = !!(o.unsaved && o.unsaved.moveCurrent);
  /** まだ書いていない編集データ（最新だけ） @type {any} */
  let dirty = o.unsaved ? o.unsaved.project : null;
  /** @type {Promise<void>|null} */ let inflight = null;
  let again = false, stopped = false;
  /** @type {any} */ let timer = null;
  /** @type {any} */ let viewTimer = null;
  /** @type {{frame: number, pxPerFrame: number}|null} */ let view = o.view || null;
  let viewDirty = false;
  /** @type {SaveStatus} */
  let status = { state: o.unsaved ? 'failed' : o.savedAt ? 'saved' : 'idle', savedAt: o.savedAt || null, reason: o.unsaved ? o.unsaved.reason : null };
  /** @param {SaveStatus['state']} state @param {string|null} [reason] */
  const set = (state, reason = null) => { status = { state, savedAt: status.savedAt, reason }; if (o.onStatus) o.onStatus(status); };
  const conflicted = () => status.state === 'conflict';
  const clear = () => { if (timer !== null) o.clearTimeout(timer); timer = null; };

  /** いま書けるものを 1 回書く。 @returns {Promise<void>} */
  function pump() {
    if (inflight) { again = true; return inflight; }
    if (dirty === null || conflicted() || stopped) return Promise.resolve();
    const project = dirty;
    dirty = null; again = false;
    if (status.state !== 'saving') set('saving');
    inflight = (async () => {
      const t0 = o.now();
      let r;
      try {
        // 始めに枠を読めなかったとき: 今の中身は 1 つ前へ移すだけなので、読み直した値で書いてよい
        if (token === undefined && moveCurrent) token = (await o.store.load()).token;
        r = await (moveCurrent ? o.store.replace : o.store.save)({ project, expectedToken: token });
      } catch (_) { r = { status: 'write-failed' }; }
      inflight = null;
      if (o.onWrite) o.onWrite({ status: r.status, ms: o.now() - t0 });
      if (r.status === 'saved') {
        token = r.token; moveCurrent = false;
        status = { ...status, savedAt: r.savedAt };
        if (dirty === null) set('saved');
      } else {
        if (dirty === null) dirty = project; // 書けなかった編集を捨てない
        if (r.status === 'conflict') { clear(); set('conflict'); return; }
        set('failed', r.status);
      }
      if (again) return pump(); // 書いている間に、次の編集の時間が来ていた
    })();
    return inflight;
  }
  function writeView() {
    if (viewTimer !== null) o.clearTimeout(viewTimer);
    viewTimer = null;
    if (!viewDirty || !view || conflicted() || stopped) return Promise.resolve();
    viewDirty = false;
    return Promise.resolve(o.store.saveView({ projectId: o.projectId, ...view })).then(() => undefined, () => undefined);
  }

  return {
    status: () => status,
    /** 編集が変わった。 @param {any} project */
    projectChanged(project) {
      if (stopped) return;
      dirty = project;
      if (conflicted()) return;
      clear();
      timer = o.setTimeout(() => { timer = null; void pump(); }, delay);
      if (status.state !== 'saving') set('saving');
    },
    /** 画面の位置（変わったときだけ、止まってから書く）。 @param {number} frame @param {number} pxPerFrame */
    viewChanged(frame, pxPerFrame) {
      if (stopped || (view && view.frame === frame && view.pxPerFrame === pxPerFrame)) return;
      view = { frame, pxPerFrame }; viewDirty = true;
      if (viewTimer !== null) o.clearTimeout(viewTimer);
      viewTimer = o.setTimeout(() => { viewTimer = null; void writeView(); }, viewDelay);
    },
    /** 待たずに書く（呼んだその場で書き始める）。全部書けていれば true。 @returns {Promise<boolean>} */
    async flush() {
      clear();
      const v = writeView();
      await pump();
      await v;
      return dirty === null && inflight === null && !conflicted();
    },
    /** conflict のとき「この画面の内容を残す」: 保存されている方を 1 つ前へ移して、この画面の内容を書く。 @returns {Promise<boolean>} */
    async keepMine() {
      if (!conflicted() || stopped) return false;
      const cur = await o.store.load();
      if (!conflicted() || stopped) return false;
      if (cur.token === undefined) return false; // 読めなかった。止めたまま
      token = cur.token; moveCurrent = true;
      set('saving');
      return this.flush();
    },
    /** ほかの書き込み（新しく始める・入れ替え）で、別の画面の保存とぶつかったと分かったとき。 @param {any} project 今の編集データ */
    markConflict(project) { if (stopped) return; clear(); dirty = project; set('conflict'); },
    token: () => token,
    /** 以後は何も書かない（書いている途中のものは、そのまま終わる）。 */
    stop() { stopped = true; clear(); if (viewTimer !== null) o.clearTimeout(viewTimer); viewTimer = null; }
  };
}
