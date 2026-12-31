// 素材の小さな絵の控え（この端末だけ。素材の中身の指紋で覚えるので、消して取り込み直しても残る）。
// 画面の CSP（img-src 'self' blob:）に合わせて、表示は blob: の URL にする。読み書きに失敗しても、ほかの動きは止めない。

export const THUMB_KEY = 'ui2.thumbs/1';
/** 覚える数の上限（古いものから捨てる。実験的な初期値）。 */
export const THUMB_MAX = 150;

/** 指紋の組。編集データの指紋（sizeBytes・sha256）と、保存庫の印（size・sha256）のどちらからでも同じ値。 @param {any} x */
export const thumbKey = x => (x && typeof x.sha256 === 'string' ? x.sha256.replace(/^sha256:/, '').toLowerCase() + ':' + (x.sizeBytes ?? x.size) : '');

/** @param {() => Storage} [getStorage] */
export function createThumbCache(getStorage = () => window.localStorage) {
  const read = () => { try { const v = JSON.parse(getStorage().getItem(THUMB_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
  const all = () => new Map(read().filter((/** @type {any} */ x) => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string'));
  /** @param {string} key @returns {string} */
  const data = key => /** @type {string} */ (all().get(key) || '');
  /** @param {string} key @param {HTMLCanvasElement} canvas */
  function set(key, canvas) {
    if (!key) return;
    try {
      const url = canvas.toDataURL('image/jpeg', 0.6), map = all();
      map.delete(key); map.set(key, url);
      const list = [...map].slice(-THUMB_MAX);
      for (;;) {
        try { getStorage().setItem(THUMB_KEY, JSON.stringify(list)); return; } catch (e) { if (list.length < 2) return; list.splice(0, Math.ceil(list.length / 2)); }
      }
    } catch (_) { /* 絵は控えない */ }
  }
  /** 控えた絵の img。無ければ null。 @param {string} key */
  function image(key) {
    const url = data(key);
    if (!url.startsWith('data:image/jpeg;base64,')) return null;
    try {
      const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0));
      const src = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })), img = document.createElement('img');
      img.className = 'thumb'; img.alt = '';
      img.onload = img.onerror = () => URL.revokeObjectURL(src);
      img.src = src;
      return img;
    } catch (_) { return null; }
  }
  return { set, image, has: (/** @type {string} */ key) => data(key) !== '' };
}
