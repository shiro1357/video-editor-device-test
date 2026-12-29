// 左の「グラフィック」（VS-94。承認した見本の「グラフィックを足す」）: 図形と、自分の画像（ステッカー）を重ねる。
// 図形は端末の中で透ける PNG を作り、「写真を重ねる」と同じ命令（addOverlayImage）で足す（「元に戻す」1 回）。
import { newOverlayTransform } from '../editor/overlay-plan.js';
import { newTextTime } from '../editor/text-plan.js';
import { messageFor } from '../editor/messages.js';
import { blockedReason } from './dry-run.js';
import { DEFAULT_SHAPE, SHAPES, drawShape } from './shape-draw.js';
import { SHAPE_TEMPLATES } from './template-data.js';
import { createShapeControls, el, lineIcon, shapeAsset } from './shape-controls.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get();
/** 見本の絵（星・矩形・円は見本と同じ） @type {Record<string, string>} */
const ICONS = {
  rect: 'M3 6h18v12H3z', circle: 'M12 3a9 9 0 100 18 9 9 0 000-18z', arrow: 'M4 12h15M13 6l6 6-6 6', line: 'M4 19L20 5', balloon: 'M4 5h16v11h-9l-4 4v-4H4z',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z', image: 'M3 5h18v14H3zM12 8.5v7M8.5 12h7',
  rounded: 'M7 6h10a4 4 0 014 4v4a4 4 0 01-4 4H7a4 4 0 01-4-4v-4a4 4 0 014-4z', triangle: 'M12 4l9 16H3z', diamond: 'M12 3l9 9-9 9-9-9z',
  heart: 'M12 20S3 14.5 3 8.8C3 6 5 4 7.6 4c2 0 3.5 1.2 4.4 2.8C12.9 5.2 14.4 4 16.4 4 19 4 21 6 21 8.8 21 14.5 12 20 12 20z',
  hexagon: 'M7 4h10l5 8-5 8H7l-5-8z', burst: 'M12 2l2.6 3.4 4.2-.6-.6 4.2L22 12l-3.8 3 .6 4.2-4.2-.6L12 22l-2.6-3.4-4.2.6.6-4.2L2 12l3.8-3-.6-4.2 4.2.6z'
};
let spec = { ...DEFAULT_SHAPE }, busy = false;

const status = el('p', { class: 'muted', id: 'grStatus', role: 'status', 'aria-live': 'polite' });
const say = (/** @type {string} */ text) => { if (status.textContent !== text) status.textContent = text; };
/** @param {string} id @param {string} icon @param {string} name @param {() => void} onClick */
function card(id, icon, name, onClick) {
  const b = el('button', { type: 'button', class: 'gr-card', id }, el('span', { class: 'gr-thumb' }, lineIcon(icon)), el('span', {}, name));
  b.addEventListener('click', onClick);
  return b;
}

/** @param {any} shape @param {Partial<import('./shape-draw.js').ShapeSpec>} [look] テンプレートの色と線 */
async function add(shape, look) {
  const e = edit();
  if (busy) return;
  if (!e) { say(messageFor('IMAGE_NEEDS_EDIT')); return; }
  busy = true; say('図形を作っています…');
  try {
    const asset = await shapeAsset({ ...spec, ...look, shape });
    if (edit() !== e) return;
    if (!asset) { say('図形を作れませんでした。ほかの処理が終わってから、もう一度押してください。'); return; }
    const s = e.session, times = newTextTime(s.clampFrame(e.bridge.getFrame()), s.frameRate, s.durationUs);
    const input = { asset, clipId: 'clip-' + crypto.randomUUID(), ...times, transform: newOverlayTransform(asset, s.size) };
    const why = await blockedReason('addOverlayImage', input);
    if (why) { say(why); return; }
    const r = await w.__editorV5.apply('addOverlayImage', input, (/** @type {any} */ x, /** @type {any} */ out) => x.selectPhoto(out.clipId));
    say(r.ok ? SHAPES[/** @type {'rect'} */ (shape)].name + 'を足しました。色と形は、右の欄の「図形」で変えられます。' : messageFor(r.code));
  } catch (_) { say('図形を作れませんでした。'); } finally { busy = false; }
}

const shapes = el('div', { class: 'gr-grid', id: 'grShapes' }, ...Object.entries(SHAPES).map(([k, s]) => card('grShape-' + k, ICONS[k], s.name, () => void add(k))));
/** テンプレート: 絵は、足すときと同じ描き方で、端末の中で描く */
const templates = el('div', { id: 'grTemplates' }, ...SHAPE_TEMPLATES.flatMap(([title, list]) => [el('h3', {}, title), el('div', { class: 'gr-grid' }, ...list.map(([id, name, shape, fill, stroke, strokeWidth]) => {
  const canvas = el('canvas', { width: '124', height: '124', 'aria-hidden': 'true' }), g = canvas.getContext('2d');
  const look = /** @type {import('./shape-draw.js').ShapeSpec} */ ({ shape, fill, stroke, strokeWidth });
  if (g) drawShape(g, look, 124);
  const b = el('button', { type: 'button', class: 'gr-card', id: 'grTpl-' + id }, el('span', { class: 'gr-thumb gr-thumb-pic' }, canvas), el('span', {}, name));
  b.addEventListener('click', () => void add(shape, look));
  return b;
}))]));
const controls = createShapeControls({ id: 'grNew', withShape: false, onChange: next => { spec = next; } });
controls.set(spec);
const shapePage = el('div', {}, shapes, el('h3', {}, '次に足す図形の色'), controls.el, templates);
const stickerPage = el('div', { hidden: '' }, el('div', { class: 'gr-grid' }, card('grSticker', ICONS.image, '自分の画像', () => $('photoAddBtn').click())), el('p', { class: 'muted' }, '背景が透けている PNG は、透けたまま重なります。'));
const chips = [['グラフィック', shapePage], ['ステッカー', stickerPage]].map(([name, target], i) => {
  const b = el('button', { type: 'button', class: 'gr-chip', id: i ? 'grChipSticker' : 'grChipShape', 'aria-pressed': String(!i) }, /** @type {string} */ (name));
  b.addEventListener('click', () => { for (const c of chips) c.b.setAttribute('aria-pressed', String(c.b === b)); shapePage.hidden = target !== shapePage; stickerPage.hidden = target !== stickerPage; });
  return { b };
});
const view = document.querySelector('section[data-view="graphic"]');
// 前からある「画像を足す」「写真を重ねる」は、下にそのまま残す
view?.prepend(el('div', { class: 'gr-chips' }, ...chips.map(c => c.b)), status, shapePage, stickerPage, el('h3', {}, '写真'));
