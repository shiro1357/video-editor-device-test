// 保存したもの（カーブ・クリップ・プリセット・取り込んだフォント・立ち絵の素材）を、自分のドライブでそろえる。DOM に触らない。通信は media（cloud-store/media-drive.js）だけ。
// 決まり:
// - ドライブのファイルは、消さない・上書きしない（1 つのもの = 中身の指紋が名前代わりの 1 ファイル）。
// - この端末のものは、消さない・上書きしない。足すだけ。
// - 一度そろえたものをこの端末で消したら、取り戻さない（控え seen）。ほかの端末からは消えない。
export const ITEM_FORMAT = 'library-item/1';
export const KINDS = Object.freeze(['item', 'font', 'tachie']);
/** これより大きいファイルは、そろえない（実験的な初期値。ユーザーの承認済みの値ではない）。 */
export const MAX_SYNC_FILE_BYTES = 50 * 1024 * 1024;
/** 続けてこの回数失敗したら、やめる。 */
const MAX_FAILS = 3;
const STOP = new Set(['login-required', 'cancelled', 'storage-full']);
const DONE = new Set(['saved', 'exists', 'saved-unverified']);

/** 鍵の順を決めた JSON（どの端末でも同じ指紋になる）。 @param {any} v @returns {string} */
export const stableText = v => (Array.isArray(v) ? '[' + v.map(x => stableText(x === undefined ? null : x)).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + stableText(v[k])).join(',') + '}'
    : JSON.stringify(v));
const hex = (/** @type {ArrayBuffer} */ b) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const digest = async (/** @type {Uint8Array} */ bytes) => hex(await globalThis.crypto.subtle.digest('SHA-256', /** @type {any} */ (bytes)));

/** 小さいもの 1 件の、ドライブに置く中身と 2 つの指紋。same: id と作った時刻を除いた中身（同じものを 2 つにしないため）。 @param {string} type @param {any} item */
export async function packItem(type, item) {
  const enc = new TextEncoder(), bytes = enc.encode(stableText({ format: ITEM_FORMAT, type, item }));
  const { id, createdAt, ...rest } = item;
  return { bytes, sha256: await digest(bytes), same: type + ':' + await digest(enc.encode(stableText(rest))) };
}

/** メモリーに取り戻す書き込み先。 */
function memoryDest() {
  /** @type {Uint8Array[]} */ let parts = [];
  let n = 0;
  const all = () => { const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } parts = [out]; return out; };
  return {
    size: async () => n,
    write: async (/** @type {Uint8Array} */ b) => { parts.push(b.slice()); n += b.length; },
    read: async (/** @type {number} */ a, /** @type {number} */ b) => all().slice(a, b),
    reset: async () => { parts = []; n = 0; },
    commit: async () => {},
    bytes: all
  };
}

/**
 * @typedef {{kind: 'item', type: string, item: any}} SmallEntry
 * @typedef {{kind: 'font'|'tachie', sha256: string, name: string, blob: () => Promise<Blob|null>}} FileEntry
 * @typedef {{
 *   list: () => Promise<(SmallEntry|FileEntry)[]>,
 *   addItem: (type: string, item: any) => Promise<'added'|'invalid'|'full'>,
 *   addFile: (kind: 'font'|'tachie', blob: Blob, name: string) => Promise<'added'|'invalid'|'full'>
 * }} Local
 * @param {{media: any, local: Local, seen: {has: (k: string) => boolean, add: (k: string) => void}, signal?: AbortSignal, onProgress?: (done: number, total: number) => void, removed?: Set<string>}} o
 *   removed: サイトからドライブ上の分を消したものの指紋（64 桁）。送り直さない。
 * @returns {Promise<{status: string, added: number, sent: number, failed: number, full: boolean, big: string[]}>} status: ok・partial、または止まった理由
 */
