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
 * localStorage が使えないときは、印が無いものとして動く。
 * @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void, removeItem: (k: string) => void}} getStorage
 */
export function createOpeningMark(getStorage) {
  return {
    left: () => { try { return getStorage().getItem(OPENING_KEY) !== null; } catch (_) { return false; } },
    set() { try { getStorage().setItem(OPENING_KEY, '1'); } catch (_) { /* 印なしで続ける */ } },
    clear() { try { getStorage().removeItem(OPENING_KEY); } catch (_) { /* 印なしで続ける */ } }
  };
}
