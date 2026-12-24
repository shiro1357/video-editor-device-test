// 端末ごとの設定（編集データには入れない）。「削除したら自動で詰める」（D-014・D-053）と、「編集を開いている途中」の印。
// localStorage が使えない・読めない・書けないときは、既定のオンで動く（例外を外へ出さない）。
export const RIPPLE_KEY = 'editor.ripple/1';

/**
 * @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void}} getStorage 取り出すだけで例外になる環境があるので関数で受け取る
 */
export function createRippleSetting(getStorage) {
  let value = true;
  try { value = getStorage().getItem(RIPPLE_KEY) !== 'off'; } catch (_) { value = true; }
  return {
    get: () => value,
    /** @param {boolean} on */
    set(on) {
      value = !!on;
      try { getStorage().setItem(RIPPLE_KEY, value ? 'on' : 'off'); return true; } catch (_) { return false; }
    }
  };
}

export const OPENING_KEY = 'editor.opening/1';
/**
 * 「編集を開いている途中」の印。開いている途中で落ちると残るので、次に開いたとき、自動では開かない（開くたびに落ちるのを防ぐ）。
 * 印は画面ごとに分ける（owner）。ほかの画面が、今まさに開いている途中の印を、「止まった」と間違えないように。
 * localStorage が使えないときは、印が無いものとして動く。
 * @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void, removeItem: (k: string) => void, length?: number, key?: (i: number) => string|null}} getStorage
 * @param {string} [owner] この画面の印
 */
export function createOpeningMark(getStorage, owner = '') {
  const name = (/** @type {string} */ who) => (who === '' ? OPENING_KEY : OPENING_KEY + ':' + who);
  /** もう閉じた画面が残した印（left で見つけたもの） @type {string[]} */ let found = [];
  /** 印を残した画面（この画面を除く。'' は、前の版が残した、画面の分からない印）。 @returns {string[]} */
  function owners() {
    try {
      const s = getStorage(), out = s.getItem(OPENING_KEY) !== null ? [''] : [];
      for (let i = 0; typeof s.key === 'function' && i < (s.length || 0); i++) { const k = s.key(i); if (k && k.startsWith(OPENING_KEY + ':') && k !== name(owner)) out.push(k.slice(OPENING_KEY.length + 1)); }
      return out;
    } catch (_) { return []; }
  }
  return {
    owners,
    /** 開いている途中で止まった印が残っているか。 @param {string[]} [alive] まだ開いている画面（その印は数えない） */
    left(alive = []) { found = owners().filter(w => w === '' || !alive.includes(w)); return found.length > 0; },
    set() { try { getStorage().setItem(name(owner), '1'); } catch (_) { /* 印なしで続ける */ } },
    clear() { for (const w of new Set([owner, '', ...found])) { try { getStorage().removeItem(name(w)); } catch (_) { /* 印なしで続ける */ } } found = []; }
  };
}
