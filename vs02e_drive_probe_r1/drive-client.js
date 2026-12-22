// ドライブの操作 A〜F の流れ。DOM を使わない（fetch・時計などは外から渡す）。
// 要求は 1 回ずつ。失敗しても自動では繰り返さない。書き込みの結果が分からないとき（打ち切り・通信断など）は unsure を付けて返すだけで、送り直さない。
import { DEVICES, DEVICE_KEY, MAX_BYTES, REQUEST_TIMEOUT_MS } from './constants.js';
import { classifyHttp } from './classify.js';
import { inspect, wrap } from './payload.js';
import * as R from './requests.js';
import { compareRevision, revisionOf } from './revision.js';

const UNSURE = new Set(['timeout', 'network', 'server', 'bad-response']);

/**
 * @typedef {{name: string, result: string, http: number|null, ms: number, bytes: number, etagReadable: boolean|null}} Step
 * @param {{fetchFn: (url: string, init: any) => Promise<any>, now: () => number, authorization: () => string|null, newNonce: () => string,
 *   setTimer?: (f: () => void, ms: number) => any, clearTimer?: (t: any) => void}} o
 */
export function createDriveClient({ fetchFn, now, authorization, newNonce, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = t => clearTimeout(t) }) {
  /** 読んだ・書いたときの版。 @type {Map<string, {basis: string, key: string}>} */ const known = new Map();
  /** このページが最後に送った中身の SHA-256。 @type {Map<string, string>} */ const sent = new Map();
  /** 上書きの結果が分からないままのファイル。 @type {Set<string>} */ const unsure = new Set();
  /** 直近の一覧で印を確かめたファイル。 @type {Set<string>} */ let marked = new Set();
  let busy = false;

  /** 1 回だけ送る。 @param {Step[]} steps @param {string} name @param {any} req @param {'json'|'bytes'} as */
  async function call(steps, name, req, as) {
    const auth = authorization(), t0 = now();
    /** @type {Step} */ const step = { name, result: 'no-token', http: null, ms: 0, bytes: 0, etagReadable: null };
    steps.push(step);
    /** @type {any} */ let data = null;
    if (auth) {
      const ac = new AbortController(); let timedOut = false;
      const timer = setTimer(() => { timedOut = true; ac.abort(); }, REQUEST_TIMEOUT_MS);
      try {
        const res = await fetchFn(req.url, { method: req.method, headers: { ...req.headers, Authorization: auth }, body: req.body, signal: ac.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
        step.http = res.status;
        step.etagReadable = res.headers.get('etag') !== null;
        const bytes = new Uint8Array(await res.arrayBuffer()); step.bytes = bytes.length;
        if (res.ok && as === 'bytes') { data = bytes; step.result = 'ok'; }
        else {
          try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch (_) { data = null; }
          step.result = classifyHttp(res.status, data);
          if (step.result === 'ok' && (!data || typeof data !== 'object')) step.result = 'bad-response';
        }
      } catch (_) { step.result = timedOut ? 'timeout' : 'network'; } finally { clearTimer(timer); }
    }
    step.ms = Math.round(now() - t0);
    return { ok: step.result === 'ok', result: step.result, data };
  }

  /** 同時に 2 つ動かさない。 @param {(steps: Step[]) => Promise<any>} f */
  async function exclusive(f) {
    /** @type {Step[]} */ const steps = [];
    if (busy) return { result: 'busy', steps, ms: 0 };
    if (!authorization()) return { result: 'no-token', steps, ms: 0 };
    busy = true; const t0 = now();
    try { const r = await f(steps); return { ...r, steps, ms: Math.round(now() - t0) }; }
    catch (_) { return { result: 'error', steps, ms: Math.round(now() - t0) }; }
    finally { busy = false; }
  }
  const failWrite = (/** @type {string} */ result) => ({ result, unsure: UNSURE.has(result) });

  /** @param {Step[]} steps */
  async function readList(steps) {
    const r = await call(steps, 'list', R.listFilesRequest(), 'json');
    if (!r.ok) return { result: r.result, files: null };
    if (!Array.isArray(r.data.files)) return { result: 'bad-response', files: null };
    const files = r.data.files.filter(R.isProbeFile).map((/** @type {any} */ f) => ({
      id: f.id, modifiedTime: typeof f.modifiedTime === 'string' ? f.modifiedTime : null, size: /^\d+$/.test(f.size) ? Number(f.size) : null,
      device: Object.hasOwn(DEVICES, f.appProperties[DEVICE_KEY]) ? f.appProperties[DEVICE_KEY] : 'other'
    }));
    marked = new Set(files.map((/** @type {any} */ f) => f.id));
    return { result: 'ok', files, more: typeof r.data.nextPageToken === 'string' };
  }

  return {
    get busy() { return busy; },

    /** A 新しく保存。 @param {{text: string, kind: 'dummy'|'edit', device: string, name: string}} p */
    create: p => exclusive(async steps => {
      const nonce = newNonce(), w = await wrap({ text: p.text, kind: p.kind, nonce });
      if (!w.ok) return { result: 'too-large' };
      const found = await call(steps, 'find-folder', R.findFolderRequest(), 'json');
      if (!found.ok) return { result: found.result };
      if (!Array.isArray(found.data.files)) return { result: 'bad-response' };
      let folderId = found.data.files.find(R.isProbeFolder)?.id;
      if (!folderId) {
        const made = await call(steps, 'create-folder', R.createFolderRequest(), 'json');
        if (!made.ok) return failWrite(made.result);
        folderId = made.data.id;
        if (typeof folderId !== 'string') return failWrite('bad-response');
      }
      const r = await call(steps, 'create-file', R.createFileRequest({ name: p.name, folderId, device: p.device, content: w.content, boundary: 'drive-probe-boundary-' + nonce.replace(/[^0-9A-Za-z]/g, '') }), 'json');
      if (!r.ok) return failWrite(r.result);
      if (typeof r.data.id !== 'string') return failWrite('bad-response');
      const rev = revisionOf(r.data);
      known.set(r.data.id, rev); sent.set(r.data.id, w.sha);
      return { result: 'ok', id: r.data.id, sentBytes: w.bytes, versionBasis: rev.basis };
    }),

    /** B 一覧。版（known）は変えない。 */
    list: () => exclusive(readList),

    /** C 読み込み。版は中身より先に取る（間に別の端末が書いたら、次の上書きが「先に保存されている」側に倒れる）。 @param {string} id */
    load: id => exclusive(async steps => {
      const m = await call(steps, 'metadata', R.metadataRequest(id), 'json');
      if (!m.ok) return { result: m.result };
      if (!R.isProbeFile(m.data)) return { result: 'not-ours' };
      if (Number(m.data.size) > MAX_BYTES) return { result: 'too-large' };
      const c = await call(steps, 'content', R.contentRequest(id), 'bytes');
      if (!c.ok) return { result: c.result };
      const i = await inspect(c.data, sent.get(id)), rev = revisionOf(m.data);
      known.set(id, rev); unsure.delete(id);
      return { result: i.inner ? 'ok' : 'mismatch', matchInner: i.inner, matchSent: i.sent, kind: i.kind, versionBasis: rev.basis };
    }),

    /** D 上書き。 @param {string} id @param {{text: string, kind: 'dummy'|'edit'}} p */
    overwrite: (id, p) => exclusive(async steps => {
      const before = known.get(id);
      if (!before) return { result: 'not-loaded' };
      const w = await wrap({ text: p.text, kind: p.kind, nonce: newNonce() });
      if (!w.ok) return { result: 'too-large' };
      const m = await call(steps, 'metadata', R.metadataRequest(id), 'json');
      if (!m.ok) return { result: m.result };
      if (!R.isProbeFile(m.data)) return { result: 'not-ours' };
      if (m.data.trashed === true) return { result: 'trashed' };
      const now_ = revisionOf(m.data), versionCheck = compareRevision(before, now_), info = { versionBasis: now_.basis, versionCheck };
      if (versionCheck === 'unknown') return { result: 'version-unknown', ...info };
      if (versionCheck !== 'same') return { result: unsure.has(id) ? 'conflict-unsure' : 'conflict', ...info };
      const r = await call(steps, 'overwrite', R.overwriteRequest(id, w.content), 'json');
      if (!r.ok) { const f = failWrite(r.result); if (f.unsure) unsure.add(id); return { ...f, ...info }; }
      known.set(id, revisionOf(r.data)); sent.set(id, w.sha); unsure.delete(id);
      const c = await call(steps, 'verify', R.contentRequest(id), 'bytes');
      if (!c.ok) return { result: 'written-unverified', verifyResult: c.result, sentBytes: w.bytes, ...info };
      const i = await inspect(c.data, w.sha);
      return { result: i.sent ? 'ok' : 'overwritten-after', matchSent: i.sent, matchInner: i.inner, sentBytes: w.bytes, ...info };
    }),

    /** E 許可の確認。ファイル情報を 1 回だけ取る（選んでいなければ、一覧の先頭 1 件を聞く）。 @param {string|null} id */
    check: id => exclusive(async steps => {
      const r = id ? await call(steps, 'metadata', R.metadataRequest(id), 'json') : await call(steps, 'list', R.listFilesRequest(1), 'json');
      return { result: r.result };
    }),

    /** F 片付けの 1 段目: 印のあるファイルを数える。 */
    findCleanup: () => exclusive(readList),
    /** F 片付けの 2 段目: ごみ箱へ移す。直近の一覧で印を確かめたものだけ。1 つでも失敗したら止まる。 @param {string[]} ids */
    trash: ids => exclusive(async steps => {
      let count = 0;
      for (const id of ids) {
        if (!marked.has(id)) return { result: 'not-ours', count };
        const r = await call(steps, 'trash', R.trashRequest(id), 'json');
        if (!r.ok) return { ...failWrite(r.result), count };
        count++; marked.delete(id); known.delete(id); sent.delete(id); unsure.delete(id);
      }
      return { result: 'ok', count };
    })
  };
}
