// 左の「メディア」の上に出す「このプロジェクト」（VS-77）: 今の編集の素材の一覧。押すと末尾に足す（音は、今ある「BGM に使う」と同じ）。
// 動画と画像は editor/page.js の窓口（window.__editorV5.appendMaterial）、音は下の保存庫の一覧のボタンを押す。表示は textContent だけ。
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const make = (/** @type {string} */ tag, /** @type {string} */ text = '') => { const e = document.createElement(tag); e.textContent = text; return /** @type {any} */ (e); };

const box = make('div'), list = make('ul');
box.className = 'vs77-materials'; box.id = 'vs77Materials'; box.hidden = true; list.id = 'vs77MaterialList';
box.append(make('h2', 'このプロジェクト'), list);
document.querySelector('section[data-view="media"]')?.prepend(box);

const PREFIX = 'media-store:';
const storeRow = (/** @type {string} */ id) => /** @type {any} */ ([...document.querySelectorAll('#storeList .store-item[data-id]')].find(li => /** @type {any} */ (li).dataset.id === id));
const ACTIONS = /** @type {const} */ ({ video: '末尾に足す', image: '末尾に足す', audio: 'BGM に使う' });
/** 同じ保存庫のファイルは 1 行にする。 @param {any} project */
function materials(project) {
  const seen = new Map();
  for (const a of project.assets) if (typeof a.storageRef === 'string' && a.storageRef.startsWith(PREFIX) && !seen.has(a.storageRef)) seen.set(a.storageRef, a);
  return [...seen.values()];
}
let busy = false;
/** @param {any} asset */
async function add(asset) {
  if (busy) return;
  const id = asset.storageRef.slice(PREFIX.length);
  if (asset.kind === 'audio') { storeRow(id)?.querySelector('.use-bgm')?.click(); return; }
  busy = true; shown = '';
  try { await /** @type {any} */ (window).__editorV5.appendMaterial(id); } finally { busy = false; shown = ''; }
}
let shown = '';
function tick() {
  requestAnimationFrame(tick);
  if ($('below').dataset.view !== 'media') return;
  const e = edit(), all = e ? materials(e.session.project) : [];
  // 名前は、下の保存庫の一覧と同じ番号にする
  const rows = all.map(a => { const li = storeRow(a.storageRef.slice(PREFIX.length)); return { asset: a, there: !!li, name: li ? li.querySelector('.name').textContent : a.displayName }; });
  const key = JSON.stringify([busy, rows.map(r => [r.asset.id, r.name, r.there])]);
  if (key === shown) return;
  shown = key;
  box.hidden = !rows.length;
  list.replaceChildren(...rows.map(r => {
    const li = make('li'), b = make('button'), action = ACTIONS[/** @type {'video'} */ (r.asset.kind)];
    b.type = 'button'; b.className = 'btn'; b.dataset.kind = r.asset.kind; b.disabled = busy || !r.there;
    b.append(make('span', r.name), make('small', r.there ? '＋ ' + action : '保存庫にありません'));
    b.addEventListener('click', () => { void add(r.asset); });
    li.append(b);
    return li;
  }));
}
tick();
