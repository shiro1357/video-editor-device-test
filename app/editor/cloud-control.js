// クラウド保存（VS-05、D-065）の係。DOM・localStorage・通信に直接は触らない（外から渡す）。編集画面と、app/cloud-store の部品（ログイン・保存先・同期の係）をつなぐ。
// 決まり:
// - 使い始めるまで、ログインの部品も保存先も作らない（外部への通信 0）。
// - 同期の係は、開いている編集（projectId）に 1 つ。編集が入れ替わるときは detach() で前の係を止めてから attach() で新しく作る。係は自分の projectId のファイルにしか書かない。
//   前の係が送っている途中のものは止められないので、同じ編集を開き直したときは、それが終わってから新しい係を作る（自分の保存とぶつからないように）。
// - 送るのは、端末内の保存が成功した編集だけ。編集データが同じなら、位置・拡大率が変わっても送らない。
// - 書き出し中・ネットが無い間は送らない。
// - 古い内容（ファイル・1 つ前の編集）を開いたときは、クラウドの新しい内容を黙って上書きしないよう、いったん「ぶつかり」として選んでもらう。
// - 端末の控え（どのファイルのどの版か）は、枠の中身と対にする（seen）。別のタブ・途中で閉じたときなどで合わなくなっていたら、同じく選んでもらう。
// - 許可は auth の中だけ。ここからは「あるか」だけを見る。
// - ログインできた・編集を開いた・画面に戻ったときは、ドライブに別の版が無いかを読むだけで調べる（VS-66-share）。見つけても知らせるだけで、入れ替えない。
import { destinationOf } from '../cloud-store/destinations.js';
import { checkRemote } from '../share/remote-check.js';
import { withLog } from './cloud-log.js';

/** つながらなかった送信を、もう一度試すまで（実験的な初期値）。 */
export const NET_RETRY_MS = 60000;
/** 渡した文字列の控えの数。 */
const STAMPS = 50;
/** 控えに残す、中身の印の数。 */
const SEEN = 20;
/** @param {string[]} a @param {string[]} b */
const union = (a, b) => [...a.filter(x => !b.includes(x)), ...b].slice(-SEEN);
const NET = new Set(['network', 'timeout']);

/**
 * @typedef {{projectId: string, project: any, savedAtMs: number, timelineUs: number, local: 'saved'|'saving'|'failed'|'conflict', how: string, name: string, fallback: string,
 *   handed: any, sync: any, muted: boolean, seen: string[], on: any, fresh: any, old: boolean, newer: boolean, stamps: Map<string, {savedAtMs: number, timelineUs: number, hash: string}>, conflicted: boolean}} Edit
 * @typedef {'off'|'no-id'|'logging-in'|'offline'|'preparing'|'script-failed'|'login'|'ready'|'held'|'local-saving'|'local-failed'|'conflict'|'waiting'|'sending'|'sent'|'saved'|'failed'|'unknown'|'nas'|'paused'} CloudKind
 * @typedef {{kind: CloudKind, unsent: boolean, reason: string|null, sentAt: number|null, verified: boolean, conflict: any, canList: boolean, granted: boolean, loginResult: string|null, left: boolean, linkId: string|null, projectId: string|null, localSaved: boolean, newer: boolean, enabled: boolean, canLogin: boolean}} CloudView
 */

/**
 * @param {{settings: any, log: any, createAuth: (clientId: string, onChange: () => void) => import('../cloud-store/google-auth.js').AuthProvider, createStorage: (auth: any) => any, createRemoved?: (auth: any) => any, createSync: (o: any) => any,
 *   buildText: (project: any, savedAtMs: number, timelineUs: number) => string|null, md5: (s: string) => string, isOnline: () => boolean,
 *   now: () => number, setTimeout: (f: () => void, ms: number) => any, clearTimeout: (t: any) => void, random: () => number, onChange: () => void, delayMs?: number}} o
 */
