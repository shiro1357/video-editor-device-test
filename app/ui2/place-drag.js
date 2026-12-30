// 素材をドラッグしている間の、置く場所の調整と見積もり。
// - 指の下の段と時刻に写しを出す（離す前に、前後・段・位置が分かる）。置けない所は赤くして理由を出す。
// - クリップの端・マーカー・再生位置には吸い付く。指を止めると「微調整」になり、動きが 4 分の 1 になる。
// - 左右の端に寄せるとタイムラインが送られ、上下の端では段が送られる。
// - 目盛りの下の全体の波形は、置いたとしたときの形になる（新しい分は色を変える）。
// 置き方の計算は editor/place.js の 1 つだけ（見えたとおりに置かれる）。数値は「実験的な初期値」。
import { frameToUs } from '../edit-core/index.js';
import { clipIn, placeInProject } from '../editor/place.js';
import { frameToX, usToFramePos, xToFrame } from '../editor/strip-math.js';
import { jumpTo } from './keyframes.js';
import { pickSnap, rowsOf } from './track-rows.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const v5 = () => /** @type {any} */ (window).__editorV5;
const edit = () => /** @type {any} */ (window).__editorPage?.get();
const wave = () => /** @type {any} */ (window).__ui2Wave;
const make = (/** @type {string} */ cls) => { const e = document.createElement('div'); e.className = cls; e.hidden = true; document.body.append(e); return e; };
const query = (/** @type {string} */ q) => /** @type {HTMLElement} */ (document.querySelector(q));

/** 指を止めてから微調整になるまで（ms） */
const FINE_AFTER_MS = 600;
/** 微調整の間の、指の動きに対する進み方 */
const FINE_RATE = 0.25;
/** これより速く動かすと、微調整をやめる（px / ms） */
const FAST_PX_MS = 0.9;
/** 端から、この距離まで寄せるとタイムラインを送る（px） */
const EDGE_PX = 40;
/** 端に寄せた間、1 回に送る量（px）と間隔（ms） */
const SCROLL_PX = 14, SCROLL_MS = 60;

const ghost = make('pl-ghost'), line = make('pl-line'), badge = make('pl-badge');

/**
 * ドラッグ 1 回分。
 * @type {null|{id: string|null, seen: number, kind: string, got: any, ready: Promise<any>, x: number, y: number, vx: number, fine: boolean, still: {x: number, y: number, at: number}, at: number, scrolled: number, raf: number, key: string, shown: any, preview: boolean}}
 */
let d = null;

