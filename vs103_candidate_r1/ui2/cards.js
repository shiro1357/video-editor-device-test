// 絵のカードで選ぶ欄（VS-97）。承認した見本（Edit.dc.html）の .card・.pic・.cap と同じ形で、横に送って選ぶ。
// 選んだあとの処理は持たない: 今の選ぶ欄（select）に値を入れて change を送るか、渡された関数を呼ぶだけ。表示は textContent と SVG だけ。

const SVG = 'http://www.w3.org/2000/svg';
/** 線の絵（24×24）。 @param {Document} doc @param {string} d */
export function svgIcon(doc, d) {
  const svg = doc.createElementNS(SVG, 'svg'), path = doc.createElementNS(SVG, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'cd-icon');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
/** 見本の線の絵（OD）。見本に無い形（ひし形・左向き・上向きなど）は、同じ描き方で足した。 */
export const ICONS = Object.freeze({
  plus: 'M12 5v14M5 12h14',
  none: 'M12 4a8 8 0 100 16 8 8 0 000-16zM6.5 6.5l11 11',
  pen: 'M4 20l3-9 7-7 6 6-7 7zM4 20l6-6M11 11.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z',
  rectangle: 'M3 6h18v12H3z', ellipse: 'M12 3a9 9 0 100 18 9 9 0 000-18z', triangle: 'M12 4l9 16H3z', diamond: 'M12 3l9 9-9 9-9-9z',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z',
  heart: 'M12 20S3 14.5 3 8.8C3 6 5 4 7.6 4c2 0 3.5 1.2 4.4 2.8C12.900 5.2 14.4 4 16.4 4 19 4 21 6 21 8.8 21 14.5 12 20 12 20z',
  screen: 'M3 5h18v14H3zM12 8a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM7 19c0-6 10-6 10 0', dropper: 'M14 4l6 6M17 7L6 18l-3 3 1-4L15 6M9 11l4 4',
  stereo: 'M7 8a4 4 0 100 8 4 4 0 000-8zM17 8a4 4 0 100 8 4 4 0 000-8z', left: 'M7 8a4 4 0 100 8 4 4 0 000-8zM7 11v2M17 8v8', right: 'M17 8a4 4 0 100 8 4 4 0 000-8zM17 11v2M7 8v8', swap: 'M4 9h15l-4-4M20 15H5l4 4',
  fade: 'M3 19L21 5v14z', 'slide-right': 'M3 12h15M13 6l6 6-6 6', 'slide-left': 'M21 12H6M11 6l-6 6 6 6', 'slide-down': 'M12 3v15M6 13l6 6 6-6', 'slide-up': 'M12 21V6M6 11l6-6 6 6',
  zoom: 'M10 4a6 6 0 100 12 6 6 0 000-12zM15 15l6 6M7 10h6M10 7v6', bounce: 'M3 18c2-10 5-10 7 0 2-7 4-7 5 0 1-4 3-4 5 0', wiggle: 'M3 12c2-7 4-7 6 0s4 7 6 0 4-7 6 0', pulse: 'M3 12h5l2-7 4 14 2-7h5',
  spin: 'M20 12a8 8 0 11-3-6.200M17 2v5h-5', typewriter: 'M4 7V5h10v2M9 5v14M6 19h6M19 4v16', flow: 'M12 4v10M8 8l4-4 4 4M5 19c4-3 10 3 14 0'
});

/** @typedef {{icon?: string, blend?: string, color?: string, text?: string, font?: string, stroke?: string}} Picture icon: ICONS の名前。blend: 2 つの丸の重なり。color: 色そのもの。text: 見本の字（font: 字体、stroke: ふちの色） */
/**
 * カードの絵。
 * @param {Document} doc @param {Picture} p
 */
export function picture(doc, p) {
  const pic = doc.createElement('span');
  pic.className = 'cd-pic'; pic.setAttribute('aria-hidden', 'true');
  if (p.color) pic.style.background = p.color;
  else if (p.blend) {
    const pair = doc.createElement('span'), a = doc.createElement('i'), b = doc.createElement('i');
    pic.classList.add('cd-light'); pair.className = 'cd-pair';
    b.style.mixBlendMode = p.blend;
    pair.append(a, b); pic.append(pair);
  } else if (p.text) {
    const t = doc.createElement('span');
    t.className = 'cd-text'; t.textContent = p.text;
    if (p.font) t.style.fontFamily = p.font;
    if (p.stroke) { t.style.setProperty('-webkit-text-stroke', '2px ' + p.stroke); t.style.color = p.stroke === '#000000' ? '#fff' : '#17191d'; }
    pic.append(t);
  } else pic.append(svgIcon(doc, /** @type {any} */ (ICONS)[p.icon || ''] || 'M5 5h14v14H5z'));
  return pic;
}
/** ボタンの中身を、絵と名前にする。 @param {HTMLElement} b @param {string} name @param {Picture} p */
export function dress(b, name, p) {
  const cap = b.ownerDocument.createElement('span');
  b.classList.remove('btn'); b.classList.add('cd-card');
  cap.className = 'cd-cap'; cap.textContent = name;
  b.replaceChildren(picture(b.ownerDocument, p), cap);
}
/** @param {Document} doc @param {string} id @param {string} name @param {Picture} p @param {() => void} onPick */
export function card(doc, id, name, p, onPick) {
  const b = doc.createElement('button');
  b.type = 'button'; b.id = id; b.setAttribute('aria-pressed', 'false');
  dress(b, name, p);
  b.addEventListener('click', onPick);
  return b;
}
/** 横に送る並び。 @param {Document} doc @param {string} label @param {Element[]} cards */
export function cardRow(doc, label, cards) {
  const row = doc.createElement('div');
  row.className = 'cd-row'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
  row.append(...cards);
  return row;
}
/**
 * 今の選ぶ欄（select）を、カードにする。select は見えない形で残し、カードを押すと値を入れて change を送る（処理は今のまま）。
 * @param {HTMLSelectElement} select @param {string} label @param {(value: string) => Picture} pictureOf
 * @param {Record<string, () => void>} [other] 値の代わりに、ほかのことをするカード @param {Record<string, string>} [names] カードの名前を短くするもの
 */
export function cardsOf(select, label, pictureOf, other = {}, names = {}) {
  const doc = select.ownerDocument;
  const cards = [...select.options].map(o => ({ o, b: card(doc, select.id + '-' + (o.value || 'none'), names[o.value] || o.textContent || '', pictureOf(o.value), () => {
    if (other[o.value]) { other[o.value](); return; }
    if (select.value === o.value) return;
    select.value = o.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }) }));
  const row = cardRow(doc, label, cards.map(c => c.b));
  select.classList.add('bx-ghost'); select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
  /** 印と、押せるかどうかを、select にそろえる。 */
  const sync = () => { for (const { o, b } of cards) { b.setAttribute('aria-pressed', String(select.value === o.value)); b.disabled = o.disabled || select.disabled; b.hidden = o.hidden; } };
  sync();
  return { row, sync };
}
