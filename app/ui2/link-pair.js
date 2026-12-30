// 縦と横のように組になった 2 つの数値の欄を、鎖の図でつなぐ（比の固定・解除）。図を押すと切り替わる。
// ここは見た目と入・切だけを持つ。固定が入のときに相手の値を合わせるのは、呼ぶ側の仕事。表示は DOM の要素と SVG だけ。
import { svgIcon } from './cards.js';

const LINK = 'M9.5 14.5l5-5M11 7l1-1a4 4 0 015.7 5.7l-2.2 2.2M13 17l-1 1a4 4 0 01-5.7-5.7l2.2-2.2';
const UNLINK = 'M14 6.5l.8-.8a4 4 0 015.7 5.7l-.8.8M10 17.5l-.8.8a4 4 0 01-5.7-5.7l.8-.8M8 5l1 3M5 8l3 1M16 19l-1-3M19 16l-3-1';

/**
 * @param {Document} doc
 * @param {{id: string, label: string, first: HTMLElement, second: HTMLElement, linked?: boolean, onToggle?: (linked: boolean) => void}} o
 *   first・second: createSlider の el（この順に並べて、el の中へ移す）
 */
export function createLinkPair(doc, o) {
  const el = doc.createElement('div'), bracket = doc.createElement('span'), button = doc.createElement('button');
  el.className = 'lk-pair';
  bracket.className = 'lk-bracket';
  bracket.setAttribute('aria-hidden', 'true');
  button.type = 'button'; button.id = o.id; button.className = 'lk-btn';
  let linked = o.linked !== false;
  const on = svgIcon(doc, LINK), off = svgIcon(doc, UNLINK);
  button.append(on, off);
  function draw() {
    button.setAttribute('aria-pressed', String(linked));
    button.setAttribute('aria-label', o.label + (linked ? '（固定中。押すと解除）' : '（解除中。押すと固定）'));
    button.title = o.label + (linked ? '：固定中' : '：解除中');
    on.style.display = linked ? '' : 'none'; off.style.display = linked ? 'none' : '';
    el.classList.toggle('lk-off', !linked);
  }
  /** 固定している比（1 つ目 ÷ 2 つ目）。丸めた値から毎回作り直すと、少しずつずれるので覚えておく @type {number|null} */
  let kept = null;
  button.addEventListener('click', () => { linked = !linked; kept = null; draw(); o.onToggle?.(linked); });
  el.append(o.first, o.second, bracket, button);
  draw();
  return {
    el, button, linked: () => linked,
    /** 今の 2 つの値に対する比。覚えた比と丸めの分しか違わなければ、覚えた方を返す（ほかで値を変えたあとは、今の値から作る）。 @param {number} a @param {number} b */
    ratio(a, b) {
      if (kept === null || Math.abs(a - kept * b) > 2 * Math.max(1, kept)) kept = a / b;
      return kept;
    }
  };
}

/**
 * 比を保って、幅と高さを使える範囲（偶数・最小・最大・画素の上限）に収める。
 * @param {'width'|'height'} key 入れた側 @param {number} value @param {number} ratio 幅 ÷ 高さ @param {{min: number, max: number, pixels: number}} limit
 */
export function fitSize(key, value, ratio, limit) {
  let width = key === 'width' ? value : value * ratio, height = key === 'width' ? value / ratio : value;
  const down = Math.min(1, limit.max / width, limit.max / height, Math.sqrt(limit.pixels / (width * height)));
  const up = Math.max(1, limit.min / (width * down), limit.min / (height * down));
  const even = (/** @type {number} */ v) => Math.max(limit.min, Math.min(limit.max, 2 * (down < 1 ? Math.floor(v / 2 + 1e-6) : Math.round(v / 2))));
  width = even(width * down * up); height = even(height * down * up);
  return { width, height };
}
