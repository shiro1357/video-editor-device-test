// 書き出したファイルの置き場: OPFS の専用フォルダー exports-v1（動画の保存庫とは別）。消すのは、このフォルダーの中だけ。
// 残すのは最後の 1 本だけ。始めるときとページを開いたときに、前の出力と作りかけを消す。ただし、ほかのタブが書き出している間は何も消さない。
//   見分け方: 書き出している間は Web Locks の鍵を持つ。Web Locks が無ければ、作りかけの印（working.json）の時刻が新しいかで判断する。
export const EXPORT_DIR = 'exports-v1';
export const EXPORT_LOCK = 'exports-v1-write';
export const MARK_NAME = 'working.json';
/** 印の時刻を新しくする間隔と、これより古ければ「途中で終わった」とみなす時間（実験的な初期値）。 */
export const MARK_EVERY_MS = 10000;
export const MARK_STALE_MS = 120000;
/** 消せなかったときに、待ってからやり直す間（ミリ秒。書き込みをやめた直後の削除を、ブラウザーがまれに断る）。 */
export const REMOVE_RETRY_MS = Object.freeze([50, 100, 200, 400, 800]);

/**
 * @param {{navigator: any, newId: () => string, now?: () => number, setInterval?: (f: () => void, ms: number) => any, clearInterval?: (t: any) => void, wait?: (ms: number) => Promise<void>, dirName?: string}} o
 *   dirName: 別のフォルダーに置くとき（区間のレンダリング。app/prerender/store.js）
 */
export function createExportStore(o) {
  const nav = o.navigator, now = o.now || (() => Date.now());
  const every = o.setInterval || ((f, ms) => setInterval(f, ms)), stopEvery = o.clearInterval || (t => clearInterval(t));
  const wait = o.wait || (ms => new Promise(r => { setTimeout(r, ms); }));
  const locks = nav && nav.locks && typeof nav.locks.request === 'function' ? nav.locks : null;
  /** このページの中の順番（掃除が終わる前に書き出しを始めて「ほかの画面」と間違えない） @type {Promise<any>} */
  let queue = Promise.resolve();
  let running = false;
  const dir = async () => (await nav.storage.getDirectory()).getDirectoryHandle(o.dirName || EXPORT_DIR, { create: true });

  /** @param {any} d */
  async function markIsFresh(d) {
    try { const m = JSON.parse(await (await (await d.getFileHandle(MARK_NAME)).getFile()).text()); return typeof m.at === 'number' && Math.abs(now() - m.at) < MARK_STALE_MS; } catch (_) { return false; }
  }
  /** @param {any} d */
  async function writeMark(d) {
    try { const w = await (await d.getFileHandle(MARK_NAME, { create: true })).createWritable(); await w.write(JSON.stringify({ at: now() })); await w.close(); } catch (_) { /* 印なしで続ける */ }
  }

  /** 鍵を持って fn を動かす。ほかの画面が持っていれば動かさない。 @template T @param {() => Promise<T>} fn @returns {Promise<{ran: true, value: T}|{ran: false}>} */
  function locked(fn) {
    const p = queue.then(async () => {
      if (locks) return locks.request(EXPORT_LOCK, { mode: 'exclusive', ifAvailable: true }, async (/** @type {any} */ lock) => (lock ? { ran: true, value: await fn() } : { ran: false }));
      let d = null;
      try { d = await dir(); } catch (_) { /* OPFS が使えない。印も置けない */ }
      if (d && await markIsFresh(d)) return { ran: false };
      if (!d) return { ran: true, value: await fn() };
      await writeMark(d);
      const t = every(() => { void writeMark(d); }, MARK_EVERY_MS);
      try { return { ran: true, value: await fn() }; } finally { stopEvery(t); try { await d.removeEntry(MARK_NAME); } catch (_) { /* 古くなれば無視される */ } }
    });
    queue = p.catch(() => {});
    return p;
  }
  /** フォルダーの中を空にする（鍵を持っているときだけ呼ぶ）。 */
  async function clear() {
    let removed = 0;
    try {
      const d = await dir(), names = [];
      for await (const name of d.keys()) names.push(name);
      for (const name of names) if (name !== MARK_NAME) { try { await d.removeEntry(name); removed++; } catch (_) { /* 使用中など。次の機会に消す */ } }
    } catch (_) { /* OPFS が使えない */ }
    return removed;
  }

  return {
    /** ページを開いたとき: 前の出力と作りかけを消す。ほかの画面が書き出していれば何もしない。 */
    cleanUp: async () => { try { const r = await locked(clear); return { ran: r.ran, removed: r.ran ? r.value : 0 }; } catch (_) { return { ran: false, removed: 0 }; } },
    /** 書き出し 1 回分。始める前に前の出力を消す。 @template T @param {() => Promise<T>} fn */
    async run(fn) {
      if (running) return { ran: /** @type {false} */ (false) };
      running = true;
      try { return await locked(async () => { await clear(); return fn(); }); } finally { running = false; }
    },
    /** 空き（バイト）。分からなければ null。 @returns {Promise<number|null>} */
    async freeBytes() {
      try { const e = await nav.storage.estimate(); return Number.isFinite(e.quota) && Number.isFinite(e.usage) ? Math.max(0, e.quota - e.usage) : null; } catch (_) { return null; }
    },
    /** 書き込み先を作る。OPFS に書けなければ例外。 @param {'mp4'|'mov'|'m4a'|'wav'} [ext] 拡張子 */
    async createFile(ext = 'mp4') {
      const d = await dir(), name = 'export-' + o.newId() + (['mov', 'm4a', 'wav'].includes(ext) ? '.' + ext : '.mp4'), handle = await d.getFileHandle(name, { create: true });
      /** 書き込みを閉じる・やめる処理（始めていなければ null） @type {Promise<void>|null} */ let ending = null;
      /** 閉じている最中なら終わるのを待ってから消す。断られたら、少し待ってやり直す。無ければ消せたとみなす。 */
      const remove = async () => {
        if (ending) { try { await ending; } catch (_) { /* 閉じられなくても、消してみる */ } }
        for (let i = 0; ; i++) {
          try { await d.removeEntry(name); return true; } catch (e) { if (/** @type {any} */ (e)?.name === 'NotFoundError') return true; }
          if (i >= REMOVE_RETRY_MS.length) return false;
          await wait(REMOVE_RETRY_MS[i]);
        }
      };
      let w;
      try { w = await handle.createWritable(); } catch (e) { await remove(); throw e; }
      const end = (/** @type {'close'|'abort'} */ how) => { if (!ending) { ending = Promise.resolve(w[how]()); ending.catch(() => {}); } return ending; };
      return {
        name, remove,
        /** 1 回ずつ書き終わるのを待つ（溜め込まない）。Mediabunny が鍵をかけても、abort で外から止められる。 */
        stream: new WritableStream({
          write: c => w.write(c),
          close: () => end('close'), abort: () => end('abort')
        }, { highWaterMark: 1 }),
        /** やめる。もう閉じ始めていたら、終わるのを待つだけ。 */
        abort: async () => { try { await end('abort'); } catch (_) { /* 片付け */ } },
        /** @returns {Promise<Blob>} */
        getFile: () => handle.getFile(),
        /** まだあるか（ほかの画面が次の書き出しを始めると消える）。 */
        async exists() { try { return (await (await d.getFileHandle(name)).getFile()).size > 0; } catch (_) { return false; } }
      };
    }
  };
}
