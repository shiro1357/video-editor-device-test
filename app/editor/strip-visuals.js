// 帯の絵（サムネイル）と音の波形（VS-15、D-071）。app/clip-visuals と帯（clip-strip.js）・編集画面（page.js）をつなぐ。
// - 帯の後ろに canvas を 1 枚だけ置き、クリップの地の色・絵・波形を描く。枠・番号・つまみは、前にある今までの要素のまま。
// - 再生・書き出し・画面が隠れている間は止める（止まっている間、この部品の解読器は 0）。
// - 作れない・描けないときは無地のまま。編集のじゃまをしない。自動でやり直さない。
// - 写真の場面（VS-26）は、その写真の小さな絵を並べる（波形の欄は出さない）。覚え書きには残さない。
// - 切り替えはこの端末にだけ覚える。オフの間は、部品も canvas も作らない。
import { createBrowserClipVisuals, forgetVisuals } from '../clip-visuals/index.js';
import { curvePieces } from './curve-strip.js';
import { createStillCache, decodeStill } from '../image/index.js';

/** 帯に出す写真の小さな絵を、同時に持つ枚数の上限。実験的な初期値。 */
export const MAX_THUMBS = 24;

export const STRIP_VISUALS_KEY = 'editor.stripVisuals/1';
/** 帯の中の置き場（CSS px。page.css の .strip.with-visuals の高さと、.strip-clip の上下 6px に合わせる。実験的な初期値）。waveBack: 波形の後ろを少し暗くする色。 */
export const LAYOUT = Object.freeze({ height: 84, top: 6, bottom: 78, radius: 5, thumbTop: 6, thumbHeight: 32, waveTop: 38, waveHeight: 40, waveColor: 'rgba(255, 255, 255, 0.9)', waveBack: 'rgba(0, 0, 0, 0.42)' });
/** 新しい画面（editor2）の低い帯（VS-87。利用者の指示で 84px の 3 分の 2）。page.css より後の ui2/layout.css の高さと合わせる。 */
export const SLIM_LAYOUT = Object.freeze({ ...LAYOUT, height: 56, top: 3, bottom: 53, thumbTop: 3, thumbHeight: 26, waveTop: 29, waveHeight: 24 });
/** 画面の細かさは 2 倍まで使う（それより細かくしても見分けられず、重くなる）。 */
const MAX_SCALE = 2;
/** 部品の返事を待つ上限（ミリ秒）。動画の読み込みなどが返ってこなくても、片付け・書き出しを止めない。解読器は、待つ前にもう閉じ始めている。 */
const WAIT_MS = 3000;

/**
 * 切り替えの値。localStorage が使えないときは、既定の「出す」で動く。
 * @param {() => {getItem: (k: string) => string|null, setItem: (k: string, v: string) => void}} getStorage
 */
export function createStripVisualsSetting(getStorage) {
  let value = true;
  try { value = getStorage().getItem(STRIP_VISUALS_KEY) !== 'off'; } catch (_) { value = true; }
  return {
    get: () => value,
    /** @param {boolean} on */
    set(on) { value = !!on; try { getStorage().setItem(STRIP_VISUALS_KEY, value ? 'on' : 'off'); } catch (_) { /* 覚えられなくても、今は切り替わる */ } }
  };
}

/** 編集データの素材の指紋 → 保存庫と同じ形（覚えたものを、保存庫の印で消せるように）。 @param {any} fp @returns {{sha256: string, size: number}|null} */
export const storeFingerprint = fp => (fp && typeof fp.sha256 === 'string' ? { sha256: 'sha256:' + fp.sha256.toLowerCase(), size: fp.sizeBytes } : null);

/**
 * @typedef {{fileOf: (assetId: string) => Blob, getProject: () => any}} Edit
 * @typedef {{clip: any, index: number, x0: number, x1: number, drawX0: number, drawX1: number}} Box
 */

/**
 * ページに 1 つ。編集を開くたびに open、終えるときに close。
 * @param {{document: any, getStorage: () => any, togglePlace: any, create?: (o: any) => any, forget?: (fp: {sha256: string, size: number}) => Promise<any>, waitMs?: number, decode?: typeof decodeStill}} o togglePlace: 切り替えを置く所（その先頭に入れる）
 */
