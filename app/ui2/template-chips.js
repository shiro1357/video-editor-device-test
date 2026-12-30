// テンプレートの分類を選ぶ丸いボタン（モックの .chip）。はじめは「すべて」。
/** @param {string} id @param {readonly string[]} titles @param {(title: string) => void} onPick 空の文字は「すべて」 */
export function chipFilter(id, titles, onPick) {
  const row = document.createElement('div');
  row.className = 'tpl-chips'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', '分類');
  const buttons = ['', ...titles].map((title, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tpl-chip'; b.id = id + '-' + i; b.textContent = title || 'すべて';
    b.setAttribute('aria-pressed', String(!i));
    b.addEventListener('click', () => { for (const x of buttons) x.setAttribute('aria-pressed', String(x === b)); onPick(title); });
    return b;
  });
  row.append(...buttons);
  return row;
}
