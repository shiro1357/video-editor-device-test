// 左の「グラフィック」（VS-94。承認した見本の「グラフィックを足す」）: 図形と、自分の画像（ステッカー）を重ねる。
// 図形は端末の中で透ける PNG を作り、「写真を重ねる」と同じ命令（addOverlayImage）で足す（「元に戻す」1 回）。
import { newOverlayTransform } from '../editor/overlay-plan.js';
import { newTextTime } from '../editor/text-plan.js';
import { messageFor } from '../editor/messages.js';
import { blockedReason } from './dry-run.js';
import { DEFAULT_SHAPE, SHAPES } from './shape-draw.js';
import { createShapeControls, el, lineIcon, shapeAsset } from './shape-controls.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const w = /** @type {any} */ (window);
const edit = () => w.__editorPage?.get();
/** 見本の絵（星・矩形・円は見本と同じ） @type {Record<string, string>} */
const ICONS = {
  rect: 'M3 6h18v12H3z', circle: 'M12 3a9 9 0 100 18 9 9 0 000-18z', arrow: 'M4 12h15M13 6l6 6-6 6', line: 'M4 19L20 5', balloon: 'M4 5h16v11h-9l-4 4v-4H4z',
  star: 'M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2 6.4 20.3l1.2-6.3L3 9.6l6.3-.8z', image: 'M3 5h18v14H3zM12 8.5v7M8.5 12h7'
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

/** @param {any} shape */
async function add(shape) {
  const e = edit();
  if (busy) return;
  if (!e) { say(messageFor('IMAGE_NEEDS_EDIT')); return; }
  busy = true; say('図形を作っています…');
  try {
    const asset = await shapeAsset({ ...spec, shape });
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
const controls = createShapeControls({ id: 'grNew', withShape: false, onChange: next => { spec = next; } });
controls.set(spec);
const shapePage = el('div', {}, shapes, el('h3', {}, '次に足す図形の色'), controls.el);
const stickerPage = el('div', { hidden: '' }, el('div', { class: 'gr-grid' }, card('grSticker', ICONS.image, '自分の画像', () => $('photoAddBtn').click())), el('p', { class: 'muted' }, '背景が透けている PNG は、透けたまま重なります。'));
const chips = [['グラフィック', shapePage], ['ステッカー', stickerPage]].map(([name, target], i) => {
  const b = el('button', { type: 'button', class: 'gr-chip', id: i ? 'grChipSticker' : 'grChipShape', 'aria-pressed': String(!i) }, /** @type {string} */ (name));
  b.addEventListener('click', () => { for (const c of chips) c.b.setAttribute('aria-pressed', String(c.b === b)); shapePage.hidden = target !== shapePage; stickerPage.hidden = target !== stickerPage; });
  return { b };
});
const view = document.querySelector('section[data-view="graphic"]');
// 前からある「画像を足す」「写真を重ねる」は、下にそのまま残す
view?.prepend(el('div', { class: 'gr-chips' }, ...chips.map(c => c.b)), status, shapePage, stickerPage, el('h3', {}, '写真'));
