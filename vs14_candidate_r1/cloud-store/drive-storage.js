// 保存先の窓口（CloudStorage）の Google ドライブ用の実装。DOM に触らない。fetch・時計・タイマー・ログインの窓口は外から渡す。
// 窓口の操作は list / load / create / overwrite / trash だけ。id と version は、中身の分からない文字列として渡す（呼び出し側は、比べる・覚えるだけ）。
// 失敗は例外にせず status で返す。status は決まった名前だけで、許可・クライアント ID・ファイル名・中身は入れない。
//
// 決まり:
// - 要求は 1 回ずつ。ここでは、どの失敗も自動でやり直さない。書けたか分からない書き込みは 'unknown' を返すだけで、送り直さない。
// - 上書きは、書く直前に版を取り直し、読んだときと違う・分からないなら書かない。ドライブには「版が同じなら書く」という書き方が無いので、
//   書いたあとに履歴も見て、間に別の版があれば、その中身を別のファイルに残す。
// - 印の無いファイル・別の編集のファイルには触らない。完全な削除はしない。
import { MAX_PAGES, MAX_READ_BYTES, MAX_SEND_BYTES, REQUEST_TIMEOUT_MS } from './constants.js';
import * as R from './drive-requests.js';
import { md5 } from './md5.js';

/** 書き込みがこの結果なら、書けたか分からない。 */
const UNSURE = new Set(['timeout', 'network', 'server', 'bad-response']);
const byteLength = (/** @type {string} */ s) => new TextEncoder().encode(s).length;
const decode = (/** @type {Uint8Array} */ b) => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch (_) { return null; } };
const str = (/** @type {any} */ v) => (typeof v === 'string' && v !== '' ? v : null);

/** ファイル名に使えない文字を除く。 @param {any} name */
const cleanName = name => (Array.from(String(name === undefined || name === null ? '' : name).replace(/\.json$/i, '').replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, ' ').trim()).slice(0, 80).join('') || '編集');
/** @param {number} ms この端末の時刻で「2026-12-22 14.05.09」 */
function stamp(ms) {
  const d = new Date(ms), p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + '.' + p(d.getMinutes()) + '.' + p(d.getSeconds());
}
/** 別に残すファイルの名前に付ける言葉。 @type {Record<string, string>} */
const COPY_LABEL = { 'other-device': '別の端末の保存', 'this-device': 'この端末の保存' };

/**
 * @typedef {{id: string, projectId: string, name: string, modifiedAt: string|null, bytes: number|null, version: string|null, copy: boolean, supported: boolean}} CloudEntry
 *   copy: ぶつかりのときに別に残したファイル。supported: このアプリが知っている置き方の形か。
 * @typedef {'saved'|'saved-unverified'|'overwrote-other'} Written
 * @typedef {{status: string, id?: string, version?: string, copies?: number, missing?: number, unverified?: boolean, gone?: boolean}} WriteResult
 *   saved: 書けて、間に別の版が無いことも確かめた。saved-unverified: 書けたが、履歴で確かめられなかった。
 *   overwrote-other: 書けたが、間に別の端末の保存があった。copies 件を別のファイルに残し、missing 件は残せなかった。
 *   gone: 土台の版が履歴から消えていて、もう確かめようがない（ドライブは古い版を自動で消す）。次からは今の版から確かめてよい。
 *   conflict に version・copies・missing・unverified・gone が付くとき: 前に送った自分の中身（version）が届いたあとに、別の端末が保存していた。その前に上書きしてしまった保存の、確かめの結果。
 *   earlier-landed: 今回の中身は書いていない。前に送って結果の分からなかった別の中身が届いていた（version はその版。copies・missing・unverified はその確かめの結果）。
 *
 * @param {{fetch: (url: string, init: any) => Promise<any>, auth: import('./google-auth.js').AuthProvider, now: () => number, newBoundary: () => string,
 *   checkDoc: (doc: any) => string|null, setTimeout: (f: () => void, ms: number) => any, clearTimeout: (t: any) => void}} o
 *   checkDoc: 編集データの検査。問題があれば、その名前（中身を含まないもの）、無ければ null。
 */
