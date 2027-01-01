// プロジェクト設定と新規作成（VS-71）。画面の比率・はめ込み・背景は、COMMANDS_V5 の setFormat を window.__editorV5 で呼ぶだけ（1 回の操作が「元に戻す」1 回）。
// 置いてある文字・写真の位置と大きさは、変えない（仕様どおり）。画面の外に出るときは、知らせるだけ。コマの速さは、新しく作るときにだけ選べる（選ばなければ 1 本目の動画で決まる）。
// 表示は textContent だけ。比率の一覧・大きさの決め方・上限は、実験的な初期値。
import { textBox } from '../overlay/layout.js';
import { CUSTOM_PIXELS_MAX, CUSTOM_SIDE_MAX, CUSTOM_SIDE_MIN, isCustomSize } from '../export/settings.js';
import { createSlider } from './slider.js';
import { createLinkPair, fitSize } from './link-pair.js';
import { dress } from './cards.js';
import { DEFAULT_DESTINATION, DESTINATIONS } from '../cloud-store/destinations.js';
import { isBackgroundColor } from '../project/background.js';
import { NAME_LIMIT } from '../edit-store/constants.js';

/** 比率の一覧（横 : 縦）。 */
export const RATIOS = Object.freeze([[16, 9], [9, 16], [1, 1], [4, 3], [4, 5], [1.85, 1], [2, 1], [2.35, 1], [2.39, 1]]);
export const ratioName = (/** @type {readonly number[]} */ r) => r[0] + ':' + r[1];

const even = (/** @type {number} */ n) => Math.max(CUSTOM_SIDE_MIN, Math.min(CUSTOM_SIDE_MAX, 2 * Math.round(n / 2)));

/** 背景の色の決まった候補（自由な色も選べる。実験的な初期値） */
export const BACKGROUND_PRESETS = Object.freeze([['#ffffff', '白'], ['#d0342c', '赤'], ['#ffd60a', '黄'], ['#34c759', '緑'], ['#1f4fd8', '青']]);

/**
 * 比率から画面の大きさ（偶数）。基準の長い辺 L・短い辺 S（1 本目の動画の大きさ）に収まる、いちばん大きい大きさ。
 * @param {readonly number[]} ratio @param {number} long @param {number} short @returns {{width: number, height: number}}
 */
export function sizeForRatio([rw, rh], long, short) {
  const r = Math.max(rw, rh) / Math.min(rw, rh);
  let s = Math.min(short, long / r);
  if (s * s * r > CUSTOM_PIXELS_MAX) s = Math.sqrt(CUSTOM_PIXELS_MAX / r);
  const a = even(s);
  let b = even(s * r);
  if (a * b > CUSTOM_PIXELS_MAX) b -= 2;
  return rw >= rh ? { width: b, height: a } : { width: a, height: b };
}

/** 画面の外にはみ出している文字・重ねた写真の数。 @param {{texts: readonly any[], photos: readonly any[], size: {width: number, height: number}}} s */
export function outsideCounts(s) {
  const { width: sw, height: sh } = s.size;
  const out = (/** @type {number} */ x, /** @type {number} */ w, /** @type {number} */ full) => Math.abs(x) + w / 2 > full / 2 + 1;
  const texts = s.texts.filter(t => {
    const box = textBox(t.clip, s.size), p = t.clip.transform;
    return out(p.positionX, box.width, sw) || out(p.positionY, box.height, sh);
  }).length;
  const photos = s.photos.filter(b => {
    const p = b.clip.transform, k = Math.min(sw / b.asset.width, sh / b.asset.height);
    return out(p.positionX, b.asset.width * k * p.scaleX, sw) || out(p.positionY, b.asset.height * k * p.scaleY, sh);
  }).length;
  return { texts, photos };
}

