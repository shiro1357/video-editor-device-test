// 書き出したファイルの置き場: OPFS の専用フォルダー hevc-probe-v1。消すのは、このフォルダーの中だけ（編集画面の保存庫などには触らない）。
// 鍵（Web Locks）を持っているページだけが、測る・消すことができる。2 つのタブで同時に解読器を開かないためでもある。
export const DIR = 'hevc-probe-v1';
export const LOCK = 'hevc-probe-v1';

/** @param {any} nav navigator */
export function createStore(nav) {
  const dir = async () => (await nav.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
  /** @type {null | (() => void)} */ let release = null;
  return {
    /** 鍵を取る。ページを閉じるまで持つ。ほかのタブが持っていれば false。Web Locks が無ければ true。 */
    async take() {
      if (release) return true;
      if (!nav.locks) { release = () => {}; return true; }
      return new Promise((resolve, reject) => {
        nav.locks.request(LOCK, { ifAvailable: true }, (/** @type {any} */ lock) => {
          if (!lock) { resolve(false); return undefined; }
          return new Promise(r => { release = () => r(undefined); resolve(true); });
        }).catch(reject);
      });
    },
    /** フォルダーを空にする（鍵を持っているときだけ）。消した数と、消せずに残った数。 */
    async clear() {
      if (!release) return { removed: 0, left: 0 };
      let removed = 0, left = 0;
      try {
        const d = await dir(), names = [];
        for await (const name of d.keys()) names.push(name);
        for (const name of names) { try { await d.removeEntry(name); removed++; } catch (_) { left++; /* 使用中。次に開いたときに消す */ } }
      } catch (_) { /* OPFS が使えない */ }
      return { removed, left };
    },
    /** @param {string} name */
    async create(name) {
      const d = await dir(), handle = await d.getFileHandle(name, { create: true });
      const remove = async () => { try { await d.removeEntry(name); } catch (_) { /* もう無い */ } };
      /** @type {any} */ let w;
      try { w = await handle.createWritable(); } catch (e) { await remove(); throw e; }
      /** 閉じる途中で中止されても、閉じ終わるまで待てるようにする（待たないと、消せずに残る） @type {Promise<void>|null} */ let ending = null;
      const end = (/** @type {'close'|'abort'} */ how) => (ending ??= w[how]());
      return {
        stream: new WritableStream({ write: c => w.write(c), close: () => end('close'), abort: () => end('abort') }, { highWaterMark: 1 }),
        abort: () => end('abort'), remove, getFile: () => handle.getFile()
      };
    }
  };
}