export function createCloudControl(o) {
  let enabled = o.settings.enabled(), online = o.isOnline(), holding = false;
  /** @type {any} */ let auth = null;
  /** @type {any} */ let storage = null;
  /** サイトから消した記録（cloud-store/removed.js） @type {any} */ let removed = null;
  /** ログインの部品 @type {'none'|'preparing'|'ready'|'failed'} */ let script = 'none';
  /** @type {object|null} */ let login = null;
  /** @type {string|null} */ let loginResult = null;
  /** @type {Edit|null} */ let cur = null;
  /** 止めたあとも、送っている途中の係 @type {Map<string, {edit: Edit, sync: any, done: Promise<void>}>} */ const draining = new Map();
  /** @type {any} */ let netTimer = null;
  /** 残りを送れないまま離れた編集 @type {{id: string, hash: string}|null} */ let left = null;
  const changed = () => o.onChange();
  const canGo = () => online && !holding;
  const hasGrant = () => !!auth && auth.hasGrant();
  /** この編集をドライブに送るか（保存先が NAS なら、どこにも送らない）。 @param {Edit} e */
  const toDrive = e => o.settings.destination(e.projectId) === 'drive' && o.settings.autoSync(e.projectId);
  /** 次に新しく始める編集の保存先 @type {string|null} */ let armed = null;

  // ---- 端末の控え ----
  /** いまの編集が、控えにある「最後に合わせた中身」と同じなら、その文字列。 @param {Edit} e */
  function sameText(e) {
    const r = o.settings.link(e.projectId);
    if (!r || !r.sent || !r.link.fingerprint) return null;
    const text = o.buildText(e.project, r.sent.savedAtMs, r.sent.timelineUs);
    return text !== null && o.md5(text) === r.link.fingerprint ? { text, sent: r.sent } : null;
  }
  /** 中身の印（書いた時刻・位置は含まない）。 @param {Edit} e @returns {string} */
  const hashOf = e => o.md5(JSON.stringify(e.project));
  /** 使ってよい link（この中身が、控えの版から続いているとき）。続いていなければ null にして、控えにも残す（係が一覧で見つけて、ぶつかりとして止まる）。 @param {Edit} e */
  function linkFor(e) {
    if (e.fresh) return e.fresh.link;
    const r = o.settings.link(e.projectId);
    if (!r) return null;
    if (sameText(e)) { e.old = false; const { ask, ...rest } = r; o.settings.setLink(e.projectId, { ...rest, seen: union(r.seen, [hashOf(e)]) }); return r.link; }
    if (!e.old && !r.ask && r.seen.includes(hashOf(e))) return r.link;
    e.old = true;
    if (!r.ask) o.settings.setLink(e.projectId, { ...r, ask: true });
    return null;
  }
  /** 編集が進んだ。端末に書く前に印を残す（書いた直後に閉じても、続きだと分かるように）。 @param {Edit} e */
  function mark(e) {
    const h = hashOf(e);
    if (e.seen.at(-1) === h) return;
    e.seen = union(e.seen, [h]);
    const r = e.fresh || !e.on ? null : o.settings.link(e.projectId);
    // ほかのタブが控えを進めていたら、この画面の中身はその続きではない
    if (r && !r.ask && r.link.id === e.on.id && r.link.version === e.on.version) o.settings.setLink(e.projectId, { ...r, seen: union(r.seen, [h]) });
  }
  /** ドライブから開いたものが端末に入ったので、控えを書く。 @param {Edit} e */
  function settleFresh(e) { if (e.fresh && e.local === 'saved') { const f = e.fresh; e.fresh = null; o.settings.setLink(e.projectId, { ...f, seen: e.seen }); } }
  /** 送った版を控える。 @param {Edit} e @param {any} l */
  function onLink(e, l) {
    if (e.muted) return;
    const sent = (l.fingerprint && e.stamps.get(l.fingerprint)) || null, prev = o.settings.link(e.projectId), now = cur && cur !== e && cur.projectId === e.projectId ? cur : null;
    // 開き直した画面が、この係の中身の続きか（古い内容として開いたのでなければ）
    const next = now && !now.old && (now.on || e.seen.includes(now.seen[0])) ? now : null;
    // 送った中身より前の状態は「続き」ではない（古いファイルを開いたのと見分ける）
    if (sent) e.seen = e.seen.slice(Math.max(0, e.seen.lastIndexOf(sent.hash)));
    e.fresh = null; e.on = l; e.old = false; e.newer = false;
    if (next) next.on = l;
    // 離れたあとに届いた結果で、「古い内容を開いた」という控えを消さない
    o.settings.setLink(e.projectId, { link: l, sent: sent && { savedAtMs: sent.savedAtMs, timelineUs: sent.timelineUs }, at: sent ? sent.savedAtMs : e.savedAtMs, seen: union(e.seen, next ? next.seen : []), ...(cur !== e && ((prev && prev.ask) || (now && now.old)) ? { ask: true } : {}) });
  }
  /** @param {any} n */
  function takeNotice(n) { if (n && (n.copies || n.missing || n.gone)) { o.settings.addNotice(n); o.log.notice(n); return true; } return false; }

  /** 新しいファイルを作る前に、サイトから消した記録を確かめる。消してあれば作らない（'removed'）。オンにし直した分は、記録を外して作る。 @param {any} base */
  function guarded(base) {
    const marks = removed;
    if (!marks) return base;
    return { ...base, create: async (/** @type {any} */ i) => {
      if (!i.confirmOnly && !i.copyOf) {
        const key = 'edit:' + i.projectId;
        try {
          if (o.settings.reviving(i.projectId)) await marks.clear(key);
          else if ((await marks.list()).has(key)) return { status: 'removed' };
        } catch (_) { return { status: 'network' }; }
      }
      const r = await base.create(i);
      if (o.settings.reviving(i.projectId) && r.status === 'saved') o.settings.setAutoSync(i.projectId, 'on');
      return r;
    } };
  }

  // ---- 同期の係 ----
  /** @param {Edit} e */
  function connect(e) {
    if (!toDrive(e)) return;
    const d = draining.get(e.projectId);
    if (d) { void d.done.then(() => { if (cur === e && !e.sync) { connect(e); changed(); } }); return; }
    if (!auth) return;
    const link = e.on = linkFor(e);
    e.sync = o.createSync({
      storage: guarded(storage), auth, projectId: e.projectId, link, enabled: canGo(), setTimeout: o.setTimeout, clearTimeout: o.clearTimeout, now: o.now, random: o.random, delayMs: o.delayMs,
      onStatus: (/** @type {any} */ s) => onStatus(e, s),
      onLink: (/** @type {any} */ l) => onLink(e, l),
      // 送る前の控え。返事を受け取る前に閉じても、開き直した係が自分の書き込みを見分けられるように
      sends: o.settings.sends(e.projectId), onSends: (/** @type {any} */ c) => o.settings.changeSends(e.projectId, c)
    });
    hand(e);
  }
  /** @param {Edit} e @param {any} s */
  function onStatus(e, s) {
    // 別の端末で消された編集は、送り直さずに、この端末の同期を切る
    if (s.state === 'failed' && s.reason === 'removed') { if (o.settings.autoSync(e.projectId)) { o.settings.setAutoSync(e.projectId, 'off'); o.settings.forgetLink(e.projectId); } release(e); changed(); return; }
    if (e.sync && s.notice && takeNotice(s.notice)) e.sync.dismissNotice(); // 読んだと押すまで、端末に残す（離れたあとの分は release() が受け取る）
    if (s.conflict && !e.conflicted) o.log.conflict();
    e.conflicted = !!s.conflict;
    if (cur !== e) return;
    if (netTimer !== null) { o.clearTimeout(netTimer); netTimer = null; }
    if (s.state === 'failed' && NET.has(s.reason)) netTimer = o.setTimeout(() => { netTimer = null; if (cur === e && canGo()) void e.sync.syncNow(); }, NET_RETRY_MS);
    changed();
  }
  /** 端末に保存できた編集を、係に渡す。 @param {Edit} e @param {boolean} [force] 同じ編集でも渡し直す */
  function hand(e, force = false) {
    if (!e.sync || !toDrive(e) || e.local !== 'saved' || (e.handed === e.project && !force)) return;
    const same = e.handed === null ? sameText(e) : null, sent = same ? same.sent : { savedAtMs: e.savedAtMs, timelineUs: e.timelineUs };
    const text = same ? same.text : o.buildText(e.project, sent.savedAtMs, sent.timelineUs);
    if (text === null) return;
    e.handed = e.project;
    e.stamps.set(o.md5(text), { ...sent, hash: hashOf(e) });
    if (e.stamps.size > STAMPS) e.stamps.delete(/** @type {string} */ (e.stamps.keys().next().value));
    e.sync.localSaved({ projectId: e.projectId, name: e.name, text });
  }
  /** 係を止める。 @param {Edit} e @param {boolean} [finish] 残りを送り終えてから止める */
  function release(e, finish = false) {
    if (netTimer !== null) { o.clearTimeout(netTimer); netTimer = null; }
    if (!e.sync) { if (finish && auth && toDrive(e) && e.handed !== e.project) left = { id: e.projectId, hash: hashOf(e) }; return; }
    const sync = e.sync; e.sync = null; e.handed = null;
    const entry = { edit: e, sync, done: /** @type {Promise<void>} */ (finish ? sync.finish() : sync.stop()).then(() => {
      if (draining.get(e.projectId) === entry) draining.delete(e.projectId);
      const s = sync.status(); takeNotice(s.notice);
      if (finish && enabled && (s.unsent || s.conflict) && !(cur && cur.projectId === e.projectId)) left = { id: e.projectId, hash: hashOf(e) };
      else if (left && left.id === e.projectId && left.hash === hashOf(e) && !s.unsent && !s.conflict) left = null; // 待っていた送信で、同じ中身が届いた
      changed();
    }) };
    draining.set(e.projectId, entry);
  }
  /** 外から見た止まり方をそろえる: 送ってよいかが変わった。 */
  function gate() { for (const d of draining.values()) d.sync.setEnabled(canGo()); if (cur && cur.sync) cur.sync.setEnabled(canGo()); }

  // ---- ドライブの方が新しくないか ----
  let checks = 0;
  async function checkNewer() {
    const e = cur, link = e && e.on;
    // 控えの無い編集は、比べる相手が無い。送っていない直しがある編集は、送るときに「ぶつかり」になる
    if (!e || !link || !toDrive(e) || e.fresh || !storage || !canGo() || !hasGrant()) return;
    const run = ++checks, r = await checkRemote({ storage, projectId: e.projectId, link });
    const s = e.sync && e.sync.status();
    // 調べている間に、送り終えた・送り始めた・編集が替わったなら、この結果は使わない
    if (run !== checks || cur !== e || e.on !== link || r.status !== 'ok' || (s && (s.unsent || s.conflict))) return;
    const newer = r.state === 'changed';
    if (e.newer !== newer) { e.newer = newer; changed(); }
  }

  // ---- ログインの部品 ----
  function boot() {
    const id = o.settings.clientId();
    if (!enabled || !id || auth) return;
    const a = auth = o.createAuth(id, () => { if (auth !== a) return; if (cur && cur.sync) cur.sync.authChanged(); changed(); });
    storage = withLog(o.createStorage(auth), o.log, o.now);
    removed = o.createRemoved ? o.createRemoved(auth) : null;
    script = 'none';
    if (cur) connect(cur);
    void prepare();
  }
  function shutDown() {
    for (const d of draining.values()) d.sync.stop();
    if (cur) release(cur);
    const a = auth; auth = null; storage = null; removed = null; script = 'none'; login = null; loginResult = null; left = null;
    if (a) a.logout();
  }
  async function prepare() {
    const a = auth;
    if (!a || !online || script === 'ready' || script === 'preparing') return;
    script = 'preparing'; changed();
    const t0 = o.now(), r = await a.prepare();
    o.log.op('script', r.status, o.now() - t0);
    if (auth !== a) return;
    script = r.status === 'ok' ? 'ready' : 'failed'; changed();
  }

  /** @returns {CloudView} */
  function view() {
    const e = cur, s = e && e.sync ? e.sync.status() : null;
    const localSaved = !!e && e.local === 'saved', nas = !!e && !toDrive(e), paused = !!e && !o.settings.autoSync(e.projectId) && o.settings.destination(e.projectId) === 'drive';
    const unsent = enabled && !!e && (!localSaved || !s || e.handed !== e.project || s.unsent || !!s.conflict);
    const base = { unsent, reason: s ? s.reason : null, sentAt: s ? s.sentAt : null, verified: !s || s.sentAt === null || s.verified, conflict: s ? s.conflict : null, canList: hasGrant() && online && !holding, granted: hasGrant(), loginResult, left: left !== null, linkId: e && e.sync && e.sync.link() ? e.sync.link().id : null, projectId: e ? e.projectId : null, localSaved, newer: enabled && !!e && e.newer && !(s && s.conflict), enabled, canLogin: enabled && !!auth && online && !hasGrant() && script === 'ready' };
    if (nas) Object.assign(base, { unsent: false, conflict: null, linkId: null, newer: false });
    /** @returns {CloudKind} */
    const kind = () => {
      if (nas) return login ? 'logging-in' : paused ? 'paused' : 'nas';
      if (!enabled) return 'off';
      if (!auth) return 'no-id';
      if (login) return 'logging-in';
      if (!online) return 'offline';
      if (!hasGrant()) return script === 'ready' ? 'login' : script === 'failed' ? 'script-failed' : 'preparing';
      if (holding) return 'held';
      if (!e) return 'ready';
      if (s && s.conflict) return 'conflict';
      if (e.local === 'failed' || e.local === 'conflict') return 'local-failed';
      if (e.local === 'saving' || e.handed !== e.project) return s ? 'local-saving' : 'sending';
      if (!s) return 'sending'; // 前の係の送信が終わるのを待っている
      return s.state === 'idle' ? 'saved' : s.state === 'off' || s.state === 'login-required' ? 'waiting' : s.state;
    };
    return { kind: kind(), ...base };
  }

  return {
    view,
    /** 直前のログインの結果（ok・まだなら null）。 */
    loginResult: () => loginResult,
    hasClientId: () => o.settings.clientId() !== null,
    /** 素材の置き場（drive-media-panel.js）に貸すログインの窓口。使っていなければ null。 */
    mediaAuth: () => auth,
    /** 使っていたら、部品を用意する（ページを開いたとき）。 */
    start: boot,
    /** 開いている編集の保存先（開いていなければ null）。 */
    destination: () => (cur ? o.settings.destination(cur.projectId) : null),
    /** 開いている編集の保存先を変える。NAS にすると、ドライブへの送信を止める（ドライブのファイルはそのまま）。 @param {string} id */
    setDestination(id) {
      const e = cur;
      if (!e || o.settings.destination(e.projectId) === destinationOf(id).id) return;
      o.settings.setDestination(e.projectId, id);
      e.newer = false;
      if (toDrive(e)) { connect(e); void checkNewer(); } else { release(e); if (left && left.id === e.projectId) left = null; }
      changed();
    },
    /** 次に新しく始める編集の保存先を決めておく（null は決めない）。 @param {string|null} id */
    armNew(id) { armed = id; },
    /** 新しい編集を始める直前に呼ぶ（開く前に決まっていないと、ドライブに送ってしまう）。 @param {string} projectId */
    startingNew(projectId) { if (armed !== null) o.settings.setDestination(projectId, armed); },
    /** 写しは、元の編集と同じ保存先。 @param {string} from @param {string} to */
    copyDestination(from, to) { o.settings.setDestination(to, o.settings.destination(from)); },
    /** 使い始める。 */
    enable() { enabled = true; o.settings.setEnabled(true); boot(); changed(); },
    disable() { enabled = false; o.settings.setEnabled(false); shutDown(); changed(); },
    /** @param {unknown} raw */
    setClientId(raw) { const old = o.settings.clientId(), c = o.settings.setClientId(raw); if (c.ok) { if (auth && old !== c.id) shutDown(); boot(); } changed(); return c; },
    forgetClientId() { o.settings.forgetClientId(); shutDown(); changed(); },
    prepare,
    /** 押したその場で窓を開く（この関数の中で、auth.login() の前に await を入れない）。 @returns {Promise<string>} 結果の名前 */
    login() {
      const a = auth;
      if (!a) return Promise.resolve('not-ready');
      const t0 = o.now(), waiting = a.login(), me = login = {};
      loginResult = null;
      changed();
      return waiting.then((/** @type {{status: string}} */ r) => {
        o.log.op('login', r.status, o.now() - t0);
        if (login === me) { login = null; loginResult = r.status === 'ok' ? null : r.status; changed(); }
        if (r.status === 'ok') void checkNewer();
        return r.status;
      });
    },
    /** 窓を待つのをやめる。 */
    cancelLogin() { if (auth && login) auth.logout(); },

    /**
     * 編集を開いた（端末の枠に入った、または入れようとしている）。前の編集は detach() してあること。
     * @param {{projectId: string, project: any, savedAt: string|null, saved: boolean, timelineUs: number, how: string, cloud?: {link: any, sent: any}|null}} i cloud: ドライブから開いたとき
     */
    attach(i) {
      if (cur) release(cur); // detach() を忘れても、係を 2 つ動かさない
      if (i.cloud) o.settings.setDestination(i.projectId, 'drive'); // ドライブから開いたものは、ドライブに保存する
      const savedAtMs = i.savedAt === null ? o.now() : Date.parse(i.savedAt);
      const e = cur = /** @type {Edit} */ ({ projectId: i.projectId, project: i.project, savedAtMs, timelineUs: i.timelineUs, local: i.saved ? 'saved' : 'failed', how: i.how === 'cloud' && !i.cloud ? 'file' : i.how, fallback: cloudName(new Date(o.now())), name: '', handed: null, sync: null, muted: false, seen: [], on: null, fresh: null, old: false, newer: false, stamps: new Map(), conflicted: false });
      e.name = nameOf(i.project, e.fallback);
      if (i.cloud) { const d = draining.get(i.projectId); if (d) d.edit.muted = true; e.fresh = { ...i.cloud, at: o.now() }; }
      if (left && left.id === e.projectId) left = null;
      e.seen = [hashOf(e)]; settleFresh(e); // 控えを進めるのは、端末に入ってから
      // 前の係の送信を待つ間に閉じても残るよう、古い内容を開いたことはすぐ控える（使っていない間も）
      const r = o.settings.link(e.projectId);
      e.old = e.how === 'file' || (e.how === 'previous' && (!r || e.savedAtMs < r.at)); // 控えが無い（初めての送信の途中かもしれない）ときも、古いものとして扱う
      e.on = linkFor(e);
      connect(e); changed();
      void checkNewer();
    },
    /** 編集を離れる。別の編集へ移るときは、まだ送っていない分を送り終えてから止める（同じ編集を開き直すときは、開こうとしている版を変えないよう送らない）。 @param {string|null} next */
    detach(next) {
      const e = cur; cur = null;
      if (!e) return;
      release(e, next !== e.projectId); changed();
    },
    /** 端末内の保存の様子。 @param {{project: any, state: string, savedAt: string|null, timelineUs: number}} i */
    local(i) {
      if (!cur) return;
      cur.project = i.project;
      cur.name = nameOf(i.project, cur.fallback);
      cur.local = i.state === 'saved' ? 'saved' : i.state === 'failed' ? 'failed' : i.state === 'conflict' ? 'conflict' : 'saving';
      if (cur.local !== 'conflict') mark(cur);
      settleFresh(cur);
      if (cur.local === 'saved') { if (i.savedAt !== null) cur.savedAtMs = Date.parse(i.savedAt); cur.timelineUs = i.timelineUs; hand(cur); }
      changed();
    },
    /** 書き出しの間は送らない。 @param {boolean} on */
    hold(on) { holding = on; gate(); changed(); },
    setOnline(/** @type {boolean} */ on) { if (online === on) return; online = on; gate(); if (on) void prepare(); changed(); },
    /** 画面に戻った。つながらずに止まっていたら、もう一度。 */
    resume() { void checkNewer(); const s = cur && cur.sync && canGo() ? cur.sync.status() : null; if (s && (s.state === 'failed' || s.state === 'unknown') && NET.has(s.reason)) void cur?.sync.syncNow(); },
    retry() { if (script === 'failed' && !hasGrant()) return prepare(); return cur && cur.sync ? cur.sync.syncNow() : Promise.resolve(); },

    /** @returns {Promise<{status: string, entries?: any[], complete?: boolean}>} */
    list: () => (storage ? storage.list({}) : Promise.resolve({ status: 'login-required' })),
    /** ファイル 1 つを読む。 @param {string} id @returns {Promise<{status: string, text?: string, cloud?: any}>} */
    async load(id) {
      if (!storage) return { status: 'login-required' };
      const r = await storage.load({ id });
      return r.status === 'ok' ? { status: 'ok', text: r.text, cloud: r.version && r.doc.project.projectId === r.projectId ? cloudInfo({ projectId: r.projectId, id, version: r.version, fingerprint: o.md5(r.text) }, r.doc) : null } : { status: r.status };
    },
    /** ぶつかりの選択。open-cloud は中身を返すだけ（開くのは呼び出し側）。 @param {'keep-mine'|'open-cloud'|'keep-both'} choice @param {string} [entryId] @returns {Promise<{status: string, text?: string, cloud?: any}>} */
    async resolve(choice, entryId) {
      const e = cur;
      if (!e || !e.sync) return { status: 'no-conflict' };
      if (choice !== 'open-cloud') {
        if (e.local !== 'saved') return { status: 'local-unsaved' };
        hand(e, !e.sync.status().unsent);
      }
      const r = await e.sync.resolve(choice, entryId === undefined ? {} : { entryId });
      o.log.choice(choice, r.status);
      changed();
      return r.status === 'ok' && r.link ? { status: 'ok', text: r.text, cloud: cloudInfo(r.link, r.doc) } : { status: r.status };
    },
    /** 編集の一覧をそろえる係（share/home-sync.js）に貸すもの。ログインしていない・書き出し中・通信できないときは null。 */
    homeParts: () => (storage && hasGrant() && canGo() ? { storage: guarded(storage), settings: o.settings, removed } : null),
    autoSync: (/** @type {string} */ projectId) => o.settings.autoSync(projectId),
    /** プロジェクトの「ドライブに自動で同期」を切り替える。オンにし直すと、サイトから消した記録があっても送り直す。 @param {string} projectId @param {boolean} on */
    async setAutoSync(projectId, on) {
      if (o.settings.autoSync(projectId) === on) return;
      const e = cur && cur.projectId === projectId ? cur : null;
      // 'revive': ログイン前に入れ直した分は、次にドライブとそろえるときに記録を外して送る
      o.settings.setAutoSync(projectId, on ? 'revive' : 'off');
      if (!on) { if (e) { e.newer = false; release(e); if (left && left.id === projectId) left = null; } changed(); return; }
      if (removed && storage && hasGrant()) {
        try {
          if ((await removed.list()).has('edit:' + projectId)) { o.settings.forgetLink(projectId); await removed.clear('edit:' + projectId); }
          o.settings.setAutoSync(projectId, 'on');
        } catch (_) { /* 読めなければ 'revive' のまま */ }
      }
      if (e && cur === e) { connect(e); void checkNewer(); }
      changed();
    },
    /** ドライブとそろえて合わせる相手が決まったあと: 開いている編集の係を作り直す。 @param {string} projectId */
    relink(projectId) {
      const e = cur && cur.projectId === projectId ? cur : null;
      if (!e || !e.sync || e.sync.link() || !o.settings.link(projectId)) return;
      release(e); connect(e); changed();
    },
    /** ドライブの編集データを消したあと: この端末の同期を切り、合わせていたファイルを忘れる。 @param {string} projectId */
    droppedRemote(projectId) {
      o.settings.setAutoSync(projectId, 'off'); o.settings.forgetLink(projectId);
      if (cur && cur.projectId === projectId) { release(cur); cur.newer = false; }
      changed();
    },
    notice: () => o.settings.notice(),
    readNotice() { o.settings.clearNotice(); changed(); }
  };

  /** ドライブから開いたときの控え。 @param {any} link @param {any} doc */
  function cloudInfo(link, doc) { return { link, sent: { savedAtMs: Date.parse(doc.savedAt), timelineUs: doc.position ? doc.position.timelineUs : 0 } }; }
}

/** 新しく作るドライブのファイルの名前: 編集の名前。名前を付けていない（初期の「編集」）ものは、区別できるように時刻の名前。今あるファイルの名前は変えない。 @param {any} project @param {string} fallback */
const nameOf = (project, fallback) => (typeof project.name === 'string' && project.name !== '' && project.name !== '編集' ? project.name : fallback);

/** ドライブでのファイルの名前（この端末の時刻）。 @param {Date} d */
export function cloudName(d) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return '編集 ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + '.' + p(d.getMinutes());
}