export async function syncLibrary(o) {
  const out = { status: 'ok', added: 0, sent: 0, failed: 0, full: false, big: /** @type {string[]} */ ([]) };
  const stop = (/** @type {string} */ status) => ({ ...out, status });
  const listed = await o.media.list({ signal: o.signal });
  if (listed.status !== 'ok') return stop(listed.status);
  const remote = listed.entries.filter((/** @type {any} */ e) => KINDS.includes(e.kind) && e.checked !== false);
  const remoteSha = new Set(remote.map((/** @type {any} */ e) => e.sha256.slice(7)));

  /** この端末のもの: 指紋 → 送るもの */
  const mine = new Map();
  /** 中身が同じかを見る鍵 */
  const sames = new Set();
  for (const e of await o.local.list()) {
    if (e.kind === 'item') {
      const p = await packItem(e.type, e.item);
      sames.add(p.same);
      mine.set(p.sha256, { kind: 'item', same: p.same, name: e.type + '-' + String(e.item.name || '') + '.json', blob: async () => new Blob([p.bytes]) });
    } else { sames.add(e.kind + ':' + e.sha256); mine.set(e.sha256, { kind: e.kind, same: e.kind + ':' + e.sha256, name: e.name, blob: e.blob }); }
  }
  const remember = (/** @type {string} */ sha, /** @type {string} */ same) => { o.seen.add('file:' + sha); o.seen.add(same); };

  const get = remote.filter((/** @type {any} */ e) => { const sha = e.sha256.slice(7); return !mine.has(sha) && !o.seen.has('file:' + sha) && !(e.kind !== 'item' && o.seen.has(e.kind + ':' + sha)); });
  const put = [...mine].filter(([sha]) => !remoteSha.has(sha) && !o.removed?.has(sha));
  for (const [sha, m] of mine) if (remoteSha.has(sha)) remember(sha, m.same);
  const total = get.length + put.length;
  let done = 0, inRow = 0;
  const step = () => { done++; if (o.onProgress) o.onProgress(done, total); };
  const failed = () => { out.failed++; return ++inRow >= MAX_FAILS; };

  for (const e of get) {
    if (o.signal && o.signal.aborted) return stop('cancelled');
    const sha = e.sha256.slice(7);
    if (e.size > MAX_SYNC_FILE_BYTES) { out.big.push(e.name); step(); continue; }
    const dest = memoryDest(), r = await o.media.download({ id: e.id, dest, signal: o.signal });
    if (r.status !== 'ok') { if (STOP.has(r.status) || failed()) return stop(r.status); step(); continue; }
    let added = 'invalid', same = e.kind + ':' + sha;
    try {
      if (e.kind === 'item') {
        const data = JSON.parse(new TextDecoder().decode(dest.bytes()));
        if (data && data.format === ITEM_FORMAT && data.item && typeof data.item === 'object') {
          same = (await packItem(data.type, data.item)).same;
          if (sames.has(same) || o.seen.has(same)) { remember(sha, same); step(); continue; }
          added = await o.local.addItem(data.type, data.item);
        }
      } else added = await o.local.addFile(e.kind, new Blob([dest.bytes()]), e.name);
    } catch (_) { added = 'invalid'; }
    // 足せないもの（件数の上限・空き不足・読めない形）は、数えるだけで先へ進む（この端末の分を送るのは止めない）
    if (added === 'added') { out.added++; sames.add(same); remember(sha, same); } else { out.failed++; if (added === 'full') out.full = true; }
    inRow = 0;
    step();
  }

  for (const [sha, m] of put) {
    if (o.signal && o.signal.aborted) return stop('cancelled');
    const blob = await m.blob();
    if (!blob) { if (failed()) return stop('partial'); step(); continue; }
    if (blob.size > MAX_SYNC_FILE_BYTES) { out.big.push(m.name); step(); continue; }
    const source = { size: blob.size, read: async (/** @type {number} */ a, /** @type {number} */ b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()) };
    const r = await o.media.upload({ source, name: m.name, kind: m.kind, sha256: sha, allowUnknownSpace: true, signal: o.signal, ...(m.kind === 'item' ? { mimeType: 'application/json' } : {}) });
    if (DONE.has(r.status)) { out.sent++; inRow = 0; remember(sha, m.same); } else if (STOP.has(r.status) || failed()) return stop(r.status);
    step();
  }
  if (out.failed) out.status = 'partial';
  return out;
}
