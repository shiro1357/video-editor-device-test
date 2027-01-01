// 目盛りダイヤル（VS-97）の指の動き: 1 目盛りごとの引っかかり、離したあとの慣性、最後に目盛りへ合う動き。
// 承認した見本（Edit.dc.html）の ruler()・detent()・undetent() と同じ式・同じ数。どの数も「実験的な初期値」。
// ここは値の意味を知らない。1 目盛りの値を 1 とした数（unit）と画素（px）だけを扱い、値にするのは slider.js。
// 向き: 指を左へ動かすと増え、右へ動かすと減る（ユーザーの指示。目盛りの絵は指について動く）。px は増える向きが正。

/** 指の向きを決めるまでの距離（画素） */
const SLOP_PX = 6;
/** 目盛りの間隔（画素） */
export const TICK_PX = 10;
/** 離したとき、これより速ければ流れる・これより遅くなったら止まる（画素/ミリ秒） */
const FLICK = 0.12, SLOW = 0.035;
/** 速さの減り方（ミリ秒）、目盛りへ合わせる時間（ミリ秒）、離す直前の速さを見る長さ（ミリ秒） */
const FADE_MS = 300, SETTLE_MS = 160, HISTORY_MS = 90;

/** 指の動き → 目盛りに引っかかる動き。 @param {number} px */
export function detent(px) {
  const n = Math.floor(px / TICK_PX), f = px / TICK_PX - n;
  return (n + f - 0.72 * Math.sin(2 * Math.PI * f) / (2 * Math.PI)) * TICK_PX;
}
/** detent の逆（つかんだ所から、とばずに動き出すため）。 @param {number} px */
export function undetent(px) {
  let a = px - TICK_PX, b = px + TICK_PX;
  for (let i = 0; i < 28; i++) { const m = (a + b) / 2; if (detent(m) < px) a = m; else b = m; }
  return (a + b) / 2;
}
/** 1 目盛りの値あたりの画素: 範囲が広いほど細かい。 @param {number} units 範囲（目盛りの値の数） */
export const pxPerUnit = units => Math.max(1.2, Math.min(6, 500 / units));

/**
 * @typedef {{lo: number, hi: number, at: number, snap: (unit: number) => number}} Scale 動かし始めたときの範囲と今の位置（unit）。snap: 止まってよい位置に合わせる
 * @param {HTMLElement} el 目盛りの箱
 * @param {{scale: () => Scale|null, paint: (px: number) => void, slide: (unit: number) => void, end: () => void, cancel: () => void}} o
 *   scale: 動かせないときは null。paint: 目盛りの絵。slide: 途中の値。end: 止まった（1 回）。cancel: 縦に送ったなど、無かったことにする
 */
