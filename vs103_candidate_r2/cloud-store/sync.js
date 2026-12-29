// 同期の係。端末内の保存が終わったあとに呼ばれ、クラウドへ送るかを決める。DOM に触らない。1 つの編集（projectId）に 1 つ作る。
// 保存先（storage）・ログイン（auth）・時計・タイマー・乱数は外から渡す。ドライブのことは知らない（窓口の操作と status だけを使う）。
// - 利用者がオンにして、許可が有効なときだけ送る。編集が止まってから少し待ち、最後のものだけを送る。送るのは同時に 1 つ。
// - 許可が切れたら止まる。窓は開かない。ログインし直したら（authChanged）、残っている分を送る。
// - ぶつかったら止まり、resolve() で選ばれるまで何も書かない。
// - 混雑・一時的な不調は、間隔を延ばしてやり直す。書けたか分からない書き込みは送り直さず、書かれたかを読んで確かめる。
// - どの失敗も例外にしない（端末内の保存・編集を止めない）。
import { LATE_CHECK_MS, MAX_RETRIES, MAX_SENDS, REQUEST_TIMEOUT_MS, RETRY_BASE_MS, SEND_DELAY_MS } from './constants.js';
import { md5 } from './md5.js';

/**
 * @typedef {{projectId: string, id: string, version: string, fingerprint: string|null, recheckAt?: number, checkFrom?: string}} CloudLink
 *   端末ごとの「どの編集がどのクラウドのファイルか・最後に合わせた版」。呼び出し側が端末内に保存する（編集データの中には書かない）。許可は含まない。
 *   recheckAt: 打ち切った上書きが遅れて届いていないかを、見直す時刻（そのおそれがあるときだけ付く）。
 *   checkFrom: 間に別の保存が無いことを確かめ済みの、最後の版（最後の上書きを確かめられなかったときだけ付く。次の上書きで、まとめて確かめる）。
 * @typedef {'off'|'login-required'|'idle'|'waiting'|'sending'|'sent'|'conflict'|'failed'|'unknown'} SyncState
 *   使わない・ログインが要る・送るものなし・待っている・送っている・送れた・ぶつかった・失敗・結果が分からない
 * @typedef {'changed'|'exists'|'duplicate'|'missing'} ConflictReason
 *   changed: 別の端末が先に保存した。exists: この端末の知らないファイルがもうある。duplicate: 同じ編集のファイルが 2 つ以上ある。missing: ファイルが無くなった。
 * @typedef {{state: SyncState, reason: string|null, unsent: boolean, sentAt: number|null, verified: boolean,
 *   conflict: {reason: ConflictReason, entries: {id: string, modifiedAt: string|null, bytes: number|null}[]}|null,
 *   notice: Notice|null}} SyncStatus
 *   verified: 最後に送ったとき、間に別の保存が無いことまで確かめられたか（もう確かめようがない分は、notice の gone で 1 回だけ知らせる）。
 *   notice: 別の端末の保存を上書きしてしまったお知らせ（copies 件は別のファイルに残した。 missing 件は残せなかった）。dismissNotice() まで残る。
 *     gone: 土台の版がドライブから消えていて、間に別の保存があったかを確かめようがなかった。
 * @typedef {{copies: number, missing: number, gone?: boolean}} Notice
 * @typedef {{id: string|null, sum: string, version: string|null, at: number}} Sent
 *   送る前に残す控え: どのファイルへ（新しいファイルなら null）・中身の印・土台の版・時刻。呼び出し側が端末内に保存し、開き直したら sends で渡す。
 *   返事を受け取る前にページが閉じても、自分の書き込みを見分けて、間に入った別の端末の保存を探せるように。中身は含まない。
 */