/** 新規プロジェクトのコマの速さの選び方（null は 1 本目の動画に合わせる） */
const FRAME_RATES = Object.freeze([null, 24, 30, 60]);
/** 前回「新規プロジェクト」で作った時の設定を覚える鍵（この端末の localStorage。名前は覚えない） */
export const LAST_NEW_KEY = 'new-project-last';

/**
 * 覚えた文字列から、新規プロジェクトの初めの設定を作る。無い・読めない・使えない値は、その項目だけ初めの値。名前は毎回空。
 * @param {string|null} text
 */
export function firstNewSettings(text) {
  /** @type {any} */ let last = null;
  try { last = JSON.parse(text || 'null'); } catch (_) { /* 壊れていたら、初めの値 */ }
  last = last || {};
  const ratio = Array.isArray(last.ratio) && RATIOS.find(r => r[0] === last.ratio[0] && r[1] === last.ratio[1]) || null;
  const custom = !ratio && last.custom && isCustomSize(last.custom.width, last.custom.height) ? { width: last.custom.width, height: last.custom.height } : null;
  return {
    name: '', ratio, custom,
    fit: last.fit === 'cover' ? 'cover' : 'contain',
    background: last.background === 'transparent' || isBackgroundColor(last.background) ? last.background : 'black',
    frameRate: FRAME_RATES.includes(last.frameRate) ? /** @type {number|null} */ (last.frameRate) : null,
    destination: DESTINATIONS.some(d => d.id === last.destination) ? /** @type {string} */ (last.destination) : DEFAULT_DESTINATION
  };
}

// ---- ここから画面 ----
if (typeof document !== 'undefined') start();