export function createDialMotion(el, o) {
  const win = /** @type {any} */ (el.ownerDocument.defaultView);
  /** 動いている間だけある @type {(Scale & {ppu: number, px: number, moved: boolean})|null} */
  let run = null;
  /** 指が触れている間だけある @type {{id: number, x: number, y: number, across: boolean, raw: number, zoom: number, history: [number, number][], fresh: boolean}|null} */
  let finger = null;
  let raf = 0;
  /** @type {any[]} */ let watched = [];

  /** 目盛りの外を押したら、そこで終わらせる（押した先が値や選ぶ物を変える前に、値を入れる）。 @param {any} e */
  const outside = e => { if (!el.contains(e.target)) finish(); };
  function watch() {
    if (watched.length) return;
    watched = [win];
    for (const f of el.ownerDocument.querySelectorAll('iframe')) { try { if (f.contentDocument) watched.push(f.contentWindow); } catch (_) { /* ほかのサイトの枠 */ } }
    for (const w of watched) w.addEventListener('pointerdown', outside, true);
  }
  function release() {
    win.cancelAnimationFrame(raf);
    for (const w of watched) w.removeEventListener('pointerdown', outside, true);
    watched = []; run = null; finger = null;
  }
  /** @param {number} px */
  function show(px) {
    const r = /** @type {NonNullable<typeof run>} */ (run);
    r.px = Math.max(r.lo * r.ppu, Math.min(r.hi * r.ppu, px));
    r.moved = true;
    o.paint(r.px);
    o.slide(r.snap(r.px / r.ppu));
  }
  /** 今の所で終わらせる。動いていなければ何もしない。 */
  function finish() {
    if (!run) return;
    const { moved } = run;
    if (moved) o.slide(run.snap(run.px / run.ppu));
    release();
    if (moved) o.end(); else o.cancel();
  }
  /** 値を入れずにやめる（選ぶ物が替わったとき）。 */
  function abort() { if (run) { release(); o.cancel(); } }
  /** 1 コマごとに続けてよいか。画面から外れたらやめる、隠れたらそこで入れる。 */
  function alive() {
    if (!run) return false;
    if (!el.isConnected) { abort(); return false; }
    if (!el.getClientRects().length) { finish(); return false; }
    return true;
  }
  function settle() {
    const r = /** @type {NonNullable<typeof run>} */ (run), from = r.px, to = r.snap(from / r.ppu) * r.ppu, start = win.performance.now();
    const step = (/** @type {number} */ t) => {
      if (!alive()) return;
      const u = Math.max(0, Math.min(1, (t - start) / SETTLE_MS));
      show(from + (to - from) * (1 - Math.pow(1 - u, 3)));
      if (u < 1) raf = win.requestAnimationFrame(step); else finish();
    };
    raf = win.requestAnimationFrame(step);
  }

  el.addEventListener('pointerdown', (/** @type {any} */ e) => {
    if (finger || e.button !== 0) return;
    let fresh = false;
    if (run) win.cancelAnimationFrame(raf); // 流れている所をつかみ直す
    else {
      const s = o.scale();
      if (!s) return;
      const ppu = pxPerUnit(s.hi - s.lo);
      run = { ...s, ppu, px: Math.max(s.lo, Math.min(s.hi, s.at)) * ppu, moved: false };
      fresh = true;
      watch();
    }
    finger = { id: e.pointerId, x: e.clientX, y: e.clientY, across: false, raw: undetent(run.px), zoom: el.getBoundingClientRect().width / (el.offsetWidth || 1) || 1, history: [[e.timeStamp, e.clientX]], fresh };
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* もう離れている */ }
  });
  el.addEventListener('pointermove', (/** @type {any} */ e) => {
    if (!finger || e.pointerId !== finger.id) return;
    // 横か縦かが分かるまでは動かさない。縦なら一覧を送る指なので、この指では値を変えない
    if (!finger.across) {
      const mx = Math.abs(e.clientX - finger.x), my = Math.abs(e.clientY - finger.y);
      if (my >= SLOP_PX && my > mx) { if (finger.fresh) abort(); else { finger = null; settle(); } return; }
      if (mx < SLOP_PX / 2 || mx < my) return;
      finger.across = true;
    }
    const h = finger.history;
    h.push([e.timeStamp, e.clientX]);
    while (h.length > 2 && e.timeStamp - h[0][0] > HISTORY_MS) h.shift();
    if (e.clientX !== finger.x || run?.moved) show(detent(finger.raw - (e.clientX - finger.x) / finger.zoom));
  });
  el.addEventListener('pointerup', (/** @type {any} */ e) => {
    if (!finger || !run || e.pointerId !== finger.id) return;
    const { history, zoom, x, raw: start } = finger, a = history[0], b = history[history.length - 1], r = run;
    finger = null;
    if (!r.moved) { finish(); return; }
    let raw = start - (b[1] - x) / zoom, last = win.performance.now();
    let speed = e.timeStamp - b[0] > 80 ? 0 : -0.6 * (b[1] - a[1]) / zoom / Math.max(16, b[0] - a[0]);
    if (Math.abs(speed) <= FLICK) { settle(); return; }
    const step = (/** @type {number} */ t) => {
      if (!alive()) return;
      const d = Math.max(0, Math.min(40, t - last));
      last = t; raw += speed * d; speed *= Math.exp(-d / FADE_MS);
      const out = raw < r.lo * r.ppu || raw > r.hi * r.ppu;
      show(detent(raw));
      if (out || Math.abs(speed) < SLOW) settle(); else raf = win.requestAnimationFrame(step);
    };
    raf = win.requestAnimationFrame(step);
  });
  // 縦に動かしたら、ブラウザーが一覧を送り、ここには pointercancel が来る。その指で動いた分は、無かったことにする
  el.addEventListener('pointercancel', (/** @type {any} */ e) => {
    if (!finger || e.pointerId !== finger.id) return;
    if (finger.fresh) { abort(); return; }
    const back = detent(finger.raw);
    finger = null;
    show(back); settle();
  });
  return { finish, abort, active: () => run !== null };
}
