// 開く・閉じるの動き（VS-87）。今の部品は変えない: どれも hidden や data-view を書き換えるだけなので、それを見て動きを足す。
// 編集の処理は持たない。端末の「視差効果を減らす」がオンなら何も動かさない。時間は承認した見本に合わせる。
const FOLD_MS = 240, DRAWER_MS = 260;
/** 高さを伸び縮みさせる箱（折りたたみの中身、キーフレームの行） */
const FOLDS = '.ui2-fold-body, .kf-rows';
const still = matchMedia('(prefers-reduced-motion: reduce)');
/** @type {WeakMap<Element, Animation>} */
const running = new WeakMap();

/** hidden が付いた・外れた直後に呼ぶ。 @param {HTMLElement} el */
function fold(el) {
  const open = !el.hidden;
  // 閉じている途中なら、今の高さから続ける
  const now = running.has(el) ? el.getBoundingClientRect().height : null;
  running.get(el)?.cancel();
  running.delete(el);
  el.classList.toggle('mo-closing', !open);
  const full = el.offsetHeight, style = getComputedStyle(el);
  if (still.matches || !full) { el.classList.remove('mo-closing'); return; }
  const shut = { height: '0px', paddingTop: '0px', paddingBottom: '0px', boxSizing: 'border-box', overflow: 'hidden' };
  const wide = { height: full + 'px', paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, boxSizing: 'border-box', overflow: 'hidden' };
  const from = now === null ? (open ? shut : wide) : { ...(open ? shut : wide), height: now + 'px' };
  const a = el.animate([from, open ? wide : shut], { duration: FOLD_MS, easing: 'ease', fill: open ? 'none' : 'forwards' });
  running.set(el, a);
  a.onfinish = () => { running.delete(el); el.classList.remove('mo-closing'); a.cancel(); };
}
new MutationObserver(list => {
  const seen = new Set();
  for (const m of list) {
    const el = /** @type {HTMLElement} */ (m.target);
    if (seen.has(el) || !el.matches(FOLDS)) continue;
    seen.add(el); // 1 回の知らせの中の最初の値が、変わる前の値
    if ((m.oldValue !== null) !== el.hidden) fold(el);
  }
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });

// ---- 左の欄: 閉じる間も中身を出しておくために、最後に開いた中身の名前を控える ----
const drawer = /** @type {HTMLElement} */ (document.getElementById('below'));
let timer = 0, view = drawer.dataset.view || '';
if (view) drawer.dataset.shown = view;
new MutationObserver(() => {
  const next = drawer.dataset.view || '', before = view;
  view = next;
  if (next) drawer.dataset.shown = next;
  if (!next === !before) return; // 中身の入れ替えだけ（幅は変わらない）
  clearTimeout(timer);
  if (still.matches || next === 'list' || before === 'list') { delete drawer.dataset.moving; return; }
  drawer.dataset.moving = '';
  timer = setTimeout(() => { delete drawer.dataset.moving; drawer.scrollLeft = 0; }, DRAWER_MS);
}).observe(drawer, { attributes: true, attributeFilter: ['data-view'] });
