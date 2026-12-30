// 絵のカードで選ぶテンプレート: 左の「エフェクト」の見た目のテンプレートと、「トランジション」のカードの絵。
// 中身は template-data.js の値だけで、絵は template-thumbs.js が端末の中で描く。編集は setLook を 1 回（「元に戻す」1 回）。
import { EFFECT_TEMPLATES, templateLook, usesTemplate } from './template-data.js';
import { drawThumbs, thumbCanvas } from './template-thumbs.js';
import { chipFilter } from './template-chips.js';
import { selectedOverlayVideo } from './keyframes.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage.get();
const drawer = $('below');

/** @param {string} tag @param {string} [className] @param {string} [text] */
function el(tag, className, text) {
  const e = /** @type {any} */ (document.createElement(tag));
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}
/** 選んでいるもの: 場面・重ねた写真・重ねた動画。 */
const picture = () => { const s = edit()?.session; return s ? s.selected() || s.selectedPhoto()?.clip || selectedOverlayVideo(s) : null; };

/** @type {{b: any, template: any}[]} */
const cards = [];
/** @param {any} template null は「なし」 */
function card(template) {
  const b = el('button', 'tpl-card');
  b.type = 'button'; b.id = 'tplFx-' + (template?.id || 'none'); b.disabled = true;
  b.setAttribute('aria-pressed', 'false');
  b.append(thumbCanvas(), el('span', '', template?.name || 'なし'));
  b.addEventListener('click', () => {
    const c = picture();
    if (!c) return;
    const same = template ? usesTemplate(c.look, template) : !c.look?.color && !c.look?.effects;
    if (!same) void w.__editorV5.apply('setLook', { clipId: c.id, look: templateLook(template) });
  });
  cards.push({ b, template });
  return b;
}

const box = el('div');
box.id = 'tplEffects';
const groups = EFFECT_TEMPLATES.map(([title, list], i) => {
  const grid = el('div', 'tpl-grid');
  grid.setAttribute('role', 'group'); grid.setAttribute('aria-label', title);
  grid.append(...(i ? [] : [card(null)]), ...list.map(card));
  const section = el('div');
  section.append(el('h3', '', title), grid);
  return { title, node: section };
});
box.append(chipFilter('tplFxChip', groups.map(g => g.title), title => { for (const g of groups) g.node.hidden = !!title && g.title !== title; }), ...groups.map(g => g.node));
$('fxEffectNote').after(box);

// ---- 切り替えのカードの絵 ----
/** @type {{b: any, canvas: HTMLCanvasElement, type: string}[]} */
const transitions = [...document.querySelectorAll('#fxTransition [id^="fxT-"]')].filter(b => b.id !== 'fxT-none').map(b => ({ b, canvas: thumbCanvas(), type: b.id.slice(4) }));

// ---- 欄を開いたときに描く。押せるかどうかと、印 ----
let effectDrawn = false, transitionDrawn = false, shown = /** @type {any[]} */ ([]);
const noGl = (/** @type {string} */ id) => !$(id).hidden;
function tick() {
  requestAnimationFrame(tick);
  const view = drawer.dataset.view;
  if (view === 'transition' && !transitionDrawn && !noGl('fxTransitionGl')) {
    transitionDrawn = true;
    for (const t of transitions) t.b.firstElementChild.replaceWith(t.canvas); // 前の小さい印は、絵に入れ替える
    drawThumbs(transitions.map(t => ({ canvas: t.canvas, transition: t.type })));
  }
  if (view !== 'effect') { shown = []; return; } // 閉じた編集をつかんだままにしない
  if (!effectDrawn && !noGl('fxEffectGl')) {
    effectDrawn = true;
    drawThumbs(cards.map(c => ({ canvas: c.b.firstElementChild, look: c.template ? { color: c.template.color, effects: c.template.effects } : undefined })));
  }
  const c = picture(), key = [c?.id || '', edit()?.session.project || null, noGl('fxEffectGl')];
  if (key.every((v, i) => v === shown[i])) return;
  shown = key;
  box.hidden = !c;
  for (const { b, template } of cards) {
    b.disabled = !c || noGl('fxEffectGl');
    b.setAttribute('aria-pressed', String(!!c && (template ? usesTemplate(c.look, template) : !c.look?.color && !c.look?.effects)));
  }
}
tick();
