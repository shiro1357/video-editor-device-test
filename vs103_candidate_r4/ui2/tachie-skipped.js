// 立ち絵の素材のうち、使えなかったレイヤー・ファイルと、その理由（VS-91）。表示は textContent だけ。

const REASONS = /** @type {Record<string, string>} */ ({
  MASK: 'マスクが付いている', CLIPPED: '下のレイヤーでクリッピングしている', BLEND: '重ね方が「通常」ではない（乗算など）', ADJUSTMENT: '調整レイヤー・塗りつぶしレイヤー',
  EFFECT: 'レイヤー効果（影・ふちなど）が付いている', TEXT: '文字のレイヤー', SMART: 'スマートオブジェクト', FOLDER_OPACITY: '半透明', EMPTY: '何も描かれていない',
  COMPRESSION: '読めない圧縮', TOO_LARGE: '大きすぎる', BROKEN: '壊れている', NOT_PNG: 'PNG ではない', SYSTEM_FILE: 'OS が作ったファイル', ANIMATED: '動く画像', HDR: 'HDR の画像'
});
/** @typedef {{name: string, reason: string, inFolder?: boolean, visible?: boolean}} Skipped */

/** PSD で使えなかったレイヤーの 1 行。何も描かれていないものは数えない。 @param {Skipped[]|undefined} skipped */
export function unusableNote(skipped) {
  const n = (skipped || []).filter(s => s.reason !== 'EMPTY'), seen = n.filter(s => s.visible).length;
  if (!n.length) return '';
  const kinds = [...new Set(n.map(s => REASONS[s.reason] || s.reason))].join('、');
  return '使えないレイヤーが ' + n.length + ' 枚あります' + (seen ? '（うち ' + seen + ' 枚は、もとの絵で見えているもの）' : '') + '。理由: ' + kinds + '。';
}

/** 割り当ての欄に出す一覧。見えているものを先に。 @param {{skipped: Skipped[], canvas?: any, profile?: boolean}} pack @returns {HTMLElement[]} */
export function skippedList(pack) {
  /** @type {HTMLElement[]} */ const out = [];
  if (pack.profile) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'この PSD は sRGB ではない色の決まりで作られているため、色が少し違って見えることがあります。';
    out.push(p);
  }
  if (!pack.skipped.length) return out;
  const box = document.createElement('details'), title = document.createElement('summary'), list = document.createElement('ul');
  box.id = 'tcSkipped'; list.className = 'tc-skipped';
  title.textContent = (pack.canvas ? '使えないレイヤー' : '使わなかったファイル') + '（' + pack.skipped.length + '）';
  for (const s of [...pack.skipped].sort((a, b) => Number(!!b.visible) - Number(!!a.visible))) {
    const li = document.createElement('li');
    li.textContent = s.name + ' … ' + (s.inFolder ? '入っているフォルダー: ' : '') + (REASONS[s.reason] || s.reason) + (s.visible === false ? '（隠れているレイヤー）' : '');
    list.append(li);
  }
  box.append(title, list);
  out.push(box);
  return out;
}