function start() {
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  const v5 = () => /** @type {any} */ (window).__editorV5;
  const page = () => /** @type {any} */ (window).__editorPage;
  const cloud = () => /** @type {any} */ (window).__editorCloud;
  const make = (/** @type {string} */ tag, /** @type {string} */ cls = '', /** @type {string} */ text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return /** @type {any} */ (e); };
  const button = (/** @type {string} */ id, /** @type {string} */ label, /** @type {string} */ cls = '') => { const b = make('button', 'btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.id = id; return b; };
  const setText = (/** @type {any} */ e, /** @type {string} */ v) => { if (e.textContent !== v) e.textContent = v; };
  const press = (/** @type {any} */ b, /** @type {boolean} */ on) => { if (b.getAttribute('aria-pressed') !== String(on)) b.setAttribute('aria-pressed', String(on)); };
  const say = (/** @type {string} */ t) => { $('message').classList.add('note'); setText($('message'), t); };
  const open = (/** @type {string} */ view) => { const d = $('below'); if (d.dataset.view !== view) /** @type {any} */ (document.querySelector('[data-open="' + view + '"]')).click(); };

  /** 次に始める編集の設定。null は「新規プロジェクト」をしていない。ratio が null なら動画に合わせる（カスタムは custom） */
  let next = /** @type {{name: string, ratio: readonly number[]|null, custom: {width: number, height: number}|null, fit: string, background: string, frameRate: number|null, destination: string}|null} */ (null);
  /** 「始める」を押した時点の編集の目印。null は押していない @type {{mark: object|null}|null} */ let armed = null;

  // ---- 設定の欄 ----
  const settings = /** @type {any} */ (document.querySelector('#below section[data-view="settings"]'));
  settings.querySelector('h2 + p.muted').hidden = true; // 「解像度などの設定は、まだありません」
  const panel = make('div', 'pj');
  panel.id = 'pjPanel';
  const head = make('h3', '', '画面'); head.id = 'pjHead';
  const note = make('p', 'muted'); note.id = 'pjNote';
  const ratios = make('div', 'pj-grid'); ratios.setAttribute('role', 'group'); ratios.setAttribute('aria-label', '画面の比率');
  const asVideo = button('pjAsVideo', '動画に合わせる', 'pj-wide');
  const ratioButtons = RATIOS.map(r => { const b = button('pjRatio-' + ratioName(r).replace(':', '-'), ratioName(r)); b.addEventListener('click', () => pickRatio(r)); return b; });
  const customButton = button('pjCustom', 'カスタム');
  ratios.append(asVideo, ...ratioButtons, customButton);
  const sizeText = make('p', 'pj-value'); sizeText.id = 'pjSize';
  const customBox = make('div', 'pj-custom'); customBox.id = 'pjCustomBox';
  const sliderOf = (/** @type {string} */ id, /** @type {string} */ label, /** @type {(v: number) => void} */ commit) => {
    const s = createSlider(document, { id, label, min: CUSTOM_SIDE_MIN, max: CUSTOM_SIDE_MAX, step: 2, unit: 'px', onCommit: commit });
    customBox.append(s.el);
    return s;
  };
  const width = sliderOf('pjWidth', '幅', v => pickSize({ width: v }));
  const height = sliderOf('pjHeight', '高さ', v => pickSize({ height: v }));
  // 鎖が固定中は、今の比を保って相手も変える
  const ratioLink = createLinkPair(document, { id: 'pjRatioLock', label: '画面の比を固定', first: width.el, second: height.el });
  customBox.append(ratioLink.el);
  const fitRow = make('div', 'bx-buttons'); fitRow.setAttribute('role', 'group'); fitRow.setAttribute('aria-label', '画面への合わせ方');
  const fitContain = button('pjContain', '全体を表示'), fitCover = button('pjCover', '画面を埋める');
  fitRow.append(fitContain, fitCover);
  const bgRow = make('div', 'bx-buttons'); bgRow.setAttribute('role', 'group'); bgRow.setAttribute('aria-label', '背景');
  const bgBlack = button('pjBlack', '黒'), bgClear = button('pjClear', '透明');
  const bgColor = button('pjColor', '色');
  bgRow.append(bgBlack, bgClear, bgColor);
  const colorRow = make('div', 'cd-row pj-colors'); colorRow.setAttribute('role', 'group'); colorRow.setAttribute('aria-label', '背景の色');
  const swatches = BACKGROUND_PRESETS.map(([value, name]) => {
    const b = button('pjColor-' + value.slice(1), '');
    b.setAttribute('aria-label', '背景 ' + name); b.dataset.color = value;
    dress(b, name, { color: value });
    b.addEventListener('click', () => pickBackground(value));
    return b;
  });
  const freeColor = make('input', 'tp-color'); freeColor.type = 'color'; freeColor.id = 'pjFreeColor'; freeColor.value = BACKGROUND_PRESETS[0][0];
  freeColor.setAttribute('aria-label', '背景の自由な色');
  freeColor.addEventListener('change', () => pickBackground(freeColor.value));
  colorRow.append(...swatches, freeColor);
  let colorOpen = false;
  const bgNote = make('p', 'muted', '透明の背景は、プレビューと書き出した動画では黒になります（動画には透明がありません）。');
  const rate = make('p', 'pj-value'); rate.id = 'pjRate';
  // 新規のときだけ選べる（見本の HomeNew と同じ並び。null は 1 本目の動画に合わせる）
  const rateRow = make('div', 'bx-buttons pj-rates'); rateRow.setAttribute('role', 'group'); rateRow.setAttribute('aria-label', 'フレームレート');
  const rateButtons = FRAME_RATES.map(fps => {
    const b = button('pjFps-' + (fps || 'video'), fps ? String(fps) : '動画と同じ');
    b.addEventListener('click', () => { if (next) { next.frameRate = fps; drawn = ''; } });
    rateRow.append(b);
    return { b, fps };
  });
  const rateHead = make('h3', '', 'フレームレート');
  const outside = make('p', 'warn'); outside.id = 'pjOutside'; outside.hidden = true;
  const actions = make('div', 'bx-buttons'); actions.id = 'pjNewActions';
  const pickMedia = button('pjPickMedia', '作成する（素材を選ぶ）', 'main'), cancel = button('pjCancel', 'やめる');
  actions.append(pickMedia, cancel);
  // 名前（新規のときだけ。空なら「編集」）
  const nameBox = make('div', 'pj-name');
  const nameLabel = make('label', '', 'プロジェクト名'); nameLabel.htmlFor = 'pjName';
  const nameInput = make('input'); nameInput.type = 'text'; nameInput.id = 'pjName'; nameInput.maxLength = NAME_LIMIT; nameInput.autocomplete = 'off'; nameInput.placeholder = '名前を入れる';
  nameInput.addEventListener('input', () => { if (next) next.name = nameInput.value; });
  nameInput.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter' && !e.isComposing) nameInput.blur(); });
  nameBox.append(nameLabel, nameInput);
  panel.append(head, nameBox, note, ratios, sizeText, customBox, make('h3', '', '画面への合わせ方'), fitRow, make('h3', '', '背景'), bgRow, colorRow, bgNote, rateHead, rateRow, rate, outside, actions);
  settings.querySelector('h2').after(panel);
  // 保存先（プロジェクトごと）。新規のときに選び、あとから変えることもできる
  const destHead = make('h3', '', '保存先');
  const destRow = make('div', 'bx-buttons'); destRow.id = 'pjDestination'; destRow.setAttribute('role', 'group'); destRow.setAttribute('aria-label', '保存先');
  const destButtons = DESTINATIONS.map(d => {
    const b = button('pjDest-' + d.id, d.label);
    b.addEventListener('click', () => { if (next) next.destination = d.id; else cloud().setDestination(d.id); drawn = ''; });
    destRow.append(b);
    return { b, id: d.id };
  });
  const destNote = make('p', 'muted'); destNote.id = 'pjDestNote';
  // ドライブに自動で同期（プロジェクトごと・端末ごと。新規の間は出さない）
  const syncBox = make('input'); syncBox.type = 'checkbox'; syncBox.id = 'pjAutoSync';
  const syncRow = make('label', 'toggle'); syncRow.id = 'pjAutoSyncRow'; syncRow.append(syncBox, make('span', '', 'ドライブに自動で同期（この端末の設定）'));
  syncBox.addEventListener('change', () => { const s = editing(); if (s) void cloud().setAutoSync(s.project.projectId, syncBox.checked).then(() => { drawn = ''; }); drawn = ''; });
  // 上の帯のドライブのボタンの横にも、同じスイッチを置く
  const headSync = document.getElementById('ui2AutoSync'), headBox = /** @type {HTMLInputElement|null} */ (document.getElementById('ui2AutoSyncBox'));
  headBox?.addEventListener('change', () => { const s = editing(); if (s) void cloud().setAutoSync(s.project.projectId, headBox.checked).then(() => { drawn = ''; }); drawn = ''; });
  note.after(destHead, destRow, destNote, syncRow);
  // 新規の間は、一覧の右の欄に出す（見本の HomeNew）。比率の形の見本を上に付ける
  const preview = make('div', 'pj-preview'), shape = make('div'); shape.id = 'pjShape'; preview.append(shape);
  syncRow.after(preview);
  let customOpen = false;

  /** 1 本目の動画の大きさ（無ければ今の画面の大きさ） @param {any} s */
  function base(s) {
    const v = s.project.assets.find((/** @type {any} */ x) => x.kind === 'video')?.videoStreams?.[0];
    const { width: w, height: h } = v && v.width && v.height ? v : s.size;
    return { long: Math.max(w, h), short: Math.min(w, h) };
  }
  const editing = () => (next ? null : page().get()?.session || null);
  const fitOf = (/** @type {any} */ s) => { const p = s.project, q = p.sequences.find((/** @type {any} */ x) => x.id === p.activeSequenceId); return { fit: q.fit || 'contain', background: q.background || 'black' }; };
  /** @param {Record<string, any>} input */
  const send = input => { void v5().apply('setFormat', input).then(() => { drawn = ''; }); };
  /** 今の値と同じなら、何もしない（「元に戻す」を増やさない）。 @param {Record<string, any>} input */
  function change(input) {
    const s = editing();
    if (!s) return;
    const now = { ...s.size, ...fitOf(s) };
    if (Object.entries(input).some(([k, v]) => /** @type {any} */ (now)[k] !== v)) send(input);
  }
  /** @param {readonly number[]} r */
  function pickRatio(r) {
    customOpen = false;
    if (next) { next.ratio = r; next.custom = null; drawn = ''; return; }
    const s = editing();
    if (s) { const b = base(s); change(sizeForRatio(r, b.long, b.short)); }
    drawn = '';
  }
  /** @param {{width?: number, height?: number}} part */
  function pickSize(part) {
    const s = editing(), now = next ? next.custom || { width: 1920, height: 1080 } : s && s.size;
    if (!now) return;
    let want = { ...now, ...part };
    const key = part.width !== undefined ? 'width' : 'height';
    if (ratioLink.linked()) want = fitSize(key, /** @type {number} */ (part[key]), ratioLink.ratio(now.width, now.height), { min: CUSTOM_SIDE_MIN, max: CUSTOM_SIDE_MAX, pixels: CUSTOM_PIXELS_MAX }); // 比を保って、使える大きさに収める
    want.width = 2 * Math.round(want.width / 2); want.height = 2 * Math.round(want.height / 2);
    drawn = '';
    if (!isCustomSize(want.width, want.height)) { say('その解像度は使えません（' + CUSTOM_SIDE_MIN + '〜' + CUSTOM_SIDE_MAX + ' の偶数で、縦×横は ' + CUSTOM_PIXELS_MAX.toLocaleString('en-US') + ' 画素まで）。'); return; }
    if (next) { next.custom = want; next.ratio = null; } else change(want);
  }
  asVideo.addEventListener('click', () => { if (next) { next.ratio = null; next.custom = null; customOpen = false; drawn = ''; } });
  customButton.addEventListener('click', () => { customOpen = true; if (next) { next.custom = next.custom || { width: 1920, height: 1080 }; next.ratio = null; } drawn = ''; });
  for (const [b, key, v] of /** @type {const} */ ([[fitContain, 'fit', 'contain'], [fitCover, 'fit', 'cover'], [bgBlack, 'background', 'black'], [bgClear, 'background', 'transparent']])) {
    b.addEventListener('click', () => { if (key === 'background') { colorOpen = false; drawn = ''; } if (next) { /** @type {any} */ (next)[key] = v; drawn = ''; } else change({ [key]: v }); });
  }
  /** @param {string} value '#rrggbb' */
  function pickBackground(value) {
    colorOpen = true; drawn = '';
    if (next) next.background = value; else change({ background: value });
  }
  bgColor.addEventListener('click', () => { colorOpen = true; drawn = ''; });
  // 数字の欄から抜けずに、ほかのボタンを押したら、先に入れる
  document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button, a')) { width.commit(); height.commit(); } }, true);

  // ---- 新規プロジェクト ----
  const newButton = button('pjNewBtn', '＋ 新規プロジェクト', 'main pj-new');
  $('libraryNewBtn').after(newButton); // 前からある「新しく作る」は project.css で隠す
  const cancelNew = () => { next = null; armed = null; customOpen = false; colorOpen = false; drawn = ''; };
  const readLast = () => { try { return localStorage.getItem(LAST_NEW_KEY); } catch (_) { return null; } };
  newButton.addEventListener('click', () => {
    cancelNew();
    next = firstNewSettings(readLast());
    colorOpen = isBackgroundColor(next.background);
    nameInput.value = '';
  });
  /** 右の欄を外へ滑らせてから、やめる（project-home.css の home-slide-out）。動きを出さないときは、すぐ */
  cancel.addEventListener('click', () => {
    const side = $('homeNew');
    if (!side || panel.parentNode !== side || matchMedia('(prefers-reduced-motion: reduce)').matches) { cancelNew(); return; }
    const closing = next;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      side.classList.remove('closing'); side.removeEventListener('animationend', ended);
      if (next === closing) cancelNew();
    };
    const ended = (/** @type {Event} */ e) => { if (e.target === side) finish(); };
    side.addEventListener('animationend', ended);
    setTimeout(finish, 500); // 動きの終わりが知らされないとき
    side.classList.add('closing');
  });
  pickMedia.addEventListener('click', async () => {
    const want = next;
    pickMedia.disabled = true;
    const cleared = await v5().clearForNew().finally(() => { pickMedia.disabled = false; });
    if (!cleared || next !== want || !next) return; // 待つ間に「やめる」などを押した
    open('media');
    say('素材を選んで「追加」を押すと、決めた画面の設定で始まります。');
  });
  // 「始める」で開いた編集だけに当てる。ほかの道（続き・一覧・ファイル・ドライブ）で開いたら、やめる
  document.addEventListener('click', e => {
    const id = e.target instanceof Element ? e.target.closest('button')?.id : undefined;
    // 保存先は、編集が開く前に知らせる（開いてからだと、ドライブに送り始めることがある）
    if (id === 'startBtn' || id === 'startGoBtn') { cloud()?.armNew(next ? next.destination : null); v5().nameNext(next ? next.name : null); }
    if (!next || !id) return;
    if (id === 'startBtn' || id === 'startGoBtn') armed = { mark: page().get()?.mark || null };
    else if (['resumeBtn', 'previousBtn', 'openFileBtn', 'startResumeBtn', 'startFileBtn', 'startDriveBtn', 'cloudListBtn'].includes(id) || e.target instanceof Element && e.target.closest('.library-open, #cloudList')) cancelNew();
  }, true);

  async function applyNext(/** @type {any} */ e) {
    const want = /** @type {NonNullable<typeof next>} */ (next), s = e.session;
    cancelNew();
    try { const { name: _, ...keep } = want; localStorage.setItem(LAST_NEW_KEY, JSON.stringify(keep)); } catch (_) { /* 覚えられなくても、作れる */ }
    const b = base(s);
    const size = want.custom || (want.ratio ? sizeForRatio(want.ratio, b.long, b.short) : s.size);
    const now = { ...s.size, ...fitOf(s) }, all = { width: size.width, height: size.height, fit: want.fit, background: want.background };
    const fps = want.frameRate && !(s.frameRate.num === want.frameRate && s.frameRate.den === 1) ? want.frameRate : null;
    if (!fps && Object.entries(all).every(([k, v]) => /** @type {any} */ (now)[k] === v)) return;
    const r = await v5().apply('setFormat', fps ? { ...all, frameRate: fps } : all);
    if (r.ok) say('決めた画面の設定にしました（「元に戻す」で動画の大きさに戻ります）。');
  }

  // ---- 毎フレーム ----
  let drawn = '', drawnProject = /** @type {any} */ (null);
  function tick() {
    requestAnimationFrame(tick);
    const e = page().get();
    if (next && armed && e && e.mark !== armed.mark && page().idle()) void applyNext(e);
    const s = editing();
    const project = s ? s.project : null;
    const home = !!next && $('below').dataset.view === 'list', side = $('homeNew');
    if (side) {
      if (home && panel.parentNode !== side) side.append(panel);
      else if (!home && panel.parentNode === side) settings.querySelector('h2').after(panel);
      if (side.hidden === home) side.hidden = !home;
    }
    preview.hidden = !home;
    const destination = next ? next.destination : cloud()?.destination();
    const autoSync = s && cloud()?.hasClientId() ? cloud().autoSync(s.project.projectId) : null;
    const key = JSON.stringify([next, customOpen, colorOpen, !!s, home, destination, autoSync]);
    if (key === drawn && project === drawnProject) return;
    drawn = key; drawnProject = project;
    if (headSync && headBox) { headSync.hidden = autoSync === null || destination !== 'drive'; if (autoSync !== null) headBox.checked = autoSync; }
    panel.hidden = !next && !s;
    if (panel.hidden) return;
    const now = next ? { fit: next.fit, background: next.background } : fitOf(s);
    setText(head, next ? '新規プロジェクト' : '画面');
    if (next) {
      const c = next.custom, r = next.ratio || (c ? [c.width, c.height] : [16, 9]), a = r[0] / r[1], w = Math.min(250, 150 * a);
      shape.style.width = w + 'px'; shape.style.height = w / a + 'px';
      shape.classList.toggle('clear', next.background === 'transparent');
      shape.style.background = isBackgroundColor(next.background) ? next.background : '';
      setText(shape, c ? c.width + '×' + c.height : next.ratio ? ratioName(next.ratio) : '動画に合わせる');
    }
    setText(note, next ? 'ここで決めてから、素材を選んで始めます。' : '変えても、置いてある文字・写真の位置と大きさは動きません。');
    for (const x of destButtons) press(x.b, x.id === destination);
    setText(destNote, DESTINATIONS.find(d => d.id === destination)?.ready === false ? 'NAS はまだ準備中です。この端末にだけ保存し、ドライブには送りません。' : 'ドライブに送るのは、「ドライブ」の欄で使い始めているときだけです。');
    syncRow.hidden = !!next || autoSync === null || destination !== 'drive';
    if (autoSync !== null) syncBox.checked = autoSync;
    asVideo.hidden = !next;
    actions.hidden = !next;
    nameBox.hidden = !next;
    let size = /** @type {{width: number, height: number}|null} */ (null);
    if (next) size = next.custom; else size = s.size;
    const matched = !s ? (next && next.ratio ? ratioName(next.ratio) : '') : RATIOS.map(ratioName).find((n, i) => { const x = sizeForRatio(RATIOS[i], base(s).long, base(s).short); return x.width === s.size.width && x.height === s.size.height; }) || '';
    const custom = customOpen || (next ? !!next.custom : !matched);
    ratioButtons.forEach((b, i) => press(b, !custom && ratioName(RATIOS[i]) === matched));
    press(customButton, custom);
    press(asVideo, !!next && !next.ratio && !next.custom);
    setText(sizeText, size ? '解像度 ' + size.width + ' × ' + size.height : next && next.ratio ? '解像度は、1 本目の動画に合わせて決まります。' : '解像度は、1 本目の動画と同じになります。');
    customBox.hidden = !custom;
    if (custom && size) { width.set(size.width); height.set(size.height); }
    press(fitContain, now.fit === 'contain'); press(fitCover, now.fit === 'cover');
    const colored = isBackgroundColor(now.background), showColors = colored || colorOpen;
    press(bgBlack, now.background === 'black' && !colorOpen); press(bgClear, now.background === 'transparent' && !colorOpen); press(bgColor, showColors);
    colorRow.hidden = !showColors;
    for (const b of swatches) press(b, b.dataset.color === now.background);
    if (colored) freeColor.value = now.background;
    rateRow.hidden = rateHead.hidden = !next;
    rate.hidden = !!next;
    for (const x of rateButtons) press(x.b, !!next && next.frameRate === x.fps);
    setText(rate, s ? 'フレームレート ' + Math.round(s.frameRate.num / s.frameRate.den * 1000) / 1000 + ' fps（始めたあとは変えられません。書き出すときには選べます）' : '');
    const over = s ? outsideCounts({ texts: s.texts, photos: s.photos, size: s.size }) : { texts: 0, photos: 0 };
    outside.hidden = !over.texts && !over.photos;
    setText(outside, '画面の外にはみ出しています: ' + [over.texts && '文字 ' + over.texts + ' 個', over.photos && '重ねた写真 ' + over.photos + ' 枚'].filter(Boolean).join('、') + '。位置を直すか、「元に戻す」で戻せます。');
  }
  tick();
}