export function createStripVisuals(o) {
  const { document: doc } = o, create = o.create || createBrowserClipVisuals, forget = o.forget || forgetVisuals;
  const setting = createStripVisualsSetting(o.getStorage);
  const layout = doc.querySelector?.('.work.ui2') ? SLIM_LAYOUT : LAYOUT;
  /** 開いている編集 @type {Edit|null} */ let edit = null;
  /** 帯の側 @type {{root: any, layer: any, redraw: () => void}|null} */ let strip = null;
  /** @type {{parts: any, canvas: any, g: any, scale: number, colors: string[], added: Set<string>, clips: any}|null} */ let live = null;
  /** 前の部品の片付け。終わるまで次を作らない（解読器を同時に 1 つに保つ） @type {Promise<any>} */ let gone = Promise.resolve();
  /** 終わるか、上限まで待つ（例外にしない）。 @param {Promise<any>} p @returns {Promise<void>} */
  const soon = p => new Promise(r => { const t = setTimeout(r, o.waitMs ?? WAIT_MS), end = () => { clearTimeout(t); r(); }; p.then(end, end); });
  /** 止めている理由 @type {Set<string>} */ const holds = new Set();

  // ---- 写真の小さな絵 ----
  const thumbs = createStillCache({ max: MAX_THUMBS });
  /** 大きな写真をまとめて解読しないように、1 枚ずつ @type {Promise<any>} */ let decoding = Promise.resolve();
  /** 作れなかった写真・作るのを頼んだ写真 */ const failedThumbs = new Set(), askedThumbs = new Set();
  /** 捨てた回数。捨てる前に頼んだ分の後始末は、何もしない */ let thumbsCleared = 0;
  const clearThumbs = () => { thumbsCleared++; thumbs.clear(); failedThumbs.clear(); askedThumbs.clear(); };
  /** 出来ていれば返す。無ければ頼んで null（出来たら描き直す）。 @param {string} assetId @param {number} height 画素 */
  function thumbOf(assetId, height) {
    const got = thumbs.peek(assetId);
    if (got || holds.size || failedThumbs.has(assetId) || askedThumbs.has(assetId)) return got;
    const e = edit, at = thumbsCleared;
    askedThumbs.add(assetId);
    decoding = decoding.then(async () => {
      if (edit !== e || !live) return;
      await thumbs.ensure(assetId, () => (o.decode || decodeStill)(/** @type {Edit} */ (e).fileOf(assetId), { width: height * 4, height }));
      if (edit === e && strip) strip.redraw();
    }).catch(() => { if (at === thumbsCleared) failedThumbs.add(assetId); }).finally(() => { if (at === thumbsCleared) askedThumbs.delete(assetId); });
    return null;
  }

  // ---- 作る・片付ける ----
  function start() {
    const e = edit, s = strip;
    if (!e || !s || !setting.get()) return;
    void gone.then(() => { if (edit === e && strip === s && !live && setting.get()) make(s); });
  }
  /** @param {NonNullable<typeof strip>} s */
  function make(s) {
    const canvas = doc.createElement('canvas'), g = canvas.getContext('2d'), view = doc.defaultView;
    if (!g) return;
    const scale = Math.min(MAX_SCALE, Math.max(1, view.devicePixelRatio || 1)), css = view.getComputedStyle(s.root);
    canvas.className = 'strip-visuals'; canvas.setAttribute('aria-hidden', 'true');
    let parts;
    try { parts = create({ createCanvas: () => doc.createElement('canvas'), thumbHeight: Math.round(layout.thumbHeight * scale), onChange: s.redraw }); } catch (_) { return; }
    for (const r of holds) void parts.pause(r);
    live = { parts, canvas, g, scale, colors: ['--clip-a', '--clip-b'].map(n => css.getPropertyValue(n).trim()), added: new Set(), clips: null };
    s.root.insertBefore(canvas, s.layer);
    s.root.classList.add('with-visuals');
    s.redraw();
  }
  /** 帯を無地に戻し、解読器・絵・開いた動画を手放す。 */
  function stop() {
    const v = live;
    if (!v) return;
    live = null;
    v.canvas.remove();
    clearThumbs();
    if (strip) { strip.root.classList.remove('with-visuals'); strip.redraw(); }
    gone = Promise.resolve(v.parts.dispose()).catch(() => {});
  }

  // ---- 止める・続ける ----
  /** 止める。解読器が閉じ終わったら返る（動いている解読器は、呼んだその場で閉じる）。 @param {string} reason */
  function hold(reason) {
    holds.add(reason);
    return soon(Promise.all([gone, live ? live.parts.pause(reason).catch(() => {}) : null]));
  }
  /** @param {string} reason */
  function release(reason) { if (holds.delete(reason) && live) { live.parts.resume(reason); if (!holds.size && strip) strip.redraw(); } }
  const onVisibility = () => { if (doc.visibilityState === 'hidden') void hold('hidden'); else { release('hidden'); if (strip) strip.redraw(); } }; // 隠れている間に canvas の中身が捨てられていても、描き直す
  doc.addEventListener('visibilitychange', onVisibility);
  onVisibility();

  // ---- 描く ----
  /** まだ渡していない素材を渡す（追加・元に戻すのあとも、ここで足りる）。 @param {any} v @param {readonly any[]} clips */
  function addMedia(v, clips) {
    v.clips = clips;
    for (const { assetId, kind } of clips) {
      if (kind === 'image' || v.added.has(assetId)) continue;
      v.added.add(assetId); // 渡せなくても、くり返さない
      const { fileOf, getProject } = /** @type {Edit} */ (edit), asset = getProject().assets.find((/** @type {any} */ a) => a.id === assetId);
      let file;
      try { file = fileOf(assetId); } catch (_) { continue; } // この素材だけ無地
      v.parts.addMedia({ key: assetId, file, fingerprint: storeFingerprint(asset && asset.fingerprint) });
    }
  }
  /** @param {any} g @param {number} x0 @param {number} x1 */
  function clipShape(g, x0, x1) {
    g.beginPath();
    if (g.roundRect) g.roundRect(x0, layout.top, x1 - x0, layout.bottom - layout.top, layout.radius); else g.rect(x0, layout.top, x1 - x0, layout.bottom - layout.top);
    g.clip();
  }
  /** @param {any} v @param {readonly Box[]} boxes @param {number} width */
  function paint(v, boxes, width) {
    const { canvas, g, scale, parts } = v, w = Math.round(width * scale), h = layout.height * scale;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; canvas.style.width = width + 'px'; canvas.style.height = layout.height + 'px'; }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, width, layout.height);
    const list = boxes.map(b => ({ mediaKey: b.clip.assetId, sourceInUs: b.clip.sourceInUs, sourceOutUs: b.clip.sourceOutUs, x: b.x0, width: b.x1 - b.x0 })); // 切る前の、本当の端
    // 速度カーブのある場面は、場所ごとに速さが違うので、小片に分けて渡す（VS-89）
    const pieces = boxes.map(b => { if (!b.clip.speedCurve) return null; const size = parts.mediaState(b.clip.assetId)?.size; return curvePieces(b, width, size ? layout.thumbHeight * size.width / size.height : undefined); });
    parts.setView({ clips: list.flatMap((c, i) => { const p = pieces[i]; return boxes[i].clip.kind === 'image' ? [] : p ? p.map(x => x.thumb) : [c]; }), viewWidth: width, tileHeight: layout.thumbHeight });
    const shown = new Set();
    boxes.forEach((b, i) => {
      if (b.x1 <= 0 || b.x0 >= width) return; // 先に作っておく分。まだ見えない
      const x0 = Math.max(b.x0, -20), x1 = Math.min(b.x1, width + 20);
      g.save();
      clipShape(g, x0, x1);
      g.fillStyle = v.colors[b.index % 2]; g.fillRect(x0, layout.top, x1 - x0, layout.bottom - layout.top);
      if (b.clip.kind === 'image') {
        // 一度に見えている写真が持てる枚数より多いときは、残りは色の箱のままにする（作っては捨てる、をくり返さないため）
        const fits = shown.has(b.clip.assetId) || shown.size < MAX_THUMBS;
        if (fits) shown.add(b.clip.assetId);
        const t = fits ? thumbOf(b.clip.assetId, Math.round(layout.thumbHeight * scale)) : null;
        if (t) {
          const tw = Math.max(1, t.width * layout.thumbHeight / t.height);
          for (let x = b.x0 + Math.max(0, Math.floor((x0 - b.x0) / tw)) * tw; x < x1; x += tw) g.drawImage(t.canvas, x, layout.thumbTop, tw, layout.thumbHeight);
        }
        g.restore();
        return;
      }
      g.fillStyle = layout.waveBack; g.fillRect(x0, layout.waveTop, x1 - x0, layout.waveHeight);
      const thumbs = { top: layout.thumbTop, height: layout.thumbHeight }, wave = { top: layout.waveTop, height: layout.waveHeight, color: layout.waveColor, fit: true };
      const mine = pieces[i];
      if (mine) for (const p of mine) { parts.drawClip(g, p.thumb, { viewWidth: width, thumbs }); parts.drawClip(g, p.wave, { viewWidth: width, wave, scale: 1 }); }
      else parts.drawClip(g, list[i], { viewWidth: width, thumbs, wave, scale: 1 });
      g.restore();
    });
  }

  // ---- 切り替え ----
  const label = doc.createElement('label'), box = doc.createElement('input'), text = doc.createElement('span');
  label.className = 'toggle'; box.type = 'checkbox'; box.id = 'stripVisualsBox'; box.checked = setting.get(); text.textContent = '帯に絵と波形を出す';
  label.append(box, text);
  o.togglePlace.prepend(label);
  box.addEventListener('change', () => { setting.set(box.checked); if (setting.get()) start(); else stop(); });

  return {
    /** 編集を開いた。返すものを createClipStrip に渡す。 @param {Edit} e */
    open(e) {
      stop();
      edit = e; strip = null;
      return {
        /** @param {{root: any, layer: any, redraw: () => void}} s layer: クリップの箱の入れ物（canvas は、このすぐ後ろ） */
        attach(s) { strip = s; start(); },
        isOn: () => live !== null,
        /** 帯を描いたあとに呼ぶ。だめなら無地に戻して続ける。 @param {readonly any[]} clips 全部のクリップ @param {readonly Box[]} boxes 画面とその近くのクリップ @param {number} width */
        draw(clips, boxes, width) {
          if (!live) return;
          try { if (live.clips !== clips) addMedia(live, clips); paint(live, boxes, width); } catch (_) { stop(); }
        }
      };
    },
    /** 編集を終えた。終わると、この部品の資源は 0。 */
    close() { stop(); edit = null; strip = null; return soon(gone); },
    /** 再生している・始めるところか。始めるときは engine.play() の直前に呼ぶ（待たない）。毎フレーム呼んでよい。 @param {boolean} on */
    playing(on) { if (on !== holds.has('play')) { if (on) void hold('play'); else release('play'); } },
    hold, release,
    /** 保存庫の動画を消したあと、覚えた分も消す。同じ中身の動画がまだあれば消さない。 @param {{id: string, sha256: string, size: number}} entry 消した動画 @param {readonly any[]} rest 今の保存庫の一覧 */
    async forget(entry, rest) {
      if (rest.some(e => e.id !== entry.id && e.sha256 === entry.sha256 && e.size === entry.size)) return;
      const fp = { sha256: entry.sha256, size: entry.size };
      await soon(gone); // 片付けの途中の書き込みが、消したあとに残らないように
      try { await (live ? live.parts.forget(fp) : forget(fp)); } catch (_) { /* 残っても、古いものから消える */ }
    },
    isOn: setting.get,
    /** 今の資源（部品が無ければ null）。試験用。 */
    stats: () => (live ? live.parts.stats() : null),
    /** 試験用。 @param {string} assetId */
    mediaState: assetId => (live ? live.parts.mediaState(assetId) : null)
  };
}