const rects = () => {
  const box = query('.ui2-timeline').getBoundingClientRect(), strip = $('strip').getBoundingClientRect(), body = query('.ui2-tl-body').getBoundingClientRect();
  // 段の左の見出し（帯の上に重なる）の右端と、目盛りと波形の段の下端
  const head = document.querySelector('.tl-row-main .tl-head')?.getBoundingClientRect(), corner = document.querySelector('.tl-corner')?.getBoundingClientRect();
  return { box, strip, body, left: head ? head.right : strip.left, top: corner ? corner.bottom : body.top };
};
/** 指の下の段。段の無い所（目盛りなど）は、メイン。 @param {number} y @returns {{row: 'main'|'above'|'below'|number, el: HTMLElement}} */
function rowAt(y) {
  const main = query('.tl-row-main'), r = rects();
  const rows = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('.tl-rows > .tl-row, .tl-rows > .tl-add, .tl-rows > .tl-space')]);
  const el = y < r.top ? main : rows.find(row => { const b = row.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
  if (!el || el === main) return { row: 'main', el: main };
  // 段を足す「＋」と、その外側の空いた所は、新しい段
  if (el.classList.contains('tl-add')) return { row: el.querySelector('#tlAddBtn') ? 'above' : 'below', el };
  if (el.classList.contains('tl-space')) return { row: el === el.parentElement?.firstElementChild ? 'above' : 'below', el };
  return { row: Number(el.dataset.lane), el };
}
const viewNow = () => ({ ...edit().bridge.view(), width: rects().strip.width });
/** 画面の横の位置 → 置き始める時刻。端は 0 と動画の終わりで止める。 @param {number} x @param {number} lengthUs @param {boolean} snap */
function timeAt(x, lengthUs, snap) {
  const s = edit().session, rate = s.frameRate, view = viewNow();
  const raw = xToFrame(x - rects().strip.left, view);
  let frame = Math.max(0, Math.round(raw));
  if (snap) {
    const seq = s.project.sequences.find((/** @type {any} */ q) => q.id === s.project.activeSequenceId);
    const clips = [...seq.videoTracks, ...seq.audioTracks, ...(seq.textTracks || [])].flatMap((/** @type {any} */ t) => t.clips);
    const at = (/** @type {number} */ us) => usToFramePos(us, rate);
    const targets = [0, ...(d?.scrolled ? [] : [s.clampFrame(edit().bridge.getFrame())]), ...(seq.markers || []).map((/** @type {any} */ m) => at(m.timeUs)), ...clips.flatMap((/** @type {any} */ c) => [at(c.timelineStartUs), at(c.timelineEndUs)])];
    const hit = pickSnap([raw, raw + usToFramePos(lengthUs, rate)], targets, 0, view.pxPerFrame);
    if (hit !== null) frame = Math.max(0, Math.round(raw + hit));
  }
  return frameToUs(Math.min(frame, Math.max(0, s.frameCount - 1)), rate);
}
/** 写しと吸い付きに使う長さの目安（µs）。まだ開けていないときは 0。 @param {any} got */
const lengthOf = got => !got ? 0 : got.item.kind === 'video' ? got.item.durationUs : got.item.kind === 'audio' ? got.item.asset.durationUs : 5e6;

/** 置いたとしたときの結果。 @param {any} plan @param {any} got */
function tryPlace(plan, got) {
  const s = edit().session, project = s.project;
  try {
    const migration = project.schemaVersion === 1 ? { audioStreamsByAsset: got.info } : undefined;
    const r = placeInProject(project, plan, got.item, { clipId: 'clip-place-preview', trackId: 'track-place-preview', size: s.size, migration });
    return { ok: true, project: r.project, row: r.row, clip: clipIn(r.project, r.clipId) };
  } catch (e) { return { ok: false, code: /** @type {any} */ (e).code || '' }; }
}
const WHY = { OVERLAP: 'ここは別のものと重なるので置けません', TRACK_LOCKED: 'この段はロックされています', OVERLAY_LIMIT: '同じ時刻に重ねる動画は 2 本までです', OUTSIDE_MAIN: '動画の終わりより後ろには置けません' };
const whyOf = (/** @type {string} */ code) => /** @type {any} */ (WHY)[code] || 'ここには置けません';
/** 0:12.3 の形。 @param {number} us */
const clock = us => { const t = Math.round(us / 1e5); return Math.floor(t / 600) + ':' + String(Math.floor(t / 10) % 60).padStart(2, '0') + '.' + (t % 10); };
/** メインの何番目に入るか。 @param {any} project @param {number} startUs */
function between(project, startUs) {
  const s = edit().session, n = s.clips.filter((/** @type {any} */ c) => c.timelineStartUs < startUs).length, all = s.clips.length;
  return n === 0 ? '先頭（1 番の前）に入ります' : n >= all ? '末尾に入ります' : n + ' 番と ' + (n + 1) + ' 番の間に入ります';
}

/** 写し・目印・説明・波形を、今の指の場所に合わせる。 @param {boolean} force */
function draw(force = false) {
  if (!d) return;
  const r = rects(), e = edit();
  const inside = d.x >= r.box.left && d.x <= r.box.right && d.y >= r.box.top && d.y <= r.box.bottom;
  if (!inside || !e) { clear(); return; }
  const { row, el } = rowAt(d.y), len = lengthOf(d.got);
  if (d.kind === 'audio' && !d.got) { clear(); return; }
  const startUs = timeAt(d.vx, len, !d.fine);
  const key = [row, startUs, !!d.got].join();
  if (force || key !== d.key) {
    d.key = key;
    d.shown = d.got ? tryPlace({ row, startUs }, d.got) : null;
    const s = d.shown;
    if (s?.ok) { wave()?.preview(s.project, { startUs: s.clip.timelineStartUs, endUs: s.clip.timelineEndUs }); d.preview = true; }
    else if (d.preview) { wave()?.preview(null); d.preview = false; }
  }
  const s = d.shown, ok = !s || s.ok, view = viewNow(), rate = e.session.frameRate;
  const x = (/** @type {number} */ us) => r.strip.left + frameToX(usToFramePos(us, rate), view);
  // 音をメインに落とすと、下の段へ行く
  const rowEl = row === 'main' && s?.ok && s.row !== 'main' ? (document.querySelector('.tl-row[data-lane="' + s.row + '"]') || query('#tlAddBelowBtn')) : el;
  const box = rowEl.getBoundingClientRect();
  const top = Math.max(box.top, r.top), bottom = Math.min(box.bottom, r.body.bottom);
  const from = s?.ok ? s.clip.timelineStartUs : startUs, to = s?.ok ? s.clip.timelineEndUs : startUs + len;
  const left = Math.max(r.left, x(from)), right = Math.min(r.box.right, x(to));
  ghost.hidden = bottom - top < 8 || right <= left;
  if (!ghost.hidden) Object.assign(ghost.style, { transform: 'translate(' + left + 'px,' + (top + 2) + 'px)', width: (right - left) + 'px', height: (bottom - top - 4) + 'px' });
  ghost.classList.toggle('pl-bad', !ok);
  const lineX = x(from);
  line.hidden = lineX < r.left || lineX > r.box.right;
  if (!line.hidden) Object.assign(line.style, { transform: 'translate(' + lineX + 'px,' + r.top + 'px)', height: Math.max(0, r.body.bottom - r.top) + 'px' });
  const lane = s?.ok && row !== 'above' && row !== 'below' ? s.row : row;
  let text = !ok ? whyOf(s.code)
    : lane === 'main' ? (s ? between(s.project, from) : 'メイン ' + clock(from))
      : (lane === 'above' ? '新しい段（上）' : lane === 'below' ? '新しい段（下）' : 'T' + (lane > 0 ? '+' : '') + lane + ' の段') + '・' + clock(from) + ' から';
  if (ok && typeof lane === 'number' && lane < 0 && d.kind !== 'audio') text += '（メインの映像の後ろになります）';
  if (d.fine) text += '・微調整中';
  if (badge.textContent !== text) badge.textContent = text;
  badge.hidden = false;
  badge.classList.toggle('pl-bad', !ok);
  const bx = Math.max(4, Math.min(window.innerWidth - badge.offsetWidth - 4, d.x - badge.offsetWidth / 2));
  badge.style.transform = 'translate(' + bx + 'px,' + Math.max(4, r.box.top - badge.offsetHeight - 6) + 'px)';
}
function clear() {
  ghost.hidden = line.hidden = badge.hidden = true;
  if (d) { d.key = ''; d.shown = null; if (d.preview) { wave()?.preview(null); d.preview = false; } }
}
/** 毎フレーム: 指を止めたら微調整。端に寄せたら送る。 */
function tick() {
  if (!d) return;
  d.raf = requestAnimationFrame(tick);
  const e = edit(), now = performance.now();
  if (!e) return;
  const r = rects(), inside = d.x >= r.box.left && d.x <= r.box.right && d.y >= r.box.top && d.y <= r.box.bottom;
  if (!inside) return;
  const side = d.x > r.box.right - EDGE_PX ? 1 : d.x < r.left + EDGE_PX ? -1 : 0;
  if (side && now - d.at >= SCROLL_MS) {
    d.at = now; d.scrolled++;
    const frame = e.bridge.getFrame();
    jumpTo(frame + side * Math.max(1, Math.round(SCROLL_PX / e.bridge.view().pxPerFrame)));
    d.vx = d.x;
  }
  const bodyEl = query('.ui2-tl-body');
  if (d.y > r.body.bottom - EDGE_PX / 2) bodyEl.scrollTop += 4; else if (d.y > r.top && d.y < r.top + EDGE_PX / 2) bodyEl.scrollTop -= 4;
  if (!d.fine && !side && now - d.still.at >= FINE_AFTER_MS) d.fine = true;
  draw();
}

/** @param {string|null} id 素材の保存庫の id（ファイルを落とすときは null） @param {string} kind */
export function begin(id, kind) {
  end();
  if (!edit()) return;
  const own = { id, seen: 0, kind, got: null, ready: Promise.resolve(null), x: 0, y: 0, vx: 0, fine: false, still: { x: 0, y: 0, at: performance.now() }, at: 0, scrolled: 0, raf: 0, key: '', shown: null, preview: false };
  d = /** @type {any} */ (own);
  if (id !== null) own.ready = v5().prepareMaterial(id).then((/** @type {any} */ got) => { if (d === own) { d.got = got; draw(true); } return got; }, () => null);
  d.raf = requestAnimationFrame(tick);
}
/** @param {number} x @param {number} y */
export function move(x, y) {
  if (!d) return;
  const now = performance.now(), first = d.x === 0 && d.y === 0, dx = x - d.x, dt = Math.max(1, now - (d.seen || now));
  d.seen = now;
  if (first) d.vx = x;
  else {
    if (d.fine && Math.hypot(dx, y - d.y) / dt > FAST_PX_MS) d.fine = false;
    d.vx += dx * (d.fine ? FINE_RATE : 1);
    if (!d.fine && Math.abs(d.vx - x) > 0.5) d.vx += (x - d.vx) * 0.2; // 微調整でずれた分は、少しずつ指に戻す
  }
  d.x = x; d.y = y;
  if (first || Math.hypot(x - d.still.x, y - d.still.y) > 4) { if (!d.fine) d.still = { x, y, at: now }; }
  draw();
}
/** 指を離した: 指の下の段・時刻に置く。置けない所なら、理由を出して何もしない。 @param {number} x @param {number} y */
export function drop(x, y) {
  if (!d || !edit()) return;
  move(x, y);
  const own = d, row = rowAt(y).row, vx = own.vx, fine = own.fine, shown = own.shown;
  if (shown && !shown.ok) { /** @type {any} */ (window).__editorTracks?.say(whyOf(shown.code)); return; }
  // 指を離した時の場所を決めてから、開き終わるのを待つ
  const startUs = timeAt(vx, lengthOf(own.got), !fine), id = own.id;
  void own.ready.then((/** @type {any} */ got) => { if (got) void v5().placeMaterial(id, { row, startUs }); else /** @type {any} */ (window).__editorTracks?.say('この素材は置けませんでした。'); });
}
export function end() {
  if (!d) return;
  cancelAnimationFrame(d.raf);
  clear();
  d = null;
}

/** パソコンのファイルのドロップ（editor/desktop.js）。中身はまだ分からないので、置き始める位置だけを示す。 */
/** @type {any} */ (window).__ui2Place = {
  hover(/** @type {number} */ x, /** @type {number} */ y) { if (!edit()) return; if (!d) begin(null, 'video'); move(x, y); },
  leave: end,
  /** その場所の置き方。タイムラインの外なら null。 */
  planAt(/** @type {number} */ x, /** @type {number} */ y) {
    if (!edit()) return null;
    const r = rects();
    if (x < r.box.left || x > r.box.right || y < r.box.top || y > r.box.bottom) return null;
    return { row: rowAt(y).row, startUs: timeAt(x, 0, true) };
  }
};
