// クラウド保存（VS-05）の記録のもと。種類・結果の名前・回数・時間だけを数える。
// 許可・クライアント ID・ファイルの ID と名前・メール・中身は受け取らない（結果は status の名前だけを写す）。
const LIMIT = 500;
/** 選択の名前（同期の係の resolve と同じ）。 */
export const CHOICES = Object.freeze(['keep-mine', 'open-cloud', 'keep-both']);
/** 記録に出してよい結果の名前。ここに無いものは 'other' と数える。 */
export const RESULTS = Object.freeze(['ok', 'saved', 'saved-unverified', 'overwrote-other', 'earlier-landed', 'not-written', 'unknown', 'conflict', 'login-required', 'not-found', 'rate-limit', 'server',
  'storage-full', 'forbidden', 'rejected', 'timeout', 'network', 'bad-response', 'not-ours', 'unsupported', 'too-large', 'invalid-input', 'invalid', 'version-unknown', 'list-incomplete', 'error',
  'not-ready', 'config-error', 'popup-closed', 'popup-failed', 'denied', 'scope-missing', 'cancelled', 'script-failed',
  'late-write-landed', 'no-conflict', 'busy', 'choose-entry', 'nothing-to-send', 'backup-failed', 'stopped', 'local-unsaved', 'trashed', 'removed']);
const KINDS = /** @type {const} */ (['script', 'login', 'send', 'confirm', 'list', 'load', 'trash']);

export function createCloudLog() {
  /** @type {Record<string, {results: Record<string, number>, ms: number[]}>} */
  const ops = Object.fromEntries(KINDS.map(k => [k, { results: {}, ms: [] }]));
  let conflicts = 0, copies = 0, missing = 0;
  /** @type {Record<string, Record<string, number>>} */ const choices = {};
  const add = (/** @type {Record<string, number>} */ o, /** @type {any} */ status) => { const k = RESULTS.includes(status) ? status : 'other'; o[k] = (o[k] || 0) + 1; };
  return {
    /** @param {typeof KINDS[number]} kind @param {string} status @param {number} ms */
    op(kind, status, ms) { add(ops[kind].results, status); if (ops[kind].ms.length < LIMIT) ops[kind].ms.push(Math.max(0, Math.round(ms))); },
    conflict() { conflicts++; },
    /** @param {string} choice @param {string} status */
    choice(choice, status) { if (CHOICES.includes(choice)) add(choices[choice] || (choices[choice] = {}), status); },
    /** @param {{copies: number, missing: number}} n */
    notice(n) { copies += n.copies; missing += n.missing; },
    get: () => ({ ops, conflicts, choices, copies, missing })
  };
}

/** 保存先の窓口に、回数と時間の記録を付ける。返り値は変えない。 @param {any} storage @param {ReturnType<typeof createCloudLog>} log @param {() => number} now */
export function withLog(storage, log, now) {
  const wrap = (/** @type {string} */ name, /** @type {(i: any) => any} */ kindOf) => async (/** @type {any} */ i) => { const t0 = now(), r = await storage[name](i); log.op(kindOf(i), r.status, now() - t0); return r; };
  const write = (/** @type {any} */ i) => (i.confirmOnly ? 'confirm' : 'send');
  return { list: wrap('list', () => 'list'), load: wrap('load', () => 'load'), create: wrap('create', write), overwrite: wrap('overwrite', write), trash: wrap('trash', () => 'trash') };
}
