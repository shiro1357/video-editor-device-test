// 記録（JSON）。許可リスト方式: 決めた項目の、決めた形の値だけを写す。それ以外は捨てる。DOM を使わない。
// 許可（トークン）・クライアント ID・メール・名前・ファイルやフォルダーの ID と名前・URL・送った中身・SHA-256 は、入れる場所が無い。
import { DEVICES, PAGE_VERSION, REPORT_FORMAT } from './constants.js';
import { LOGIN_TEXT, PREPARE_TEXT, RESULT_TEXT } from './classify.js';

const oneOf = (/** @type {string[]} */ ...list) => (/** @type {any} */ v) => (list.includes(v) ? v : undefined);
const num = (/** @type {any} */ v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const bool = (/** @type {any} */ v) => (typeof v === 'boolean' ? v : undefined);
const result = oneOf(...Object.keys(RESULT_TEXT));
const MODE = oneOf('standalone', 'browser');
const STEP = { name: oneOf('find-folder', 'create-folder', 'create-file', 'list', 'metadata', 'content', 'overwrite', 'verify', 'trash'), result, http: num, ms: num, bytes: num, etagReadable: bool };
const steps = (/** @type {any} */ v) => (Array.isArray(v) ? v.slice(0, 200).map(s => pick(s, STEP)) : undefined);
export const CSP_HOSTS = ['accounts.google.com', 'www.googleapis.com', 'apis.google.com', 'www.gstatic.com', 'ssl.gstatic.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'lh3.googleusercontent.com', 'www.googleusercontent.com', 'inline', 'eval', 'other'];

const COMMON = { type: oneOf('open', 'prepare', 'login', 'logout', 'op', 'csp'), atSec: num, displayMode: MODE };
/** @type {Record<string, Record<string, (v: any) => any>>} */
const FIELDS = {
  open: {},
  prepare: { result: oneOf(...Object.keys(PREPARE_TEXT)), ms: num },
  login: { attempt: num, result: oneOf(...Object.keys(LOGIN_TEXT)), ms: num, expiresInSec: num },
  logout: {},
  op: {
    op: oneOf('create', 'list', 'load', 'overwrite', 'check', 'cleanup'), result, ms: num, unsure: bool, loginAttempt: num, tokenRemainingSec: num,
    payload: oneOf('dummy', 'edit'), sentBytes: num, count: num, more: bool, versionBasis: oneOf('headRevisionId', 'version+modifiedTime', 'none'),
    versionCheck: oneOf('same', 'different', 'unknown'), matchSent: bool, matchInner: bool, verifyResult: result, steps
  },
  csp: { directive: oneOf('script-src', 'script-src-elem', 'style-src', 'style-src-elem', 'style-src-attr', 'frame-src', 'connect-src', 'img-src', 'font-src', 'worker-src', 'form-action'), blocked: oneOf(...CSP_HOSTS) }
};

/** @param {any} src @param {Record<string, (v: any) => any>} fields */
function pick(src, fields) {
  /** @type {any} */ const out = {};
  for (const [k, f] of Object.entries(fields)) { const v = src && Object.hasOwn(src, k) ? f(src[k]) : undefined; if (v !== undefined) out[k] = v; }
  return out;
}
/** @param {any} e @returns {any} 種類が分からなければ null */
export function cleanEvent(e) {
  const type = COMMON.type(e && e.type);
  return type ? pick(e, { ...COMMON, ...FIELDS[type] }) : null;
}

/** 決めたホスト名だけ。それ以外の名前は残さない。 @param {string} uri */
export function blockedHost(uri) {
  if (uri === 'inline' || uri === 'eval') return uri;
  try { const h = new URL(uri).hostname; return CSP_HOSTS.includes(h) ? h : 'other'; } catch (_) { return 'other'; }
}

/** @param {{device: any, displayMode: any, events: any[]}} i */
export function buildReport({ device, displayMode, events }) {
  return {
    format: REPORT_FORMAT, pageVersion: PAGE_VERSION,
    device: Object.hasOwn(DEVICES, device) ? device : 'unselected', displayMode: MODE(displayMode) || 'browser',
    events: events.map(cleanEvent).filter(Boolean)
  };
}

const MAX_EVENTS = 500;
/**
 * 記録をためる。ログインの窓からページが開き直されても残るように、きれいにした記録だけを置き場（localStorage）に写す。
 * @param {{storage: {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void, removeItem: (k: string) => void}|null, key: string, now: () => number, displayMode: () => string}} o  now は時刻（ms）
 */
export function createLog({ storage, key, now, displayMode }) {
  /** @type {any[]} */ let events = []; let start = now();
  try {
    const d = JSON.parse(storage?.getItem(key) || 'null');
    if (d && Array.isArray(d.events) && Number.isFinite(d.start)) { events = d.events.map(cleanEvent).filter(Boolean).slice(-MAX_EVENTS); start = d.start; }
  } catch (_) { /* 読めない記録は使わない */ }
  const save = () => { try { storage?.setItem(key, JSON.stringify({ start, events })); } catch (_) { /* 置けなくても、画面の間は使える */ } };
  // 前のページで返事を待っていたログインは、途中で開き直されたもの
  for (const e of events) if (e.type === 'login' && e.result === 'waiting') e.result = 'interrupted';
  /** @param {any} e @returns {any} 記録した中身（あとで update できる） */
  function add(e) {
    const c = cleanEvent({ ...e, atSec: (now() - start) / 1000, displayMode: displayMode() });
    if (c) { events.push(c); if (events.length > MAX_EVENTS) events = events.slice(-MAX_EVENTS); save(); }
    return c;
  }
  return {
    get events() { return events; },
    get loginAttempts() { return events.reduce((n, e) => (e.type === 'login' ? Math.max(n, e.attempt || 0) : n), 0); },
    add,
    /** @param {any} entry @param {any} patch */
    update(entry, patch) { Object.assign(entry, cleanEvent({ ...entry, ...patch })); save(); },
    clear() { events = []; start = now(); try { storage?.removeItem(key); } catch (_) { /* 無くても困らない */ } }
  };
}
