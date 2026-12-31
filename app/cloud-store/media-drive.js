// 素材（動画・BGM・写真・書き出した動画）をドライブへ送る・取り戻す部品（VS-28・D-082）。DOM に触らない。端末にも書かない。
// fetch・時計・タイマー・ログインの窓口・指紋の計算は、外から渡す。失敗は例外にせず status で返す。
//
// 決まり:
// - 始めるのは、呼ぶ側の呼び出しだけ（作っただけでは、何も通信しない）。
// - ドライブのファイルを、完全には消さない・上書きしない。ごみ箱へ移すのは trash（呼ぶ側が、利用者に確かめてから。D-165）だけ。
// - 再開用の URL は、許可と同じ扱い。渡すのは控え（resume / onResume）の中だけで、status・進み具合・例外には入れない。
// - メモリーに持つのは、送るときは 1 回分（UPLOAD_CHUNK_BYTES）、取り戻すときは届いたかたまりか HASH_BLOCK_BYTES まで。
import {
  DOWNLOAD_CHUNK_BYTES, HASH_BLOCK_BYTES, MAX_PAGES, MAX_RESTARTS, MAX_RETRIES, MEDIA_KINDS, REQUEST_TIMEOUT_MS, RETRY_BASE_MS,
  SESSION_LIFE_MS, STALL_TIMEOUT_MS, UPLOAD_CHUNK_BYTES, UPLOAD_TIMEOUT_MS
} from './constants.js';
import { classify, createFolder, findFolder, idOk, isFolder } from './drive-requests.js';
import * as M from './media-requests.js';

/** 時間をおいてやり直せば、直るかもしれない失敗。 */
const PASSING = new Set(['network', 'timeout', 'server', 'rate-limit', 'bad-response']);

/** 中止・失敗を、status だけを持つ合図にする（中身や URL を例外の文に入れない）。 */
class Stop extends Error { constructor(/** @type {string} */ status) { super(status); this.status = status; } }

/** Blob（File）を送り元にする。 @param {Blob} blob */
export const blobSource = blob => ({ size: blob.size, read: async (/** @type {number} */ a, /** @type {number} */ b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()) });

/** ドライブに置く名前。 @param {any} name */
const cleanName = name => Array.from(String(name ?? '').replace(/[\u0000-\u001f\u007f\\/]/g, ' ').trim()).slice(0, 200).join('') || '素材';

/**
 * @typedef {{size: number, read: (start: number, end: number) => Promise<Uint8Array>}} MediaSource
 * @typedef {{size: () => Promise<number>, write: (bytes: Uint8Array) => Promise<void>, read: (start: number, end: number) => Promise<Uint8Array>,
 *   reset: () => Promise<void>, commit: () => Promise<void>}} MediaDest
 *   write は後ろに足す（書けた分だけ size が増える）。commit は、大きさと指紋が合ったときだけ呼ぶ。reset は書きかけを空にする。
 * @typedef {{v: 1, url: string, sha256: string, size: number, createdAt: number, confirmed: number, rangeSeen: boolean}} ResumeTicket
 *
 * @param {{fetch: (url: string, init: any) => Promise<any>, auth: import('./google-auth.js').AuthProvider, now: () => number,
 *   setTimeout: (f: () => void, ms: number) => any, clearTimeout: (t: any) => void,
 *   createSha256: () => {update: (b: Uint8Array) => void, digest: () => string}}} o
 *   createSha256: app/media-store/sha256-stream.js のもの（'sha256:…' を返す）。
 */
