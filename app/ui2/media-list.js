// 左の「メディア」の上に出す「このプロジェクト」（VS-77）: 今の編集の素材の一覧。押すとプレビューに出る（追加は、プレビューの「追加」。ui2/media-library.js）。
// 表示は textContent だけ。
import { preview } from './media-library.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const make = (/** @type {string} */ tag, /** @type {string} */ text = '') => { const e = document.createElement(tag); e.textContent = text; return /** @type {any} */ (e); };

const box = make('div'), list = make('ul');
box.className = 'vs77-materials'; box.id = 'vs77Materials'; box.hidden = true; list.id = 'vs77MaterialList';
box.append(make('h2', 'このプロジェクト'), list);
document.querySelector('section[data-view="media"]')?.prepend(box);

const PREFIX = 'media-store:';
const storeRow = (/** @type {string} */ id) => /** @type {any} */ ([...document.querySelectorAll('#storeList .store-item[data-id]')].find(li => /** @type {any} */ (li).dataset.id === id));
/** 同じ保存庫のファイルは 1 行にする。 @param {any} project */
function materials(project) {
  const seen = new Map();
  for (const a of project.assets) if (typeof a.storageRef === 'string' && a.storageRef.startsWith(PREFIX) && !seen.has(a.storageRef)) seen.set(a.storageRef, a);
  return [...seen.values()];
}
let shown = '';
function tick() {
  requestAnimationFrame(tick);
  if ($('below').dataset.view !== 'media') return;
  const e = edit(), all = e ? materials(e.session.project) : [];
  // 名前は、下の保存庫の一覧と同じ番号にする
  const rows = all.map(a => { const li = storeRow(a.storageRef.slice(PREFIX.length)); return { asset: a, there: !!li, name: li ? li.querySelector('.name').textContent : a.displayName, file: li?.querySelector('.ml-file')?.textContent || '' }; });
  const key = JSON.stringify([rows.map(r => [r.asset.id, r.name, r.file, r.there])]);
  if (key === shown) return;
  shown = key;
  box.hidden = !rows.length;
  list.replaceChildren(...rows.map(r => {
    const li = make('li'), b = make('button');
    b.type = 'button'; b.className = 'btn'; b.dataset.kind = r.asset.kind; b.disabled = !r.there;
    const file = make('small', r.file);
    file.className = 'vs77-file';
    b.append(make('span', r.name), make('small', r.there ? 'プレビュー' : '素材一覧にありません'), ...(r.file ? [file] : []));
    b.addEventListener('click', () => { void preview(r.asset.storageRef.slice(PREFIX.length)); });
    li.append(b);
    return li;
  }));
}
tick();