const WRITTEN = new Set(['saved', 'saved-unverified', 'overwrote-other']);
const RETRY = new Set(['rate-limit', 'server']);
/** 送った上書きが、遅れて届くかもしれない間。 */
const WINDOW_MS = REQUEST_TIMEOUT_MS + LATE_CHECK_MS;
/** 書き込みの結果に、まだ確かめられていない範囲が残っているか（次の上書きで、まとめて確かめる）。もう確かめようがない（gone）なら、残さず先へ進む。 */
const isOpen = (/** @type {any} */ r) => (r.status === 'saved-unverified' || r.unverified === true) && !r.gone;
/** 確かめるだけ（読むだけ）のときは、通信断・打ち切りもやり直してよい。 */
const RETRY_CONFIRM = new Set(['rate-limit', 'server', 'network', 'timeout', 'bad-response', 'list-incomplete']);

/** 外から渡された link の検査。違う編集のもの・壊れたものは使わない。 @param {any} l @param {string} projectId @returns {CloudLink|null} */
const checkLink = (l, projectId) => (l && l.projectId === projectId && typeof l.id === 'string' && l.id !== '' && typeof l.version === 'string' && l.version !== ''
  ? { projectId, id: l.id, version: l.version, fingerprint: typeof l.fingerprint === 'string' ? l.fingerprint : null, ...(Number.isFinite(l.recheckAt) ? { recheckAt: l.recheckAt } : {}), ...(typeof l.checkFrom === 'string' ? { checkFrom: l.checkFrom } : {}) } : null);

/** 外から渡された控えの検査。 @param {any} v @returns {Sent[]} */
const checkSends = v => (Array.isArray(v) ? v : []).filter(s => s && typeof s.sum === 'string' && Number.isFinite(s.at) && (s.id === null || (typeof s.id === 'string' && s.id !== '' && typeof s.version === 'string' && s.version !== '')))
  .map(s => ({ id: s.id, sum: s.sum, version: s.id === null ? null : s.version, at: s.at })).slice(-MAX_SENDS);

/**
 * @param {{storage: any, auth: import('./google-auth.js').AuthProvider, projectId: string, link?: CloudLink|null, enabled?: boolean,
 *   setTimeout: (f: () => void, ms: number) => any, clearTimeout: (t: any) => void, now: () => number, random: () => number, delayMs?: number,
 *   onStatus?: (s: SyncStatus) => void, onLink?: (l: CloudLink) => void,
 *   sends?: Sent[], onSends?: (c: {add: Sent[], drop: Sent[]}) => void}} o
 *   sends・onSends: 送る前の控え。onSends は送る直前に（その場で）呼ぶので、呼び出し側はその場で端末に書く。
 */