export function createDriveMedia(o) {
  const busy = new Set();

  const checkCancel = (/** @type {AbortSignal|undefined} */ signal) => { if (signal && signal.aborted) throw new Stop('cancelled'); };
  /** 中止できる待ち。 @param {number} ms @param {AbortSignal} [signal] */
  const wait = (ms, signal) => new Promise((resolve, reject) => {
    checkCancel(signal);
    const done = () => { if (signal) signal.removeEventListener('abort', stop); };
    const timer = o.setTimeout(() => { done(); resolve(undefined); }, ms);
    const stop = () => { o.clearTimeout(timer); done(); reject(new Stop('cancelled')); };
    if (signal) signal.addEventListener('abort', stop);
  });

  /**
   * 1 回の要求。use は返事を読む処理（打ち切りと中止は、読み終わるまで効く）。alive() を呼ぶと、打ち切りの時間を数え直す。
   * @template T @param {any} req @param {{timeout?: number, signal?: AbortSignal}} opt @param {(res: any, alive: () => void) => Promise<T>} use @returns {Promise<T>}
   */
  async function send(req, opt, use) {
    checkCancel(opt.signal);
    const authorization = o.auth.authorization();
    if (!authorization) throw new Stop('login-required');
    const ac = new AbortController(); let timedOut = false; /** @type {any} */ let timer = null;
    const ms = opt.timeout || REQUEST_TIMEOUT_MS;
    const alive = () => { if (timer !== null) o.clearTimeout(timer); timer = o.setTimeout(() => { timedOut = true; ac.abort(); }, ms); };
    const cancel = () => ac.abort();
    if (opt.signal) opt.signal.addEventListener('abort', cancel);
    alive();
    try {
      const res = await o.fetch(req.url, { method: req.method, headers: { ...req.headers, Authorization: authorization }, body: req.body, signal: ac.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (res.status === 401) { if (o.auth.authorization() === authorization) o.auth.logout(); throw new Stop('login-required'); }
      return await use(res, alive);
    } catch (e) {
      if (opt.signal && opt.signal.aborted) throw new Stop('cancelled');
      if (e instanceof Stop) throw e;
      throw new Stop(timedOut ? 'timeout' : 'network');
    } finally {
      if (timer !== null) o.clearTimeout(timer);
      if (opt.signal) opt.signal.removeEventListener('abort', cancel);
    }
  }
  const body = async (/** @type {any} */ res) => { const t = await res.text(); try { return JSON.parse(t); } catch (_) { return null; } };
  /** JSON の要求。成功でなければ Stop。 @param {any} req @param {AbortSignal} [signal] */
  const json = (req, signal) => send(req, { signal }, async res => {
    const data = await body(res), status = classify(res.status, data);
    if (status !== 'ok') throw new Stop(status);
    if (!data || typeof data !== 'object') throw new Stop('bad-response');
    return data;
  });
  /** 読むだけの要求は、通信の失敗なら少し待ってやり直す。 @template T @param {() => Promise<T>} f @param {AbortSignal} [signal] */
  async function retrying(f, signal) {
    for (let tries = 1; ; tries++) {
      try { return await f(); } catch (e) {
        if (!(e instanceof Stop) || !PASSING.has(e.status) || tries > MAX_RETRIES) throw e;
        await wait(RETRY_BASE_MS * 2 ** (tries - 1), signal);
      }
    }
  }

  /** @param {string|null} sha @param {AbortSignal} [signal] */
  async function readMedia(sha, signal) {
    const files = []; /** @type {string|null} */ let token = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await retrying(() => json(M.listMedia(sha, token), signal), signal);
      if (!Array.isArray(data.files)) throw new Stop('bad-response');
      for (const f of data.files) { const m = M.mediaOf(f); if (m && (sha === null || m.sha256 === 'sha256:' + sha)) files.push(m); }
      token = typeof data.nextPageToken === 'string' && data.nextPageToken !== '' ? data.nextPageToken : null;
      if (token === null) return { files, complete: data.incompleteSearch !== true };
    }
    return { files, complete: false };
  }
  /** 同じ中身のファイル。ドライブが計算した指紋まで合うものだけを「ある」とする（合うか分からないものは、もう 1 回送る側に倒す）。 */
  const same = async (/** @type {string} */ sha, /** @type {number} */ size, /** @type {AbortSignal} [signal] */ signal) =>
    (await readMedia(sha, signal)).files.find(m => m.size === size && m.checked === true) || null;

  async function readSpace(/** @type {AbortSignal} [signal] */ signal) {
    const data = await retrying(() => json(M.about(), signal), signal);
    const q = data.storageQuota, num = (/** @type {any} */ v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);
    if (!q || num(q.usage) === null || (q.limit !== undefined && num(q.limit) === null)) return { known: false, unlimited: false, free: null };
    if (q.limit === undefined) return { known: true, unlimited: true, free: null }; // 公式: 上限が無いときは limit が無い
    return { known: true, unlimited: false, free: Math.max(0, /** @type {number} */ (num(q.limit)) - /** @type {number} */ (num(q.usage))) };
  }

  /** 送り元・書き込み先を少しずつ読んで指紋を作る。 */
  async function hash(/** @type {(a: number, b: number) => Promise<Uint8Array>} */ read, /** @type {number} */ size, /** @type {string} */ error, /** @type {(n: number) => void} */ step, /** @type {AbortSignal} [signal] */ signal) {
    const sha = o.createSha256();
    for (let at = 0; at < size;) {
      checkCancel(signal);
      const end = Math.min(at + HASH_BLOCK_BYTES, size);
      let bytes; try { bytes = await read(at, end); } catch (_) { throw new Stop(error); }
      if (!bytes || bytes.length !== end - at) throw new Stop(error);
      sha.update(bytes); at = end; step(at);
    }
    return sha.digest();
  }

  async function folder(/** @type {AbortSignal} [signal] */ signal) {
    const found = await retrying(() => json(findFolder(), signal), signal);
    if (!Array.isArray(found.files)) throw new Stop('bad-response');
    const hit = found.files.find((/** @type {any} */ f) => isFolder(f) && f.trashed !== true);
    if (hit) return hit.id;
    const made = await json(createFolder(), signal); // 書き込みは自動でやり直さない
    if (!idOk(made.id)) throw new Stop('bad-response');
    return made.id;
  }

  /** 新しい再開用の URL を作る。まだファイルはできないので、失敗はやり直してよい。 */
  async function start(/** @type {any} */ meta, /** @type {AbortSignal} [signal] */ signal) {
    const req = M.startUpload({ ...meta, folderId: await folder(signal) });
    return retrying(() => send(req, { signal }, async res => {
      if (res.status !== 200) { const status = classify(res.status, await body(res)); throw new Stop(status === 'ok' ? 'bad-response' : status); }
      const session = res.headers.get('location');
      await res.text();
      if (!M.sessionUrlOk(session)) throw new Stop('no-session-url'); // Location がブラウザーから読めないと、ここに来る
      return /** @type {string} */ (session);
    }), signal);
  }

  /**
   * 再開用の URL へ、最後まで送る。
   * @returns {Promise<{done: any} | {restart: string}>} done: 完了の返事（読めなければ null）。restart: この URL はもう使えない。
   */
  async function transfer(/** @type {ResumeTicket} */ t, /** @type {MediaSource} */ source, /** @type {boolean} */ resumed, /** @type {() => void} */ changed, /** @type {(n: number) => void} */ step, /** @type {AbortSignal} [signal] */ signal) {
    let offset = t.confirmed, high = t.confirmed, query = resumed, tries = 0, refused = false;
    const again = async (/** @type {string} */ status) => {
      if (++tries > MAX_RETRIES) throw new Stop(status);
      await wait(RETRY_BASE_MS * 2 ** (tries - 1), signal);
    };
    for (;;) {
      checkCancel(signal);
      let req, end = offset;
      if (query) req = M.queryUpload(t.url, t.size);
      else {
        end = Math.min(offset + UPLOAD_CHUNK_BYTES, t.size);
        let bytes; try { bytes = await source.read(offset, end); } catch (_) { throw new Stop('source-error'); }
        if (!bytes || bytes.length !== end - offset) throw new Stop('source-error');
        req = M.putChunk(t.url, bytes, offset, t.size);
      }
      let r;
      try {
        r = await send(req, { signal, timeout: UPLOAD_TIMEOUT_MS }, async res => ({
          http: res.status, range: res.headers.get('range'), data: await body(res) }));
      } catch (e) {
        if (!(e instanceof Stop) || !PASSING.has(e.status)) throw e;
        await again(e.status); query = true; continue;
      }
      if (r.http === 200 || r.http === 201) return { done: r.data };
      if (r.http === 308) {
        let got = M.receivedOf(r.range);
        if (got !== null) t.rangeSeen = true;
        // Range が無い: 読めるはずの相手なら「1 バイトも届いていない」。一度も読めていなければ、隠れているのかもしれない
        // （そのときは、聞いた答えは「前に確かめた所」、送った返事は「送った所まで」とみなす。違っていれば、この URL は断られて最初から送る。最後は指紋で確かめる）
        else got = t.rangeSeen ? 0 : query ? t.confirmed : end;
        if (got > t.size) return { restart: 'bad-response' };
        const asked = query;
        t.confirmed = offset = got; changed(); step(got); query = false;
        if (got === t.size) { // 全部届いたのに完了でない
          if (!t.rangeSeen) return { restart: 'bad-response' };
          await again('server'); query = true; continue;
        }
        if (got > high) { high = got; tries = 0; refused = false; } else if (!asked) await again('stalled');
        continue;
      }
      const status = classify(r.http, r.data);
      if (status === 'storage-full') throw new Stop(status);
      if (PASSING.has(status)) { await again(status); query = true; continue; }
      // 断られた: 遅れて届いた分があって位置がずれただけかもしれないので、1 回だけ聞き直す。だめなら、公式のとおり最初から
      if (!query && !refused && r.http !== 404 && r.http !== 410) { refused = query = true; continue; }
      return { restart: status === 'ok' ? 'bad-response' : status };
    }
  }

  /** 失敗を status にする。 @template T @param {() => Promise<T>} f @returns {Promise<any>} */
  const safely = async f => { try { return await f(); } catch (e) { return { status: e instanceof Stop ? e.status : 'error' }; } };

  return {
    /** ドライブの素材の一覧。checked が true でないものは、指紋を確かめられていない。 @param {{signal?: AbortSignal}} [i] */
    list: (i = {}) => safely(async () => { const r = await readMedia(null, i.signal); return { status: 'ok', entries: r.files, complete: r.complete }; }),

    /** 同じ中身（大きさと指紋）のファイルがあるか。 @param {{sha256: string, size: number, signal?: AbortSignal}} i */
    /** このアプリの素材を、ごみ箱へ移す。素材でないもの（編集データ・ほかのファイル）は、断る。 @param {{id: string, signal?: AbortSignal}} i */
    trash: i => safely(async () => {
      const { id, signal } = i;
      if (!idOk(id)) return { status: 'invalid-input' };
      const info = await retrying(() => json(M.getMedia(id), signal), signal);
      if (info.trashed === true) return { status: 'ok' };
      const m = info.id === id ? M.mediaOf(info) : null;
      if (!m || !['video', 'bgm', 'photo', 'export'].includes(String(m.kind))) return { status: 'not-ours' };
      const done = await json(M.trashMedia(id), signal);
      return { status: done.trashed === true ? 'ok' : 'bad-response' };
    }),

    find: i => safely(async () => {
      const sha = String(i.sha256).replace(/^sha256:/, '');
      if (!M.shaOk(sha) || !M.sizeOk(i.size)) return { status: 'invalid-input' };
      const hit = await same(sha, i.size, i.signal);
      return hit ? { status: 'ok', entry: hit } : { status: 'not-found' };
    }),

    /** ドライブの空き。known が false なら分からない。unlimited なら上限が無い。 @param {{signal?: AbortSignal}} [i] */
    space: (i = {}) => safely(async () => ({ status: 'ok', ...(await readSpace(i.signal)) })),

    /**
     * 1 つ送る。呼んだときだけ通信する。
     * sha256 を渡さないとき（書き出した動画など）は、送る前に送り元を 1 回読んで作る。
     * @param {{source: MediaSource, name: string, kind: string, mimeType?: string, sha256?: string, resume?: ResumeTicket|null, allowUnknownSpace?: boolean,
     *   signal?: AbortSignal, onProgress?: (p: {phase: 'hash'|'upload', done: number, total: number}) => void, onResume?: (t: ResumeTicket|null) => void}} i
     * @returns {Promise<{status: string, id?: string, sha256?: string, size?: number, resume?: ResumeTicket|null}>}
     *   saved: 送れて、ドライブの指紋も合った。exists: 同じ中身がもうある（送っていない）。saved-unverified: 送れたが、指紋を確かめられなかった。
     *   mismatch: できたファイルの中身が合わない（消さずに残る。「ある」とは数えない）。ほかは失敗。resume があれば、それを渡して続きから。
     */
    upload: i => safely(async () => {
      const source = i.source, size = source && source.size, signal = i.signal;
      const mimeType = i.mimeType || 'application/octet-stream';
      let sha = i.sha256 === undefined ? null : String(i.sha256).replace(/^sha256:/, '');
      if (!M.sizeOk(size) || !MEDIA_KINDS.includes(i.kind) || (sha !== null && !M.shaOk(sha))
        || !/^[\w.+-]+\/[\w.+-]+$/.test(mimeType) || mimeType.startsWith('application/vnd.google-apps')) return { status: 'invalid-input' };
      /** 呼ぶ側の知らせで失敗しても、送るのは続ける。 */
      const tell = (/** @type {any} */ f, /** @type {any} */ v) => { try { if (f) f(v); } catch (_) { /* 呼ぶ側の失敗 */ } };
      const progress = (/** @type {'hash'|'upload'} */ phase) => (/** @type {number} */ done) => tell(i.onProgress, { phase, done, total: size });
      /** @type {ResumeTicket|null} */ let ticket = null;
      const changed = () => tell(i.onResume, ticket ? { ...ticket } : null);
      const drop = () => { ticket = null; changed(); };
      let locked = null;
      // 前の控えは、使えないと分かるまで返し続ける（指紋を作る途中の中止などで、失くさない）
      /** @type {any} */ let kept = i.resume || null;
      try {
        if (sha === null) sha = (await hash(source.read.bind(source), size, 'source-error', progress('hash'), signal)).slice(7);
        const key = sha + ':' + size;
        if (busy.has(key)) return { status: 'busy', resume: kept };
        busy.add(locked = key);
        const c = i.resume;
        if (c) {
          if (c.v === 1 && M.sessionUrlOk(c.url) && c.sha256 === sha && c.size === size && Number.isFinite(c.createdAt) && o.now() - c.createdAt < SESSION_LIFE_MS
            && Number.isSafeInteger(c.confirmed) && c.confirmed >= 0 && c.confirmed < size) ticket = { v: 1, url: c.url, sha256: sha, size, createdAt: c.createdAt, confirmed: c.confirmed, rangeSeen: c.rangeSeen === true };
          else { kept = null; changed(); }
        }
        const id = () => ({ sha256: 'sha256:' + sha, size });
        const exists = await same(sha, size, signal);
        kept = null;
        if (exists) { drop(); return { status: 'exists', id: exists.id, ...id() }; }
        let resumed = ticket !== null, last = 'stalled';
        for (let restarts = 0; restarts <= MAX_RESTARTS; restarts++) {
          if (!ticket) {
            const space = await readSpace(signal);
            if (!space.known && !i.allowUnknownSpace) return { status: 'space-unknown', ...id() };
            if (space.free !== null && space.free < size) return { status: 'storage-full', ...id() };
            const session = await start({ name: cleanName(i.name), mimeType, sha, size, kind: i.kind }, signal);
            ticket = { v: 1, url: session, sha256: sha, size, createdAt: o.now(), confirmed: 0, rangeSeen: false };
            resumed = false; changed();
          }
          progress('upload')(ticket.confirmed);
          const r = await transfer(ticket, source, resumed, changed, progress('upload'), signal);
          if ('done' in r) {
            drop(); progress('upload')(size);
            // ここからは送り終わっている。確かめに失敗しても「失敗」とは言わない
            try {
              const made = r.done && idOk(r.done.id) ? await retrying(() => json(M.getMedia(r.done.id), signal), signal) : null;
              if (!made) { const hit = await same(sha, size, signal); return hit ? { status: 'saved', id: hit.id, ...id() } : { status: 'saved-unverified', ...id() }; }
              if (made.trashed === true) return { status: 'not-found', ...id() };
              const m = M.mediaOf(made);
              if (!m || m.sha256 !== 'sha256:' + sha || m.size !== size || m.checked === false) return { status: 'mismatch', id: made.id, ...id() };
              return { status: m.checked ? 'saved' : 'saved-unverified', id: m.id, ...id() };
            } catch (e) {
              // ドライブが「無い」と言うときは、送れたと言わない（送ったあとで消されたなど）
              if (e instanceof Stop && e.status === 'not-found') return { status: 'not-found', ...id() };
              return { status: 'saved-unverified', ...(idOk(r.done && r.done.id) ? { id: r.done.id } : {}), ...id() };
            }
          }
          last = r.restart; drop();
          const hit = await same(sha, size, signal); // 完了の返事を無くしただけかもしれない
          if (hit) return { status: 'saved', id: hit.id, ...id() };
        }
        return { status: last, ...id() };
      } catch (e) {
        return { status: e instanceof Stop ? e.status : 'error', resume: ticket ? { .../** @type {ResumeTicket} */ (ticket) } : kept, ...(sha ? { sha256: 'sha256:' + sha, size } : {}) };
      } finally { if (locked) busy.delete(locked); }
    }),

    /**
     * 1 つ取り戻す。dest に書けている分の続きから読み、最後に大きさと指紋を確かめて、合ったときだけ commit する。
     * @param {{id: string, dest: MediaDest, signal?: AbortSignal, onProgress?: (p: {phase: 'download'|'verify', done: number, total: number}) => void}} i
     * @returns {Promise<{status: string, sha256?: string, size?: number, name?: string, kind?: string|null}>}
     *   ok: 完成。mismatch: 中身が合わないので、書きかけを空にした。ほかの失敗では、書きかけを残す（同じ dest でもう一度呼ぶと続きから）。
     */
    download: i => safely(async () => {
      const { id, dest, signal } = i;
      if (!idOk(id) || !dest) return { status: 'invalid-input' };
      if (busy.has('get:' + id)) return { status: 'busy' };
      busy.add('get:' + id);
      try {
        const info = await retrying(() => json(M.getMedia(id), signal), signal);
        if (info.trashed === true) return { status: 'not-found' };
        const m = info.id === id ? M.mediaOf(info) : null;
        if (!m) return { status: 'not-ours' };
        if (m.checked === false) { try { await dest.reset(); } catch (_) { return { status: 'sink-error' }; } return { status: 'mismatch' }; }
        const size = m.size, progress = (/** @type {'download'|'verify'} */ phase) => (/** @type {number} */ done) => { try { if (i.onProgress) i.onProgress({ phase, done, total: size }); } catch (_) { /* 呼ぶ側の失敗 */ } };
        const sink = async (/** @type {() => Promise<any>} */ f) => { try { return await f(); } catch (_) { throw new Stop('sink-error'); } };
        const written = async () => { const n = await sink(() => dest.size()); if (!Number.isSafeInteger(n) || n < 0) throw new Stop('sink-error'); return n; };
        let have = await written();
        if (have > size) { await sink(() => dest.reset()); have = 0; }
        let high = have, tries = 0;
        while (have < size) {
          progress('download')(have);
          const from = have, end = Math.min(from + DOWNLOAD_CHUNK_BYTES, size);
          let failure = 'stalled';
          try {
            await send(M.getBytes(id, from, end), { signal, timeout: STALL_TIMEOUT_MS }, async (res, alive) => {
              if (res.status !== 206 && res.status !== 200) { const status = classify(res.status, await body(res)); throw new Stop(status === 'ok' ? 'bad-response' : status); }
              // 200 は Range が効かなかった返事（全部が来る）: 書けている分は読み捨てる。Content-Range は読めないことがあるので見ない
              let skip = res.status === 200 ? from : 0, left = res.status === 200 ? size - from : end - from;
              const reader = res.body.getReader();
              try {
                for (;;) {
                  const { value, done } = await reader.read();
                  if (done) return;
                  checkCancel(signal); alive();
                  let piece = value;
                  if (skip > 0) { const n = Math.min(skip, piece.length); skip -= n; piece = piece.subarray(n); }
                  if (piece.length === 0) continue;
                  if (piece.length > left) throw new Stop('bad-response');
                  await sink(() => dest.write(piece));
                  left -= piece.length; have += piece.length; progress('download')(have);
                }
              } finally { try { await reader.cancel(); } catch (_) { /* もう閉じている */ } }
            });
          } catch (e) {
            if (!(e instanceof Stop) || !PASSING.has(e.status)) throw e;
            failure = e.status;
          }
          have = await written(); // 書けた分は、書き込み先が正しい
          if (have > high) { high = have; tries = 0; if (failure === 'stalled') continue; }
          if (++tries > MAX_RETRIES) throw new Stop(failure);
          await wait(RETRY_BASE_MS * 2 ** (tries - 1), signal);
        }
        progress('download')(size);
        if (await written() !== size) throw new Stop('sink-error');
        const sum = await hash((a, b) => dest.read(a, b), size, 'sink-error', progress('verify'), signal);
        if (sum !== m.sha256) { await sink(() => dest.reset()); return { status: 'mismatch' }; }
        checkCancel(signal);
        await sink(() => dest.commit());
        return { status: 'ok', sha256: m.sha256, size, name: m.name, kind: m.kind };
      } finally { busy.delete('get:' + id); }
    })
  };
}
