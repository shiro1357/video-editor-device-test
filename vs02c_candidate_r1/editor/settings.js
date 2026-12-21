// 端末ごとの設定（編集データには入れない）。いまは「削除したら自動で詰める」（D-014・D-053）だけ。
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
