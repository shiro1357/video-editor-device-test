// 選んでもらったデザインの仕上げ（D-167）: ホームの案内の図、素材の欄の種類の切り替えと「まだありません」、右の欄の一覧のまとまり分け。
// 編集の処理は持たない。今の部品の並びと id は変えず、足すだけ。表示は textContent と、決め打ちの SVG だけ。
const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const make = (/** @type {string} */ tag, /** @type {string} */ cls = '', /** @type {string} */ text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return /** @type {any} */ (e); };
const NS = 'http://www.w3.org/2000/svg';
const icon = (/** @type {string} */ d) => { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); s.append(p); return s; };
const FILM = 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4';
const SCISSORS = 'M6 9a3 3 0 100-6 3 3 0 000 6zM6 21a3 3 0 100-6 3 3 0 000 6zM20 4L8.6 15.4M14.5 14.5L20 20M8.6 8.6L12 12';
const UPLOAD = 'M12 16V4M7 9l5-5 5 5M4 20h16';

// ---- ホーム: 「素材を選ぶ → 切って並べる → 書き出す」の図の隣に「新規プロジェクト」 ----
const head = document.querySelector('.home-head'), newBtn = $('pjNewBtn');
if (head && newBtn) {
  const flow = make('div', 'rf-flow');
  flow.setAttribute('role', 'img');
  flow.setAttribute('aria-label', '素材を選んで、切って並べて、書き出す');
  [[FILM, '素材を選ぶ'], [SCISSORS, '切って並べる'], [UPLOAD, '書き出す']].forEach(([d, name], i) => {
    if (i) flow.append(make('i', 'rf-road'));
    const node = make('div', 'rf-node' + (i < 2 ? ' on' : '')), box = make('span', 'rf-ico');
    box.append(icon(d));
    node.append(box, make('span', '', name));
    flow.append(node);
  });
  const hero = make('div', 'rf-hero'), go = make('div', 'rf-go');
  go.append(newBtn, make('p', '', '動画は、この端末の中で扱います。'));
  hero.append(flow, go);
  head.append(hero);
}

// ---- 素材の欄: すべて・動画・音・写真 と、空のときの案内 ----
const media = /** @type {any} */ (document.querySelector('section[data-view="media"]')), store = $('storeList');
const tabs = make('div', 'rf-tabs'), empty = make('div', 'rf-empty');
tabs.setAttribute('role', 'group');
tabs.setAttribute('aria-label', '素材の種類');
const KINDS = [['all', 'すべて'], ['video', '動画'], ['audio', '音'], ['image', '写真']];
const count = () => {
  const kind = media.dataset.mlFilter;
  const some = [...store.querySelectorAll('.store-item[data-id]')].some(li => kind === 'all' || /** @type {any} */ (li).querySelector('.ml-tile')?.dataset.kind === kind);
  if (empty.hidden !== some) empty.hidden = some;
};
const pick = (/** @type {string} */ kind) => {
  media.dataset.mlFilter = kind;
  for (const b of /** @type {any} */ (tabs.children)) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  count();
};
for (const [kind, name] of KINDS) {
  const b = make('button', '', name);
  b.type = 'button'; b.id = 'rfKind-' + kind; b.dataset.kind = kind;
  b.addEventListener('click', () => pick(kind));
  tabs.append(b);
}
const emptyIcon = make('span', 'rf-ico');
emptyIcon.append(icon(UPLOAD));
empty.append(emptyIcon, make('strong', '', 'まだありません'), make('p', '', '「素材を取り込む」で、この端末から選びます。'));
media.querySelector('.ml-import').before(tabs);
store.before(empty);
pick('all');
new MutationObserver(count).observe(store, { childList: true, subtree: true });

// ---- 右の欄: 折りたたみを、まとまりごとの 1 つの一覧にする ----
/** 「ビデオ」の節だけ見出しを付ける。並びは CSS の order（ここに無い箱は、今の並びのまま上に出る） */
const GROUPS = [['shape', '形を変える', ['transform', 'crop', 'order']], ['look', '見た目を変える', ['opacity', 'color', 'blur', 'key']], ['etc', 'そのほか', ['mask', 'track', 'replace']]];
const props = $('ui2Props'), work = $('work');
const video = /** @type {any} */ (props.querySelector('.ui2-sec[data-sec="video"]'));
const groupHeads = GROUPS.map(([key, name]) => { const p = make('p', 'rf-group', /** @type {string} */ (name)); p.dataset.group = /** @type {string} */ (key); p.hidden = true; return p; });
video.querySelector('.ui2-sec-name').after(...groupHeads);
const seen = (/** @type {any} */ e) => !!e && e.getClientRects().length > 0;
/** 1 つの一覧の、最初と最後の印。 @param {any[]} boxes 出ている順 */
function ends(boxes) {
  boxes.forEach((box, i) => { box.toggleAttribute('data-first', i === 0); box.toggleAttribute('data-last', i === boxes.length - 1); });
}
function group() {
  requestAnimationFrame(group);
  if (!work.classList.contains('props-open')) return;
  for (const sec of /** @type {any} */ (props.querySelectorAll('.ui2-sec'))) {
    const boxes = [...sec.querySelectorAll('.ui2-fold')].filter(seen);
    if (sec !== video) { ends(boxes); continue; }
    const used = new Set();
    GROUPS.forEach(([, , keys], i) => {
      const own = /** @type {string[]} */ (keys).map(k => boxes.find(b => b.dataset.fold === k)).filter(Boolean);
      own.forEach(b => used.add(b));
      ends(own);
      if (groupHeads[i].hidden === own.length > 0) groupHeads[i].hidden = !own.length;
    });
    ends(boxes.filter(b => !used.has(b)));
  }
}
group();
