// 保存・開き直し・取り込みの記録のもと（回数・時間・code だけ）。ページを開いている間、編集を開き直しても続けて数える。
// ファイル名・SHA-256・保存庫の id・編集データは受け取らない。

/** 開き方: 自動・ボタン・ファイル・1 つ前・別の画面とぶつかって保存されている方を開いた。 */
export const OPEN_HOWS = Object.freeze(['auto', 'button', 'file', 'previous', 'conflict']);
export const SAVE_FAILURES = Object.freeze(['quota-exceeded', 'write-failed', 'invalid-input', 'unsupported']);
const LIMIT = 2000;

export function createStorageLog() {
  const s = {
    saves: 0, /** @type {number[]} */ saveMs: [], conflicts: 0, /** @type {Record<string, number>} */ saveFailures: {},
    /** @type {any[]} */ opens: [], fileExports: 0, fileReads: 0, /** @type {Record<string, number>} */ fileReadFailures: {},
    imports: 0, /** @type {number[]} */ importMs: [], /** @type {Record<string, number>} */ importFailures: {}, /** @type {any} */ persist: null
  };
  const add = (/** @type {Record<string, number>} */ o, /** @type {string} */ k) => { o[k] = (o[k] || 0) + 1; };
  const push = (/** @type {any[]} */ a, /** @type {any} */ v) => { if (a.length < LIMIT) a.push(v); };
  return {
    /** 枠への書き込み 1 回（自動保存・新しく始める・入れ替え）。 @param {{status: string, ms: number}} r */
    write(r) { if (r.status === 'saved') { s.saves++; push(s.saveMs, Math.round(r.ms)); } else if (r.status === 'conflict') s.conflicts++; else add(s.saveFailures, r.status); },
    /** @param {{how: string, ok: boolean, code: string|null, ms: number, relinked: number}} o */
    open(o) { push(s.opens, { how: o.how, ok: o.ok, code: o.code, ms: Math.round(o.ms), relinked: o.relinked }); },
    exported() { s.fileExports++; },
    /** @param {string|null} code 読めたら null */
    fileRead(code) { if (code === null) s.fileReads++; else add(s.fileReadFailures, code); },
    /** @param {number} ms @param {string|null} code 取り込めたら null */
    imported(ms, code) { if (code === null) { s.imports++; push(s.importMs, Math.round(ms)); } else add(s.importFailures, code); },
    /** @param {{supported: boolean, granted: boolean|null}} r */
    persist(r) { s.persist = r; },
    get: () => s
  };
}
