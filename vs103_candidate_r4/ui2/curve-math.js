// 進み方の曲線の、計算だけの部分（VS-98）。DOM に触らない。ease は undefined（まっすぐ）・'hold'・[x1, y1, x2, y2]。
/** 反転: だんだん速い動きを、だんだん遅い動きに。 @param {any} ease */
export const flipEase = ease => (Array.isArray(ease) ? [1 - ease[2], 1 - ease[3], 1 - ease[0], 1 - ease[1]].map(v => Math.round(v * 100) / 100 + 0) : ease);

/** 全部の間を、同じ進み方にした点の並び（最後の点の進み方は使われないので、そのまま）。変わらなければ null。 @param {readonly any[]} points @param {any} ease */
export function applyToAll(points, ease) {
  const next = points.map((p, i) => {
    if (i === points.length - 1) return { ...p };
    const { ease: _old, ...rest } = p;
    return ease === undefined ? rest : { ...rest, ease: Array.isArray(ease) ? [...ease] : ease };
  });
  return next.every((p, i) => JSON.stringify(p.ease) === JSON.stringify(points[i].ease)) ? null : next;
}

/** 欄に出す名前。カードと同じなら、その名前。直したら「…（変更あり）」。 @param {any} ease @param {readonly {name: string, ease: any}[]} cards @param {string} [from] 直す前のカード */
export function nameOf(ease, cards, from) {
  const card = cards.find(c => JSON.stringify(c.ease) === JSON.stringify(ease));
  return card ? card.name : from ? from + '（変更あり）' : '自由なカーブ';
}

/** 曲線の線（SVG の d）。 @param {any} c 配列か 'hold'（無ければまっすぐ） @param {(u: number) => number} X @param {(v: number) => number} Y */
export function curvePath(c, X, Y) {
  if (c === 'hold') return 'M' + X(0) + ' ' + Y(0) + 'H' + X(1) + 'V' + Y(1);
  const [x1, y1, x2, y2] = Array.isArray(c) ? c : [0, 0, 1, 1];
  return 'M' + X(0) + ' ' + Y(0) + 'C' + X(x1) + ' ' + Y(y1) + ' ' + X(x2) + ' ' + Y(y2) + ' ' + X(1) + ' ' + Y(1);
}
