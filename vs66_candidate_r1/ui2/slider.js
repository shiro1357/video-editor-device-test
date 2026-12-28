// スライダー（目盛り＋数字入力）の部品（VS-65）。表示は textContent と value だけ。
// 動かしている間は数字をそろえるだけで、指を離した（change）ときに 1 回だけ知らせる。呼ぶ側はそこで命令を 1 つ出すので、「元に戻す」1 回になる。

/**
 * @param {Document} doc
 * @param {{id: string, label: string, min: number, max: number, step?: number, unit?: string, onCommit: (value: number) => void}} o
 */
export function createSlider(doc, o) {
  const el = doc.createElement('div'), name = doc.createElement('span'), range = doc.createElement('input'), num = doc.createElement('input');
  el.className = 'bx-row';
  name.className = 'bx-name';
  name.textContent = o.label + (o.unit ? '（' + o.unit + '）' : '');
  range.type = 'range'; range.id = o.id; num.type = 'number'; num.id = o.id + 'Num'; num.inputMode = 'decimal';
  for (const i of [range, num]) { i.min = String(o.min); i.max = String(o.max); i.step = String(o.step ?? 1); i.setAttribute('aria-label', o.label); }
  el.append(name, range, num);
  /** 入れていない値がある（この間は、set で上書きしない） */
  let dirty = false, shown = 0;
  const clamp = (/** @type {number} */ v) => Math.max(Number(range.min), Math.min(Number(range.max), v));
  function commit() {
    if (!dirty) return;
    dirty = false;
    const text = num.value.trim(), v = Number(text);
    if (text === '' || !Number.isFinite(v)) { num.value = range.value = String(shown); return; }
    const next = clamp(v);
    num.value = range.value = String(next);
    if (next !== shown) { shown = next; o.onCommit(next); }
  }
  range.addEventListener('input', () => { dirty = true; num.value = range.value; });
  num.addEventListener('input', () => { dirty = true; if (num.value.trim() !== '' && Number.isFinite(Number(num.value))) range.value = String(clamp(Number(num.value))); });
  for (const i of [range, num]) i.addEventListener('change', () => { dirty = true; commit(); });
  return {
    el, commit,
    /** 入れていない値を捨てる（選んでいるものが替わったとき）。 */
    drop() { dirty = false; },
    /** @param {number} v 編集データの値 @param {{disabled?: boolean, min?: number, max?: number}} [p] */
    set(v, p = {}) {
      if (p.min !== undefined) range.min = num.min = String(p.min);
      if (p.max !== undefined) range.max = num.max = String(p.max);
      range.disabled = num.disabled = !!p.disabled;
      if (dirty) return;
      shown = v;
      // 数字の欄には、範囲の外の値（ほかの画面で入れたもの）もそのまま出す
      range.value = String(clamp(v));
      num.value = String(v);
    }
  };
}