export function createDriveStorage(o) {
  /** 結果の分からない・確かめられていない書き込みで送った中身の MD5。あとから届いていても、別の端末の保存と間違えないため。 @type {Map<string, Set<string>>} */
  const unsure = new Map();
  const isMine = (/** @type {string} */ key, /** @type {string|null} */ sum) => sum !== null && !!unsure.get(key)?.has(sum);
  const remember = (/** @type {string} */ key, /** @type {string} */ sum) => { const s = unsure.get(key) || new Set(); s.add(sum); unsure.set(key, s); };

  /** 1 回だけ送る。 @param {any} req @param {'json'|'bytes'} as @returns {Promise<{status: string, data: any}>} */
  async function call(req, as) {
    const authorization = o.auth.authorization();
    if (!authorization) return { status: 'login-required', data: null };
    const ac = new AbortController(); let timedOut = false;
    const timer = o.setTimeout(() => { timedOut = true; ac.abort(); }, REQUEST_TIMEOUT_MS);
    try {
      const res = await o.fetch(req.url, { method: req.method, headers: { ...req.headers, Authorization: authorization }, body: req.body, signal: ac.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (res.ok && as === 'bytes') return { status: 'ok', data: bytes };
      let data = null;
      try { data = JSON.parse(decode(bytes) || ''); } catch (_) { /* 読めない本文 */ }
      const status = R.classify(res.status, data);
      if (status === 'login-required' && o.auth.authorization() === authorization) o.auth.logout(); // 使えなくなった許可を捨てる（新しい許可は残す）
      return status === 'ok' && (!data || typeof data !== 'object') ? { status: 'bad-response', data: null } : { status, data };
    } catch (_) { return { status: timedOut ? 'timeout' : 'network', data: null }; } finally { o.clearTimeout(timer); }
  }
  const writeFailure = (/** @type {string} */ status) => ({ status: UNSURE.has(status) ? 'unknown' : status });
  /** 組み立てなどの思わぬ失敗も、中身を含まない status にする。 @template T @param {() => Promise<T>} f @returns {Promise<T|{status: string}>} */
  const safely = async f => { try { return await f(); } catch (_) { return { status: 'error' }; } };

  /** このアプリの、ごみ箱に無いファイルの情報。 @param {string} id */
  async function info(id) {
    if (!R.idOk(id)) return { status: 'invalid-input', data: null };
    const r = await call(R.getInfo(id), 'json');
    if (r.status !== 'ok') return r;
    if (!R.isEdit(r.data) || r.data.id !== id) return { status: 'not-ours', data: null };
    if (r.data.trashed === true) return { status: 'not-found', data: null };
    return R.layoutOk(r.data) ? r : { status: 'unsupported', data: null };
  }

  /** @param {string|null} projectId @returns {Promise<{status: string, files: any[], complete: boolean}>} */
  async function readList(projectId) {
    /** @type {Map<string, any>} */ const files = new Map();
    /** @type {string|null} */ let token = null; let complete = true;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await call(R.listFiles(projectId, token), 'json');
      if (r.status !== 'ok' || !Array.isArray(r.data.files)) return { status: r.status === 'ok' ? 'bad-response' : r.status, files: [], complete: false };
      if (r.data.incompleteSearch === true) complete = false;
      for (const f of r.data.files) if (R.isEdit(f) && f.trashed !== true && (projectId === null || R.projectIdOf(f) === projectId)) files.set(f.id, f);
      token = str(r.data.nextPageToken);
      if (token === null) return { status: 'ok', files: [...files.values()], complete };
    }
    return { status: 'ok', files: [...files.values()], complete: false };
  }

  /** 送ってよい中身か。 @param {any} text @returns {string|null} */
  function textProblem(text) {
    if (typeof text !== 'string') return 'invalid-input';
    if (byteLength(text) > MAX_SEND_BYTES) return 'too-large';
    try { return o.checkDoc(JSON.parse(text)) === null ? null : 'invalid-input'; } catch (_) { return 'invalid-input'; }
  }

  /** 新しいファイルを作る（中身の検査は済んでいること）。 @param {{projectId: string, name: string, text: string, copyOf: string|null}} i @returns {Promise<WriteResult>} */
  async function make(i) {
    const found = await call(R.findFolder(), 'json');
    if (found.status !== 'ok') return { status: found.status };
    if (!Array.isArray(found.data.files)) return { status: 'bad-response' };
    let folder = found.data.files.find((/** @type {any} */ f) => R.isFolder(f) && f.trashed !== true)?.id;
    if (!folder) {
      const made = await call(R.createFolder(), 'json');
      if (made.status !== 'ok') return writeFailure(made.status);
      if (!R.idOk(made.data.id)) return { status: 'unknown' };
      folder = made.data.id;
    }
    const name = cleanName(i.name) + (i.copyOf ? '（' + COPY_LABEL[i.copyOf] + ' ' + stamp(o.now()) + '）' : '') + '.json';
    const req = R.createFile({ name, folderId: folder, projectId: i.projectId, copy: i.copyOf !== null, text: i.text, boundary: o.newBoundary() });
    if (byteLength(req.body) > MAX_SEND_BYTES) return { status: 'too-large' };
    const r = await call(req, 'json'), sum = md5(i.text);
    const w = r.status === 'ok' ? written(r.data, sum) : writeFailure(r.status);
    if (w.status === 'unknown') remember('new:' + i.projectId, sum);
    return w;
  }
  /** 書き込みの返事が、自分の書いた中身を指しているか。指していなければ、書けたか分からない扱いにする。 @param {any} data @param {string} sum @returns {WriteResult} */
  function written(data, sum) {
    const version = str(data.headRevisionId);
    if (data.trashed === true) return { status: 'not-found' }; // 調べてから書くまでの間に、ごみ箱へ移った。ごみ箱の中の保存を「送れた」と言わない
    return R.idOk(data.id) && version && data.md5Checksum === sum ? { status: 'saved', id: data.id, version } : { status: 'unknown' };
  }

  /** 履歴で確かめられなかった書き込みは、あとの確かめで別の端末の保存と間違えないように覚えておく。 @param {any} file @param {string} base @param {string} mine @param {string} sum @param {string} [last] base が履歴から消えていたときに、代わりの始まりにする版 */
  async function verify(file, base, mine, sum, last = base) {
    const v = await inspect(file, await history(file.id), base, mine, sum, last);
    if (v.status === 'saved-unverified') remember(file.id, sum);
    return v;
  }
  /** 履歴を全部読む。読めなければ null。 @param {string} id @returns {Promise<any[]|null>} */
  async function history(id) {
    /** @type {any[]} */ const revisions = []; /** @type {string|null} */ let token = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await call(R.listRevisions(id, token), 'json');
      if (r.status !== 'ok' || !Array.isArray(r.data.revisions)) return null;
      revisions.push(...r.data.revisions); token = str(r.data.nextPageToken);
      if (token === null) return revisions;
    }
    return null;
  }
  /** 書いたあとの確かめ: base と mine の間の別の保存を、別のファイルに残す。
   * @param {any} file @param {any[]|null} revisions @param {string} base @param {string} mine @param {string} sum @param {string} last @returns {Promise<WriteResult>} */
  async function inspect(file, revisions, base, mine, sum, last) {
    const done = { id: file.id, version: mine }, has = (/** @type {string} */ id) => !!revisions && revisions.some(r => r && r.id === id);
    const gone = has(mine) && !has(base); // 自分の版は見えるのに、土台の版が無い
    const others = revisions === null ? null : R.between(revisions, gone ? last : base, mine);
    if (others === null) return { status: 'saved-unverified', ...done, ...(gone ? { gone } : {}) };
    let copies = 0, missing = 0;
    for (const rev of others) {
      if (rev.md5 === sum || isMine(file.id, rev.md5)) continue; // 自分が送ったもの（結果が分からなかった書き込みが、あとから届いた）
      if (await rescue(file, rev)) copies++; else missing++;
    }
    if (gone) return { status: 'saved-unverified', ...done, copies, missing, gone };
    return copies + missing > 0 ? { status: 'overwrote-other', ...done, copies, missing } : { status: 'saved', ...done };
  }
  /** 別の端末の版が今の版のとき: それより前に、結果の分からなかった自分の書き込みが届いていて、間の保存を上書きしていなかったか。
   * @param {any} file @param {string} base @param {string} last @returns {Promise<WriteResult>} */
  async function buried(file, base, last) {
    const revisions = await history(file.id);
    if (revisions === null) return { status: 'conflict', unverified: true };
    const time = (/** @type {any} */ r) => Date.parse(r && r.modifiedTime), from = revisions.find(r => r && (r.id === base)) || revisions.find(r => r && r.id === last);
    const landed = revisions.filter(r => r && r.id !== base && r.id !== last && isMine(file.id, str(r.md5Checksum)) && !(from && time(r) < time(from))).sort((a, b) => time(b) - time(a))[0];
    if (!landed) return { status: 'conflict' };
    const v = await inspect(file, revisions, base, landed.id, landed.md5Checksum, last);
    return v.status === 'saved-unverified' && !v.gone ? { status: 'conflict', unverified: true } : { ...v, status: 'conflict' };
  }
  /** 履歴の版を、別のファイルとして残す。中身は検査せず、そのまま残す。 @param {any} file @param {{id: string, size: number}} rev */
  async function rescue(file, rev) {
    // 中身を取り出せるのは keepForever の付いた版だけ。先に付けておけば、取り出しに失敗しても、履歴の中には残り続ける
    if ((await call(R.keepRevision(file.id, rev.id), 'json')).status !== 'ok' || rev.size > MAX_SEND_BYTES) return false;
    const c = await call(R.getRevision(file.id, rev.id), 'bytes'), text = c.status === 'ok' ? decode(c.data) : null;
    return text !== null && (await make({ projectId: R.projectIdOf(file), name: file.name, text, copyOf: 'other-device' })).status === 'saved';
  }

  return {
    /** 一覧。同じ projectId のものが 2 つ以上あっても、選ばずに全部返す。complete が false なら、全部ではない。
     * @param {{projectId?: string}} [i] @returns {Promise<{status: string, entries?: CloudEntry[], complete?: boolean}>} */
    list: (i = {}) => safely(async () => {
      if (i.projectId !== undefined && !R.projectIdOk(i.projectId)) return { status: 'invalid-input' };
      const r = await readList(i.projectId === undefined ? null : i.projectId);
      if (r.status !== 'ok') return { status: r.status };
      return { status: 'ok', complete: r.complete, entries: r.files.map(f => ({ id: f.id, projectId: R.projectIdOf(f), name: String(f.name || ''), modifiedAt: str(f.modifiedTime), bytes: /^\d+$/.test(f.size) ? Number(f.size) : null, version: str(f.headRevisionId), copy: R.isCopy(f), supported: R.layoutOk(f) })) };
    }),

    /** 読み込み。版は中身より先に取る（間に別の端末が書いたら、次の上書きが conflict になる側に倒れる）。
     * @param {{id: string}} i @returns {Promise<{status: string, reason?: string, projectId?: string, version?: string|null, text?: string, doc?: any}>} */
    load: i => safely(async () => {
      const m = await info(i.id);
      if (m.status !== 'ok') return { status: m.status };
      if (Number(m.data.size) > MAX_READ_BYTES) return { status: 'too-large' };
      const c = await call(R.getContent(i.id), 'bytes');
      if (c.status !== 'ok') return { status: c.status };
      if (c.data.length > MAX_READ_BYTES) return { status: 'too-large' };
      const text = decode(c.data); let doc;
      try { if (text === null) throw 0; doc = JSON.parse(text); } catch (_) { return { status: 'invalid', reason: 'not-json' }; }
      const reason = o.checkDoc(doc);
      return reason === null ? { status: 'ok', projectId: R.projectIdOf(m.data), version: str(m.data.headRevisionId), text, doc } : { status: 'invalid', reason };
    }),

    /** 新しく保存。同じ projectId のファイルがあるかは見ない（呼び出し側が一覧で確かめる）。
     * confirmOnly: 書かずに、結果の分からなかった前の保存が届いているかだけを確かめる（届いていなければ 'not-written'）。
     * mine: 前に送って、結果を知らないままの中身の印（MD5）。ページを開き直したときに渡す。
     * @param {{projectId: string, name: string, text: string, copyOf?: 'other-device'|'this-device', confirmOnly?: boolean, mine?: string[]}} i @returns {Promise<WriteResult>} */
    create: i => /** @type {any} */ (safely(async () => {
      const problem = R.projectIdOk(i.projectId) ? textProblem(i.text) : 'invalid-input';
      if (problem) return { status: problem };
      const copyOf = i.copyOf && Object.hasOwn(COPY_LABEL, i.copyOf) ? i.copyOf : null;
      if (!i.confirmOnly) return make({ projectId: i.projectId, name: i.name, text: i.text, copyOf });
      for (const m of i.mine || []) remember('new:' + i.projectId, m);
      const l = await readList(i.projectId), sum = md5(i.text);
      if (l.status !== 'ok') return { status: l.status };
      const hit = isMine('new:' + i.projectId, sum) && l.files.find(f => f.md5Checksum === sum && R.isCopy(f) === (copyOf !== null) && str(f.headRevisionId));
      return hit ? { status: 'saved', id: hit.id, version: hit.headRevisionId } : { status: l.complete ? 'not-written' : 'list-incomplete' };
    })),

    /** 上書き。version は、読んだ・書いたときの版。違えば書かずに 'conflict'、分からなければ書かずに 'version-unknown'。
     * confirmOnly: 書かずに、結果の分からなかった前の上書きが届いているかだけを確かめる（届いていなければ 'not-written'）。
     * checkFrom: 前の上書きが 'saved-unverified' だったとき、確かめ済みの最後の版。書いたあと、そこからの間をまとめて確かめる。
     * mine: 前に送って、結果を知らないままの中身の印（MD5）。ページを開き直しても、自分の書き込みを別の端末の保存と間違えないように渡す。
     * @param {{id: string, projectId: string, version: string, text: string, confirmOnly?: boolean, checkFrom?: string, mine?: string[]}} i @returns {Promise<WriteResult>} */
    overwrite: i => /** @type {any} */ (safely(async () => {
      const problem = !R.idOk(i.version) ? 'version-unknown' : i.confirmOnly ? null : textProblem(i.text);
      if (problem) return { status: problem };
      for (const x of i.mine || []) remember(i.id, x);
      const m = await info(i.id);
      if (m.status !== 'ok') return { status: m.status };
      if (R.projectIdOf(m.data) !== i.projectId) return { status: 'not-ours' };
      const head = str(m.data.headRevisionId), sum = md5(i.text), headSum = str(m.data.md5Checksum);
      if (head === null) return { status: 'version-unknown' };
      const from = R.idOk(i.checkFrom) ? /** @type {string} */ (i.checkFrom) : i.version;
      if (head !== i.version) {
        if (!isMine(i.id, headSum)) return unsure.has(i.id) ? buried(m.data, from, i.version) : { status: 'conflict' };
        // 結果の分からなかった自分の上書きが届いていた。その間に別の端末の保存が無かったかを確かめる
        const v = await verify(m.data, from, head, /** @type {string} */ (headSum), i.version);
        return headSum === sum ? v : { ...v, status: 'earlier-landed', unverified: v.status === 'saved-unverified' };
      }
      if (i.confirmOnly) return { status: 'not-written' };
      const r = await call(R.putContent(i.id, i.text), 'json');
      const w = r.status === 'ok' ? written(r.data, sum) : writeFailure(r.status);
      if (w.status === 'unknown') remember(i.id, sum);
      return w.status === 'saved' ? verify(m.data, from, /** @type {string} */ (w.version), sum, i.version) : w;
    })),

    /** ごみ箱へ移す（ドライブの画面から戻せる）。 @param {{id: string}} i @returns {Promise<{status: string}>} */
    trash: i => safely(async () => {
      const m = await info(i.id);
      if (m.status !== 'ok') return { status: m.status };
      const r = await call(R.trash(i.id), 'json');
      return r.status === 'ok' ? { status: 'trashed' } : writeFailure(r.status);
    })
  };
}