export function createCloudSync(o) {
  const delay = o.delayMs === undefined ? SEND_DELAY_MS : o.delayMs;
  let link = checkLink(o.link, o.projectId), enabled = o.enabled === true, stopped = false, hadGrant = o.auth.hasGrant();
  /** まだ送れていない編集（最新だけ） @type {{text: string, name: string}|null} */ let pending = null;
  /** 結果の分からない書き込み @type {{text: string, create: any|null, target: CloudLink|null, conflict: SyncStatus['conflict'], mark?: Sent|null}|null} */ let uncertain = null;
  /** @type {SyncStatus['conflict']} */ let conflict = null;
  /** @type {SyncStatus['notice']} */ let notice = null;
  /** @type {'idle'|'waiting'|'sent'|'failed'|'unknown'} */ let phase = 'idle';
  /** @type {string|null} */ let reason = null;
  /** @type {number|null} */ let sentAt = null;
  let verified = false, retries = 0;
  /** @type {any} */ let timer = null; let timerIsRetry = false;
  /** @type {Promise<any>|null} */ let inflight = null;
  /** 届いていないと確かめた上書きが、あとから届くことがある（別の端末の保存を黙って上書きしてしまう）。at の時刻に見直す。
   * @type {{id: string, version: string, at: number, text: string}|null} */ let late = null;
  /** @type {any} */ let lateTimer = null;
  /** クラウドと同じだと分かっている編集 @type {{text: string, name: string}|null} */ let lastSent = null;
  let sending = false, again = false, againExplicit = false;
  let sends = checkSends(o.sends);
  /** 遅れて届いていないかを、もう見直したファイル・履歴を読めなくて確かめられなかったファイル */
  const looked = new Set(), unread = new Set();

  /** @returns {SyncStatus} */
  const status = () => {
    const state = !enabled ? 'off' : conflict ? 'conflict' : sending ? 'sending' : !o.auth.hasGrant() ? 'login-required' : phase;
    return { state, reason: state === 'failed' || state === 'unknown' ? reason : null, unsent: pending !== null, sentAt, verified, conflict: conflict && { reason: conflict.reason, entries: conflict.entries.map(e => ({ ...e })) }, notice: notice && { ...notice } };
  };
  /** @param {((v: any) => void)|undefined} f @param {any} v */
  const tell = (f, v) => { if (f) { try { f(v); } catch (_) { /* 呼び出し側の失敗で、同期も編集も止めない */ } } };
  const emit = () => { if (!stopped) tell(o.onStatus, status()); };
  /** @param {typeof phase} p @param {string|null} [r] */
  const set = (p, r = null) => { phase = p; reason = r; };
  const clear = () => { if (timer !== null) o.clearTimeout(timer); timer = null; timerIsRetry = false; };
  /** @param {number} ms @param {boolean} retry */
  const schedule = (ms, retry) => { clear(); timerIsRetry = retry; timer = o.setTimeout(() => { timer = null; timerIsRetry = false; void pump(false); }, ms); };
  const canSend = () => enabled && !stopped && conflict === null && o.auth.hasGrant();

  /** やり直しを予約する。回数を使い切ったら false。 */
  function retryLater() {
    if (retries >= MAX_RETRIES) { retries = 0; return false; }
    schedule(RETRY_BASE_MS * 2 ** retries++ + Math.floor(o.random() * 1000), true);
    return true;
  }
  // ---- 送る前の控え ----
  /** @param {Sent[]} add @param {Sent[]} drop */
  function change(add, drop) {
    if (add.length + drop.length === 0) return;
    const over = sends.filter(s => !drop.includes(s)).concat(add); sends = over.slice(-MAX_SENDS);
    tell(o.onSends, { add, drop: drop.concat(over.slice(0, -MAX_SENDS)) });
  }
  /** 送る直前に残す。同じ中身を前にも送っていたら、その控えも残す（前のものが、あとから届くことがある）。 @param {string|null} id @param {string|null} version @param {string} text @returns {Sent} */
  function record(id, version, text) { const s = { id, sum: md5(text), version, at: o.now() }; looked.delete(s.id); change([s], []); return s; }
  /** 送って、結果が分かった（または、送られなかった）控えを消す。書けたか分からないなら残す。 @param {Sent} mark @param {any} r */
  const undo = (mark, r) => { if (!WRITTEN.has(r.status) && r.status !== 'unknown' && r.status !== 'error') change([], [mark]); };
  /** 確かめが済んだ。もう届くことのない古い控えも消す。 @param {string|null} id @param {Sent|null|undefined} mark */
  const forget = (id, mark) => change([], sends.filter(s => s.id === id && ((mark && s.sum === mark.sum && s.at === mark.at) || s.at + WINDOW_MS <= o.now())));
  /** 控えの土台の版を、確かめ済みの版まで進める。 @param {string} id @param {string} version */
  function rebase(id, version) { const old = sends.filter(s => s.id === id && s.version !== version); change(old.map(s => ({ ...s, version })), old); }
  const sums = (/** @type {string|null} */ id) => { const list = sends.filter(s => s.id === id).map(s => s.sum); return list.length ? { mine: list } : {}; };
  /** 上書きする。送る前に控えを残し、送られなかったと分かったら戻す。 @param {CloudLink} target @param {string} text @param {SyncStatus['conflict']} [before] @returns {Promise<{r: any, job: any}>} */
  async function put(target, text, before = null) {
    const known = sums(target.id), mark = record(target.id, target.version, text);
    const r = await o.storage.overwrite({ id: target.id, projectId: o.projectId, version: target.version, text, ...known, ...gapOf(target.id) });
    undo(mark, r);
    return { r, job: { text, create: null, target, conflict: before, mark } };
  }

  /** @param {CloudLink} l */
  function setLink(l) {
    rebase(l.id, l.checkFrom || l.version);
    if (late && late.id === l.id) { late.version = l.version; if (late.at > o.now()) l = { ...l, recheckAt: late.at }; }
    link = l; tell(o.onLink, { ...l });
  }
  /** 上書きしてしまったお知らせを足す。 @param {any} r */
  function addNotice(r) { if (r.copies || r.missing || r.gone) notice = { copies: (notice ? notice.copies : 0) + (r.copies || 0), missing: (notice ? notice.missing : 0) + (r.missing || 0), ...(r.gone || (notice && notice.gone) ? { gone: true } : {}) }; }
  /** まだ確かめられていない範囲の始まり。 @param {CloudLink|null} target @param {boolean} unverified */
  const gap = (target, unverified) => (unverified && target ? { checkFrom: target.checkFrom || target.version } : {});
  /** @param {string} id */
  function gapOf(id) {
    if (link && link.id === id) return link.checkFrom ? { checkFrom: link.checkFrom } : {};
    const s = unread.has(id) && sends.find(x => x.id === id); return s ? { checkFrom: s.version } : {};
  }
  /** 今の版は別の端末のもの。その前に自分の書き込みが届いていたか・確かめられなかったかを片付ける。 @param {string} id @param {any} r */
  function passed(id, r) {
    addNotice(r);
    if (r.unverified) { unread.add(id); verified = false; if (link && link.id === id && !link.checkFrom) setLink({ ...link, checkFrom: link.version }); return; }
    unread.delete(id);
    if (!r.version) return;
    if (link && link.id === id) setLink({ projectId: o.projectId, id, version: r.version, fingerprint: null }); else rebase(id, r.version);
    if (late && late.id === id) late.version = r.version;
  }
  /** @param {any} r 書けた結果 @param {string} text @param {CloudLink|null} target @param {Sent|null} [mark] */
  function adopt(r, text, target, mark) {
    setLink({ projectId: o.projectId, id: r.id, version: r.version, fingerprint: md5(text), ...gap(target, isOpen(r)) });
    addNotice(r); change([], sends.filter(s => s.id === null));
    if (!isOpen(r)) { unread.delete(r.id); forget(r.id, mark); }
    if (pending && pending.text === text) { lastSent = pending; pending = null; } else lastSent = null;
    verified = !isOpen(r); sentAt = o.now(); retries = 0; conflict = null; uncertain = null;
    set(pending ? 'waiting' : 'sent');
  }
  /** @param {number} ms @param {number} [tries] */
  function watchLate(ms, tries = 0) {
    if (lateTimer !== null) o.clearTimeout(lateTimer);
    lateTimer = o.setTimeout(() => {
      lateTimer = null;
      if (inflight || !enabled || !o.auth.hasGrant()) return watchLate(delay, tries);
      void run(async () => {
        const s = await checkLate();
        if (RETRY_CONFIRM.has(s) && tries < MAX_RETRIES) return watchLate(RETRY_BASE_MS * 2 ** tries, tries + 1);
        if (!['landed', 'other', 'clear'].includes(s)) verified = false; // 見直せなかった
        if (late) {
          const id = late.id, seen = !unread.has(id) && !gapOf(id).checkFrom && ['landed', 'other', 'clear'].includes(s);
          if (seen) forget(id, null);
          if (!seen || !sends.some(x => x.id === id)) looked.add(id); // まだ届くかもしれない控えが残っていれば、もう 1 回見直す
        }
        late = null; nextLate();
      });
    }, ms);
  }
  /** 前に開いていたときの控えが残っていれば、その書き込みが届いていないかを見直す予定を入れる。 */
  function nextLate() {
    if (late || stopped) return;
    const s = sends.find(x => link && x.id === link.id && !looked.has(x.id)) || sends.find(x => x.id !== null && !looked.has(x.id));
    if (!s || s.id === null) return;
    const own = link && link.id === s.id ? link : null, last = Math.max(...sends.filter(x => x.id === s.id).map(x => x.at + WINDOW_MS));
    late = { id: s.id, version: own ? own.version : /** @type {string} */ (s.version), at: last, text: '' };
    watchLate(Math.min(WINDOW_MS, Math.max(delay, last - o.now())));
  }
  /** 遅れて届いたかを、読んで確かめる。届いていれば、上書きされた別の端末の保存を残し、今の内容を送り直す。 @returns {Promise<string>} landed / other（今は送っていないファイルに届いていた） / clear / 失敗の種類 */
  async function checkLate() {
    if (!late) return 'clear';
    const { id, version, text } = late, r = await o.storage.overwrite({ id, projectId: o.projectId, version, text, confirmOnly: true, ...sums(id), ...gapOf(id) });
    if (r.status === 'conflict') {
      passed(id, r);
      // 自分の古い上書きが、送れたはずの内容の上に届き、その上に別の端末が保存していた。今の内容はもうクラウドに無いので、選んでもらう
      if (r.version && link && link.id === id) { if (!pending) pending = lastSent; setConflict('changed', [{ id }]); }
    }
    if (r.status === 'not-written' || r.status === 'conflict' || r.status === 'not-found') return 'clear';
    if (r.status !== 'earlier-landed' && !WRITTEN.has(r.status)) return r.status;
    late.version = r.version;
    if (!link || link.id !== id) { addNotice(r); if (isOpen(r)) unread.add(id); else { unread.delete(id); rebase(id, r.version); } return 'other'; }
    if (!pending) pending = lastSent;
    if (pending) { conflict = null; settle({ ...r, status: 'earlier-landed', unverified: isOpen(r) }, { text, create: null, target: link, conflict: null }); }
    else { addNotice(r); setConflict('changed', [{ id }]); } // 今の内容を知らないので、選んでもらう
    return 'landed';
  }
  /** @param {ConflictReason} why @param {any[]} entries */
  function setConflict(why, entries) { clear(); conflict = { reason: why, entries: entries.map(e => ({ id: e.id, modifiedAt: e.modifiedAt || null, bytes: e.bytes === undefined ? null : e.bytes })) }; }

  /**
   * 書き込みの結果を片付ける。
   * @param {any} r @param {{text: string, create: any|null, target: CloudLink|null, conflict: SyncStatus['conflict'], mark?: Sent|null}} job
   */
  function settle(r, job) {
    if (WRITTEN.has(r.status)) return adopt(r, job.text, job.target, job.mark);
    if (r.status === 'earlier-landed') {
      // 前に送ったものが、あとから届いていた。その版を土台にして、今の編集を送る
      setLink({ projectId: o.projectId, id: r.id, version: r.version, fingerprint: null, ...gap(job.target, isOpen(r)) }); addNotice(r);
      if (isOpen(r)) verified = false; else forget(r.id, null);
      set('waiting'); again = true; return;
    }
    if (r.status === 'conflict') { if (job.target) passed(job.target.id, r); return setConflict('changed', job.target ? [{ id: job.target.id }] : []); }
    if (r.status === 'not-found') return setConflict('missing', []);
    if (r.status === 'unknown') { uncertain = job; conflict = null; set('unknown', 'unknown'); retryLater(); return; }
    if (r.status === 'login-required') { hadGrant = false; set('waiting'); return; }
    if (RETRY.has(r.status) && retryLater()) return set('waiting');
    set('failed', r.status);
  }

  /** @param {NonNullable<typeof uncertain>} u */
  function expectLate(u) {
    if (!u.target) return; // 新しいファイルなら、遅れて届いても何も上書きしない
    late = { id: u.target.id, version: u.target.version, at: o.now() + LATE_CHECK_MS, text: u.text }; watchLate(LATE_CHECK_MS);
  }

  /** 結果の分からない書き込みが届いているかを、読んで確かめる。 @param {boolean} explicit @returns {Promise<boolean>} 続けて送ってよいか */
  async function confirm(explicit) {
    const u = /** @type {NonNullable<typeof uncertain>} */ (uncertain);
    const r = u.target ? await o.storage.overwrite({ id: u.target.id, projectId: o.projectId, version: u.target.version, text: u.text, confirmOnly: true, ...sums(u.target.id), ...gapOf(u.target.id) })
      : await o.storage.create({ ...u.create, text: u.text, confirmOnly: true });
    if (WRITTEN.has(r.status)) { adopt(r, u.text, u.target, u.mark); return true; }
    if (r.status === 'not-written') {
      uncertain = null; retries = 0; expectLate(u);
      if (u.conflict) { conflict = u.conflict; return false; } // ぶつかりの選択の途中だった。選び直してもらう
      if (explicit || (pending && pending.text !== u.text)) return true;
      set('failed', 'not-written'); return false; // 同じものを自動では送り直さない
    }
    if (r.status === 'conflict' || r.status === 'not-found' || r.status === 'earlier-landed') { uncertain = null; expectLate(u); settle(r, u); return false; }
    if (r.status === 'login-required') { hadGrant = false; return false; }
    set('unknown', r.status); // 確かめられない。uncertain は残す
    if (RETRY_CONFIRM.has(r.status)) retryLater();
    return false;
  }

  /** 1 回分。 @param {boolean} explicit */
  async function step(explicit) {
    if (uncertain && !(await confirm(explicit))) return;
    if (!pending || !canSend()) return;
    const { text, name } = pending;
    if (link) {
      const { r, job } = await put(link, text);
      return settle(r, job);
    }
    const create = { projectId: o.projectId, name }, job = { text, create, target: null, conflict: null }, sum = md5(text);
    if (sends.some(s => s.id === null && s.sum === sum)) { // 前に開いていたとき、同じ中身を新しく送って、返事を知らないまま閉じた
      const r = await o.storage.create({ ...create, text, confirmOnly: true, ...sums(null) });
      if (r.status !== 'not-written') return settle(r.status === 'unknown' ? { status: 'error' } : r, job);
    }
    const l = await o.storage.list({ projectId: o.projectId });
    if (l.status !== 'ok') return settle({ status: l.status === 'unknown' ? 'error' : l.status }, job);
    const mains = l.entries.filter((/** @type {any} */ e) => !e.copy);
    if (mains.length > 0) return setConflict(mains.length > 1 ? 'duplicate' : 'exists', mains);
    if (!l.complete) return set('failed', 'list-incomplete');
    if (!canSend()) return;
    const mark = record(null, null, text), r = await o.storage.create({ ...create, text });
    undo(mark, r);
    settle(r, job);
  }

  /** 同時に 1 つだけ動かす。 @template T @param {() => Promise<T>} f @returns {Promise<T|{status: string}>} */
  function run(f) {
    sending = true; again = false; againExplicit = false; emit();
    const p = (async () => {
      /** @type {T|{status: string}} */ let r;
      try { r = await f(); } catch (_) { set('failed', 'error'); r = { status: 'error' }; }
      sending = false; inflight = null; nextLate();
      const next = again, exp = againExplicit; again = false; againExplicit = false;
      if (canSend() && next && (pending || uncertain) && (exp || !timerIsRetry)) void pump(exp); // やり直しを待つ間隔は縮めない
      else {
        if (canSend() && pending && !uncertain && timer === null && phase !== 'failed') schedule(delay, false);
        emit();
      }
      return r;
    })();
    inflight = p;
    return p;
  }
  /** @param {boolean} explicit @returns {Promise<any>} */
  function pump(explicit) {
    if (inflight) { again = true; againExplicit = againExplicit || explicit; return inflight; }
    if (!canSend() || (!pending && !uncertain)) { emit(); return Promise.resolve(); }
    clear();
    return run(() => step(explicit));
  }

  /** @param {string|undefined} entryId @returns {string|null} 選ばれたクラウドのファイル */
  function chosen(entryId) {
    const ids = conflict ? conflict.entries.map(e => e.id) : [];
    return entryId === undefined ? (ids.length === 1 ? ids[0] : null) : ids.includes(entryId) ? entryId : null;
  }
  /** 別の新しいファイルとして送る。 @param {'this-device'|null} copyOf */
  async function sendAsNew(copyOf) {
    const { text, name } = /** @type {{text: string, name: string}} */ (pending), before = conflict;
    const create = { projectId: o.projectId, name, ...(copyOf ? { copyOf } : {}) };
    const r = await o.storage.create({ ...create, text });
    if (WRITTEN.has(r.status) || r.status === 'unknown') settle(r, { text, create, target: null, conflict: before });
    return { status: r.status };
  }
  /** この端末の内容を残す: クラウドの内容を別のファイルに残してから、上書きする。 @param {string} id */
  async function keepMine(id) {
    const { text, name } = /** @type {{text: string, name: string}} */ (pending), before = conflict;
    const cloud = await o.storage.load({ id });
    if (cloud.status === 'not-found') { setConflict('missing', []); return { status: 'not-found' }; }
    if (cloud.status !== 'ok') return { status: cloud.status };
    if (cloud.text !== text) {
      const b = await o.storage.create({ projectId: o.projectId, name, text: cloud.text, copyOf: 'other-device' });
      if (!WRITTEN.has(b.status)) return { status: b.status === 'login-required' ? b.status : 'backup-failed' }; // 残せたと分かるまで、上書きしない
      if (stopped || !enabled) return { status: 'stopped' };
    }
    const target = { projectId: o.projectId, id, version: cloud.version || '', fingerprint: null, ...gapOf(id) };
    const { r, job } = await put(target, text, before);
    if (WRITTEN.has(r.status) || ['unknown', 'conflict', 'not-found'].includes(r.status)) settle(r, job);
    return { status: r.status };
  }

  if (link && link.recheckAt !== undefined && link.recheckAt > o.now()) {
    late = { id: link.id, version: link.version, at: link.recheckAt, text: '' }; watchLate(link.recheckAt - o.now());
  }
  if (sends.some(s => s.id !== null)) {
    if (lateTimer !== null) o.clearTimeout(lateTimer);
    late = null; nextLate();
  }

  return {
    status,
    /** 今の link（無ければ null）。 */
    link: () => link && { ...link },
    /** 端末内の保存が終わった。text は編集データの文字列（edit-project/…）。 @param {{projectId: string, name: string, text: string}} i */
    localSaved(i) {
      if (stopped || i.projectId !== o.projectId) return;
      if (!pending && !uncertain && !conflict && link && link.fingerprint !== null && link.fingerprint === md5(i.text)) { lastSent = { text: i.text, name: i.name }; return; } // もう同じものがある
      if (pending && pending.text === i.text) { pending = { text: i.text, name: i.name }; return; }
      pending = { text: i.text, name: i.name };
      if (!uncertain) set('waiting');
      if (canSend() && !timerIsRetry) schedule(delay, false); // やり直しを待っている間は、その間隔を縮めない
      emit();
    },
    /** 利用者がオン・オフした。オフにしても、送っている途中のものは終わるまで続く。 @param {boolean} on */
    setEnabled(on) {
      if (stopped || enabled === on) return;
      enabled = on;
      if (!on) clear(); else if (canSend() && (pending || uncertain)) { void pump(true); return; }
      emit();
    },
    /** 許可が付いた・無くなった（ログインの窓口の onChange から呼ぶ）。 */
    authChanged() {
      if (stopped) return;
      const has = o.auth.hasGrant(), came = has && !hadGrant;
      hadGrant = has;
      if (!has) clear();
      if (came && canSend() && (pending || uncertain)) { retries = 0; void pump(true); return; }
      emit();
    },
    /** 待たずに送る・失敗のあとにもう一度送る（利用者が押したとき・ネットにつながったとき）。 */
    syncNow: () => { retries = 0; return pump(true).then(() => undefined); },
    /**
     * ぶつかったときの選択。失敗したら 'conflict' のまま、理由を status で返す（選び直せる）。
     * keep-mine: クラウドの内容を別のファイルに残してから、この端末の内容で上書きする。
     * open-cloud: クラウドの内容を返すだけ（text・doc・link）。この係は止まったまま。端末側を入れ替えたら、この係を捨て、返した link で新しく作る。
     * keep-both: この端末の内容を新しいファイルにし、以後はそちらへ送る。
     * status が 'late-write-landed' のとき: この端末の古い上書きが遅れて届き、別の端末の保存を上書きしていた。その保存は別のファイルに残し（notice）、
     *   今の内容を送り直しているので、もう選ばなくてよい。
     * @param {'keep-mine'|'open-cloud'|'keep-both'} choice @param {{entryId?: string}} [p] entryId: duplicate のとき、どのファイルか
     * @returns {Promise<{status: string, text?: string, doc?: any, link?: CloudLink}>}
     */
    async resolve(choice, p = {}) {
      if (!conflict || stopped || !enabled) return { status: 'no-conflict' };
      if (inflight) return { status: 'busy' };
      if (!o.auth.hasGrant()) return { status: 'login-required' };
      const missing = conflict.reason === 'missing', id = chosen(p.entryId);
      if (late) {
        // 選ぶ前に、クラウドの今の内容が「遅れて届いた自分の古い上書き」でないかを確かめる
        const s = await run(checkLate);
        if (s === 'landed') return { status: 'late-write-landed' };
        if (s !== 'clear' && s !== 'other') return typeof s === 'string' ? { status: s } : s;
        if (!conflict) return { status: 'no-conflict' };
      }
      if (choice === 'open-cloud') {
        if (id === null) return { status: missing ? 'not-found' : 'choose-entry' };
        return run(async () => {
          const r = await o.storage.load({ id });
          if (r.status !== 'ok') return { status: r.status, ...(r.reason ? { reason: r.reason } : {}) };
          return r.version ? { status: 'ok', text: r.text, doc: r.doc, link: { projectId: o.projectId, id, version: r.version, fingerprint: md5(r.text), ...gapOf(id), ...(late && late.id === id ? { recheckAt: late.at } : {}) } } : { status: 'version-unknown' };
        });
      }
      if (!pending) return { status: 'nothing-to-send' };
      if (choice === 'keep-both' || (choice === 'keep-mine' && missing)) return run(() => sendAsNew(missing ? null : 'this-device'));
      if (choice !== 'keep-mine') return { status: 'invalid-input' };
      return id === null ? { status: 'choose-entry' } : run(() => keepMine(id));
    },
    dismissNotice() { notice = null; emit(); },
    /** 編集を離れるとき: 残っている分を送り終えてから止まる（localSaved はもう呼ばないこと）。送れない・失敗したら、そこで止まる（unsent が残る）。 @returns {Promise<void>} */
    async finish() {
      for (let i = 0; i < 5 && canSend() && (pending || uncertain) && (i === 0 || (phase !== 'failed' && !timerIsRetry)); i++) { retries = 0; await pump(true); }
      await this.stop();
    },
    /** 以後は新しく送らず、状態も知らせない。送っている途中のものはそのまま終わり、書けていれば onLink だけは呼ぶ（最後に合わせた版を失わないため）。
     * @returns {Promise<void>} 送っている途中のものが終わったとき（同じ編集の係を作り直すのは、これを待ってから。お知らせは status().notice に残る） */
    stop() { stopped = true; clear(); if (lateTimer !== null) o.clearTimeout(lateTimer); lateTimer = null; return Promise.resolve(inflight).then(() => undefined); }
  };
}
