// クリップの絵と音の波形を作る係（まとめ役）。DOM に触らない。動画を開く所・canvas・時計・覚えておく所は外から渡す。
// 守ること:
// - 仕事は 1 本の列で順に行い、解読器（映像・音声を合わせて）は同時に 1 つだけ。次の仕事は、前の解読器が閉じてから始める。
// - 絵が先、波形が後。波形の途中で絵が要るようになったら、波形を区切って絵を作り、続きから再開する。
// - pause() は、解読器が閉じ終わってから返る。止まっている間は、解読器を 1 つも作らない。
// - 失敗を自動で繰り返さない（同じ動画で続けて MAX_FAILURES 回失敗したら、retry() までやめる）。
import { mediaIdOf, thumbKey, waveKey, withLimit } from './cache.js';
import { BATCH_MAX, CACHE_TIMEOUT_MS, MAX_FAILURES, MAX_HELD, MAX_HELD_BYTES, MAX_OPEN_SOURCES, WAVE_CHECKPOINT, WAVE_SLICE_MS } from './constants.js';
import { drawTiles, drawWave } from './draw.js';
import { ClipVisualsError, codeOf } from './errors.js';
import { planTiles } from './thumb-grid.js';
import { createPeaks } from './wave-peaks.js';

/**
 * @typedef {{mediaKey: string, sourceInUs: number, sourceOutUs: number, x: number, width: number}} ClipBox x・width: 帯での左端と幅（画面の左端が 0）
 * @typedef {{mediaKey: string, timeUs: number, distance: number}} Want distance: 画面の中央からの遠さ（近いものから作る）
 * @typedef {{key: string, file: Blob, mediaId: string|null, removed: boolean, source: import('./source.js').VisualSource|null, usedAt: number, size: {width: number, height: number}|null, durationUs: number,
 *   error: string|null, failures: number, failed: Set<number>, looked: Set<number>, keys: Map<number, number|null>, saves: Set<Promise<any>>,
 *   wave: {state: 'waiting'|'working'|'done'|'no-audio'|'failed'|'stopped', peaks: ReturnType<typeof createPeaks>|null, looked: boolean, savedAt: number, code: string|null}}} Media
 */

/**
 * @param {{host: import('./host.js').VisualHost, openSource: (file: Blob) => Promise<import('./source.js').VisualSource>, cache?: ReturnType<typeof import('./cache.js').createVisualCache>|null,
 *   thumbHeight: number, onChange?: () => void, maxHeld?: number, maxHeldBytes?: number, bytesTimeoutMs?: number}} o thumbHeight: 作る絵の高さ（画素）
 */
export function createClipVisuals(o) {
  const { host, thumbHeight } = o, cache = o.cache || null;
  if (!Number.isSafeInteger(thumbHeight) || thumbHeight < 1) throw new ClipVisualsError('INPUT_INVALID', 'thumbHeight は 1 以上の整数');
  /** @type {Map<string, Media>} */ const medias = new Map();
  /** 手元の絵。使った順（後ろほど新しい） @type {Map<string, {mediaKey: string, timeUs: number, picture: import('./host.js').Picture}>} */ const held = new Map();
  /** 要る絵（近い順） @type {Want[]} */ let wanted = [];
  /** @type {Set<string>} */ let wantedIds = new Set();
  /** @type {{clips: ClipBox[], viewWidth: number, centerX: number, tileHeight: number}|null} */ let view = null;
  let viewKey = '';
  /** @type {Set<string>} */ const pauses = new Set();
  /** 今の仕事 @type {{media: Media, session: import('./source.js').Session|null, kind: 'thumbs'|'wave', remaining: number[]}|null} */ let current = null;
  /** @type {Promise<void>|null} */ let running = null;
  let disposed = false, biggest = 0, clockTick = 0;
  const count = { made: 0, fromCache: 0, discarded: 0, failed: 0, sessions: 0, maxSessions: 0, maxHeld: 0 };
  let sessions = 0;

  const idOf = (/** @type {string} */ mediaKey, /** @type {number} */ timeUs) => timeUs + '|' + mediaKey;
  let telling = false;
  /** 変わったことを知らせる（続けて変わったときは 1 回にまとめる。呼ばれた側の失敗で、仕事の列を止めない）。 */
  const changed = () => { if (telling || !o.onChange) return; telling = true; queueMicrotask(() => { telling = false; if (!disposed && o.onChange) o.onChange(); }); };
  const stopped = () => disposed || pauses.size > 0;
  /** 持てる枚数。大きい絵のときは、合計の大きさで減らす。 */
  const capacity = () => Math.max(1, Math.min(o.maxHeld ?? MAX_HELD, biggest ? Math.floor((o.maxHeldBytes ?? MAX_HELD_BYTES) / biggest) : Infinity));

  // ---- 手元の絵 ----
  /** @param {string} id */
  function release(id) { const h = held.get(id); if (h) { held.delete(id); h.picture.close(); } }
  /** @param {string} mediaKey @param {number} timeUs */
  function pictureAt(mediaKey, timeUs) {
    const id = idOf(mediaKey, timeUs), h = held.get(id);
    if (!h) return null;
    held.delete(id); held.set(id, h); // 使ったものを新しい側へ
    return h.picture;
  }
  /** @param {Media} m @param {number} timeUs @param {import('./host.js').Picture} picture */
  function hold(m, timeUs, picture) {
    const id = idOf(m.key, timeUs);
    if (disposed || m.removed || !wantedIds.has(id)) { picture.close(); count.discarded++; return; } // 作っている間に要らなくなった
    release(id);
    biggest = Math.max(biggest, picture.width * picture.height * 4);
    const max = capacity(), keep = new Set(wanted.slice(0, max).map(w => idOf(w.mediaKey, w.timeUs)));
    for (const x of [...held.keys()]) { if (held.size < max) break; if (!keep.has(x)) release(x); } // 使っていない順
    if (held.size >= max) { picture.close(); count.discarded++; return; }
    held.set(id, { mediaKey: m.key, timeUs, picture });
    m.looked.delete(timeUs);
    count.maxHeld = Math.max(count.maxHeld, held.size);
    changed();
  }

  // ---- 要るもの ----
  /** @param {readonly Want[]} list */
  function setWanted(list) {
    /** @type {Map<string, Want>} */ const best = new Map();
    for (const w of list) { if (!medias.has(w.mediaKey)) continue; const id = idOf(w.mediaKey, w.timeUs), old = best.get(id); if (!old || w.distance < old.distance) best.set(id, w); }
    wanted = [...best.values()].sort((a, b) => a.distance - b.distance);
    wantedIds = new Set(best.keys());
    for (const m of medias.values()) for (const set of [m.looked, m.failed]) for (const t of set) if (!wantedIds.has(idOf(m.key, t))) set.delete(t);
    const c = current;
    if (c && c.kind === 'thumbs' && c.session && !c.remaining.some(t => wantedIds.has(idOf(c.media.key, t)))) void c.session.close(); // 全部、画面の外に出た
    kick();
  }
  const usable = (/** @type {Media} */ m) => !m.removed && m.error === null;
  function pendingThumbs() {
    return wanted.slice(0, capacity()).filter(w => { const m = medias.get(w.mediaKey); return !!m && usable(m) && !m.failed.has(w.timeUs) && !held.has(idOf(w.mediaKey, w.timeUs)); });
  }
  /** 帯に出ているのに、大きさがまだ分からない動画（絵の幅が決まらない）。 */
  const needsSize = () => (view ? view.clips : []).map(c => medias.get(c.mediaKey)).find(m => !!m && usable(m) && !m.size);
  function nextWave() {
    const shown = view ? view.clips.map(c => c.mediaKey) : [];
    return [...medias.values()].filter(m => usable(m) && (m.wave.state === 'waiting' || m.wave.state === 'working'))
      .sort((a, b) => Number(shown.includes(b.key)) - Number(shown.includes(a.key)))[0];
  }
  const urgent = () => pendingThumbs().length > 0 || !!needsSize();

  /** 今の帯の並びから、要る絵を決め直す。 */
  function plan() {
    if (!view) return;
    const v = view;
    /** @type {Want[]} */ const list = [];
    for (const c of v.clips) {
      const m = medias.get(c.mediaKey);
      if (!m || !m.size) continue;
      const tileWidth = tileWidthOf(m, v.tileHeight);
      for (const t of planTiles({ ...c, viewWidth: v.viewWidth, tileWidth, margin: v.viewWidth / 2 })) list.push({ mediaKey: c.mediaKey, timeUs: t.timeUs, distance: Math.abs(t.x + tileWidth / 2 - v.centerX) });
    }
    setWanted(list);
  }
  /** @param {Media} m @param {number} height */
  const tileWidthOf = (m, height) => (m.size ? height * m.size.width / m.size.height : 0);

  // ---- 仕事 ----
  function kick() {
    if (running || stopped()) return;
    running = loop().finally(() => { running = null; if (!stopped() && hasWork()) kick(); });
  }
  const hasWork = () => urgent() || !!nextWave();
  async function loop() {
    await Promise.resolve(); // 呼んだ側の処理が終わってから始める
    while (!stopped()) {
      const want = pendingThumbs(), m = needsSize();
      if (m) await openMedia(m);
      else if (want.length) { if (!(await loadCached(want))) await makeThumbs(want); }
      else { const w = nextWave(); if (!w) return; await makeWave(w); }
      if (!stopped()) await host.rest();
    }
  }

  /** 動画を開く（開いていればそれを使う）。開けなければ、その動画をあきらめて null。 @param {Media} m */
  async function openMedia(m) {
    m.usedAt = ++clockTick;
    if (m.source) return m.source;
    for (const x of [...medias.values()].filter(y => y.source).sort((a, b) => a.usedAt - b.usedAt).slice(0, -(MAX_OPEN_SOURCES - 1) || undefined)) { x.source?.close(); x.source = null; }
    try {
      const s = await o.openSource(m.file);
      if (disposed || m.removed) { s.close(); return null; }
      m.source = s;
      const first = !m.size;
      m.size = { width: s.info.width, height: s.info.height }; m.durationUs = s.info.durationUs;
      if (first) { plan(); changed(); }
      return s;
    } catch (e) { giveUp(m, codeOf(e, 'SOURCE_OPEN_FAILED')); return null; }
  }
  /** @param {Media} m @param {string} code */
  function giveUp(m, code) { m.error = code; if (m.wave.state === 'waiting' || m.wave.state === 'working') { m.wave.state = 'failed'; m.wave.code = code; } changed(); }

  /** 解読器を 1 つ使う。止まっている・前のものが残っているときは使わない。 @param {NonNullable<typeof current>} job @param {() => import('./source.js').Session} open @param {(s: import('./source.js').Session) => Promise<void>} fn */
  async function withSession(job, open, fn) {
    if (stopped() || job.media.removed || sessions > 0) return;
    const inner = open();
    sessions++; count.sessions++; count.maxSessions = Math.max(count.maxSessions, sessions);
    /** @type {Promise<void>|null} */ let closing = null;
    const s = { get aborted() { return inner.aborted; }, next: () => inner.next(), close: () => closing || (closing = inner.close().then(() => { sessions--; })) };
    job.session = s; current = job;
    try { await fn(s); } finally { await s.close(); current = null; }
  }

  /** 覚えてある絵を読む。1 枚でも調べたら true（調べる分が無ければ false）。 @param {readonly Want[]} want */
  async function loadCached(want) {
    if (!cache) return false;
    const list = want.map(w => ({ w, m: /** @type {Media} */ (medias.get(w.mediaKey)) })).filter(x => x.m.mediaId !== null && !x.m.looked.has(x.w.timeUs)).slice(0, 16);
    if (!list.length) return false;
    const keys = list.map(x => thumbKey(/** @type {string} */ (x.m.mediaId), thumbHeight, x.w.timeUs)), rows = await cache.getMany(keys);
    for (let i = 0; i < list.length; i++) {
      const { w, m } = list[i], r = rows[i];
      m.looked.add(w.timeUs);
      if (!r) continue;
      try { const p = await host.decode(r.bytes, r.meta.mime); count.fromCache++; hold(m, w.timeUs, p); } catch (_) { await cache.drop([keys[i]]); }
    }
    return true;
  }

  /** 近いものから BATCH_MAX 枚まで、1 つの解読器で作る。同じ組（キーフレームから次の手前まで）の中だけは、時刻の順にする（同じコマを何度も解読しないため）。 @param {readonly Want[]} want */
  async function makeThumbs(want) {
    const m = /** @type {Media} */ (medias.get(want[0].mediaKey)), s = await openMedia(m);
    if (!s || !m.size) return;
    /** @type {number[]} */ const near = [];
    for (const w of want) { if (w.mediaKey !== m.key || near.length >= BATCH_MAX) break; near.push(w.timeUs); }
    /** @type {Map<number|null, number[]>} */ const groups = new Map();
    try {
      for (const t of near) {
        let k = m.keys.get(t);
        if (k === undefined) { k = await s.keyOf(t); m.keys.set(t, k); }
        groups.set(k, [...(groups.get(k) || []), t]);
      }
    } catch (_) { fail(m, near[0]); return; }
    const times = [...groups.values()].flatMap(g => g.sort((a, b) => a - b)), width = Math.max(1, Math.round(thumbHeight * m.size.width / m.size.height));
    /** @type {NonNullable<typeof current>} */ const job = { media: m, session: null, kind: 'thumbs', remaining: times.slice() };
    if (!times.some(t => wantedIds.has(idOf(m.key, t)))) return;
    try { await withSession(job, () => s.frames(times), async session => {
      for (const t of times) {
        try {
          const r = await session.next();
          if (session.aborted) { if (r.value) r.value.close(); return; }
          if (r.done || !r.value) { fail(m, t); if (r.done) return; job.remaining.shift(); continue; }
          try {
            const { picture, bytes } = await host.capture(r.value, width, thumbHeight, !!cache && m.mediaId !== null);
            m.failures = 0; count.made++;
            save(m, t, bytes);
            hold(m, t, picture);
          } finally { r.value.close(); }
        } catch (_) { if (!session.aborted) fail(m, t); return; }
        job.remaining.shift();
        if (!job.remaining.some(x => wantedIds.has(idOf(m.key, x)))) return;
        await host.rest();
      }
    }); } catch (e) { giveUp(m, codeOf(e, 'DECODE_FAILED')); } // 解読器を用意できない（同梱の Mediabunny の形が違うなど）
  }
  /** @param {Media} m @param {number} t */
  function fail(m, t) { m.failed.add(t); count.failed++; if (++m.failures >= MAX_FAILURES) giveUp(m, 'DECODE_FAILED'); }
  /** 覚える仕事を覚えておく（消すとき・片付けるときに待つため）。 @param {Media} m @param {Promise<any>} p */
  function track(m, p) { m.saves.add(p); void p.finally(() => m.saves.delete(p)); }
  /** @param {Media} m @param {number} t @param {Promise<{bytes: ArrayBuffer, mime: string}|null>} bytes */
  function save(m, t, bytes) {
    if (!cache || m.mediaId === null) return;
    const mediaId = m.mediaId;
    track(m, withLimit(bytes, o.bytesTimeoutMs ?? CACHE_TIMEOUT_MS).then(b => (b && !m.removed ? cache.put(thumbKey(mediaId, thumbHeight, t), mediaId, { mime: b.mime }, b.bytes) : false)).catch(() => false));
  }

  /** @param {Media} m */
  function saveWave(m) {
    const p = m.wave.peaks;
    if (!cache || m.mediaId === null || !p || p.cursor === m.wave.savedAt) return;
    m.wave.savedAt = p.cursor;
    const { meta, bytes } = p.save();
    track(m, cache.put(waveKey(m.mediaId), m.mediaId, meta, bytes));
  }
  /** 波形を、続きから作る。絵が要るようになったら区切る。 @param {Media} m */
  async function makeWave(m) {
    const w = m.wave, s = await openMedia(m);
    if (!s || w.state === 'stopped') return;
    const { audio } = s.info;
    if (!audio) { w.state = 'no-audio'; changed(); return; }
    w.state = 'working';
    const p = w.peaks || (w.peaks = createPeaks(audio));
    if (!w.looked && cache && m.mediaId !== null) {
      const [r] = await cache.getMany([waveKey(m.mediaId)]);
      if (r && p.restore(r.meta, r.bytes)) w.savedAt = p.cursor; else if (r) await cache.drop([waveKey(m.mediaId)]);
    }
    w.looked = true;
    const over = () => /** @type {string} */ (w.state) === 'stopped';
    if (!p.done && !over()) {
      try {
        await withSession({ media: m, session: null, kind: 'wave', remaining: [] }, () => s.audio(p.cursor), async session => {
          let t0 = host.now();
          for (;;) {
            const r = await session.next();
            if (session.aborted) return;
            if (r.done) { p.finish(); return; }
            p.add(r.value.start, r.value.channels);
            if (p.cursor - w.savedAt >= WAVE_CHECKPOINT) saveWave(m);
            if (p.done || urgent()) return;
            if (host.now() - t0 >= WAVE_SLICE_MS) { changed(); await host.yieldNow(); t0 = host.now(); if (session.aborted) return; }
          }
        });
      } catch (e) { w.state = 'failed'; w.code = codeOf(e, 'DECODE_FAILED'); changed(); return; }
    }
    if (p.done && !m.removed) { w.state = 'done'; saveWave(m); }
    changed();
  }

  /** 今の仕事の解読器を閉じて、閉じ終わるまで待つ。 @param {(c: NonNullable<typeof current>) => boolean} which */
  async function abort(which) { const c = current; if (c && c.session && which(c)) await c.session.close(); }

  /** 外している途中のもの（待たずに forget・dispose が来ても、書きかけが後から残らないように） @type {Set<{mediaId: string|null, done: Promise<void>}>} */ const leaving = new Set();
  /** @param {string} key */
  async function removeMedia(key) {
    const m = medias.get(key);
    if (!m) return;
    const x = { mediaId: m.mediaId, done: takeOut(m, key) };
    leaving.add(x);
    try { await x.done; } finally { leaving.delete(x); }
  }
  /** @param {Media} m @param {string} key */
  async function takeOut(m, key) {
    m.removed = true;
    medias.delete(key);
    for (const [id, h] of held) if (h.mediaKey === key) release(id);
    wanted = wanted.filter(w => w.mediaKey !== key); wantedIds = new Set(wanted.map(w => idOf(w.mediaKey, w.timeUs)));
    await abort(c => c.media === m);
    if (m.source) { m.source.close(); m.source = null; }
    saveWave(m); // 途中までの波形も覚える（forget は、このあとで全部消す）
    await Promise.all(m.saves);
  }

  /** @type {Promise<void>|null} */ let disposing = null;
  async function finish() {
    disposed = true;
    await abort(() => true);
    if (running) await running;
    for (const m of medias.values()) if (m.wave.peaks && !m.wave.peaks.done) saveWave(m);
    for (const m of medias.values()) { if (m.source) m.source.close(); m.source = null; }
    await Promise.all([...medias.values()].flatMap(m => [...m.saves])); // 書きかけを待つ
    for (const m of medias.values()) { m.removed = true; m.wave.peaks = null; }
    medias.clear();
    for (const id of [...held.keys()]) release(id);
    wanted = []; wantedIds.clear(); view = null;
    await Promise.all([...leaving].map(x => x.done));
    if (cache) await cache.close();
  }

  return {
    /** 動画を足す。fingerprint（SHA-256 と大きさ）があるときだけ、作ったものを覚える。 @param {{key: string, file: Blob, fingerprint?: {sha256: string, size: number}|null, wave?: boolean}} x wave: false なら波形を作らない（startWave で始められる） */
    addMedia(x) {
      if (disposed) throw new ClipVisualsError('INPUT_INVALID', '片付けたあと');
      if (medias.has(x.key)) throw new ClipVisualsError('INPUT_INVALID', '同じ key の動画がもうある');
      medias.set(x.key, {
        key: x.key, file: x.file, mediaId: x.fingerprint ? mediaIdOf(x.fingerprint) : null, removed: false, source: null, usedAt: 0, size: null, durationUs: 0, error: null, failures: 0,
        failed: new Set(), looked: new Set(), keys: new Map(), saves: new Set(), wave: { state: x.wave === false ? 'stopped' : 'waiting', peaks: null, looked: false, savedAt: 0, code: null }
      });
      if (view) plan();
      kick();
    },
    /** 動画を外す（覚えた分は残る）。 */
    removeMedia,
    hasMedia: (/** @type {string} */ key) => medias.has(key),

    /** 帯の並びを伝える。変わっていなければ何もしない（描くたびに呼んでよい）。画面の外に出た絵は、途中でも取りやめる。
     * @param {{clips: readonly ClipBox[], viewWidth: number, tileHeight: number, centerX?: number}} v tileHeight: 絵を描く高さ（描く側の単位） */
    setView(v) {
      if (disposed) return;
      const clips = v.clips.filter(c => c.x < v.viewWidth * 1.5 && c.x + c.width > -v.viewWidth / 2).map(c => ({ mediaKey: c.mediaKey, sourceInUs: c.sourceInUs, sourceOutUs: c.sourceOutUs, x: c.x, width: c.width }));
      const next = { clips, viewWidth: v.viewWidth, centerX: v.centerX ?? v.viewWidth / 2, tileHeight: v.tileHeight }, key = JSON.stringify(next);
      if (key === viewKey) return;
      viewKey = key; view = next;
      plan();
    },
    /** 時刻を直接渡して頼む（setView の代わり）。nearUs に近いものから作る。 @param {string} mediaKey @param {readonly number[]} timesUs @param {number} [nearUs] */
    request(mediaKey, timesUs, nearUs = timesUs[0]) {
      if (disposed) return;
      view = null; viewKey = '';
      setWanted(timesUs.map(timeUs => ({ mediaKey, timeUs, distance: Math.abs(timeUs - nearUs) })));
    },
    /** 手元の絵（無ければ null）。すぐに描くときだけ使い、持ち続けない（いつでも close される）。 @param {string} mediaKey @param {number} timeUs */
    pictureAt,

    /**
     * 1 つのクリップを描く。絵がまだ無い所・波形をまだ計算していない所は、何も描かない（別の時刻の絵で埋めない）。
     * @param {any} g 2D の描画先 @param {ClipBox} c
     * @param {{viewWidth: number, thumbs?: {top: number, height: number}|null, wave?: {top: number, height: number, color: string, fit?: boolean}|null, scale?: number}} box scale: 1 単位あたりの画素（devicePixelRatio）
     * @returns {{tiles: number, missing: number}} 画面に入る絵の数と、そのうちまだ無い数
     */
    drawClip(g, c, box) {
      const m = medias.get(c.mediaKey), out = { tiles: 0, missing: 0 };
      if (!m) return out;
      if (box.thumbs && m.size) {
        const tileWidth = tileWidthOf(m, box.thumbs.height);
        const tiles = planTiles({ ...c, viewWidth: box.viewWidth, tileWidth }).map(t => ({ x: t.x, picture: pictureAt(c.mediaKey, t.timeUs) }));
        out.tiles = tiles.length; out.missing = tiles.filter(t => !t.picture).length;
        drawTiles(g, tiles, { x: c.x, width: c.width, top: box.thumbs.top, height: box.thumbs.height, tileWidth });
      }
      if (box.wave && m.wave.peaks) drawWave(g, m.wave.peaks, { ...c, viewWidth: box.viewWidth, ...box.wave, scale: box.scale || 1 });
      return out;
    },
    /** 波形の数（描かずに使うとき）。まだ無ければ null。 @param {string} mediaKey */
    peaksOf: mediaKey => medias.get(mediaKey)?.wave.peaks || null,

    /** 動画ごとの様子。error は絵をあきらめた理由の code。 @param {string} mediaKey */
    mediaState(mediaKey) {
      const m = medias.get(mediaKey);
      if (!m) return null;
      const p = m.wave.peaks;
      return { error: m.error, size: m.size && { ...m.size }, durationUs: m.durationUs, wave: { state: m.wave.state, code: m.wave.code, ratio: m.wave.state === 'done' ? 1 : p ? p.cursor / p.totalSamples : 0 } };
    },
    /** 波形を途中でやめる（作った所までは残り、覚える）。 @param {string} mediaKey */
    async stopWave(mediaKey) {
      const m = medias.get(mediaKey);
      if (!m || (m.wave.state !== 'waiting' && m.wave.state !== 'working')) return;
      m.wave.state = 'stopped';
      await abort(c => c.media === m && c.kind === 'wave');
      saveWave(m);
    },
    /** 波形を続きから始める。 @param {string} mediaKey */
    startWave(mediaKey) { const m = medias.get(mediaKey); if (m && m.wave.state === 'stopped') { m.wave.state = 'waiting'; kick(); } },
    /** 失敗した動画を、もう一度試す（利用者の操作で呼ぶ）。 @param {string} mediaKey */
    retry(mediaKey) {
      const m = medias.get(mediaKey);
      if (!m) return;
      m.error = null; m.failures = 0; m.failed.clear();
      if (m.wave.state === 'failed') { m.wave.state = 'waiting'; m.wave.code = null; }
      kick();
    },

    /** 止める。解読器が閉じ終わってから返る。理由ごとに数えるので、再生と書き出しで別の名前を使う。 @param {string} [reason] */
    async pause(reason = 'pause') { pauses.add(reason); await abort(() => true); },
    /** 続ける（全部の理由が無くなったとき）。 @param {string} [reason] */
    resume(reason = 'pause') { pauses.delete(reason); kick(); },
    /** 保存庫から消した動画の分を消す。開いているなら外す。消せたら true（覚えていなければ、いつも true）。 @param {{sha256: string, size: number}} fingerprint */
    async forget(fingerprint) {
      const mediaId = mediaIdOf(fingerprint);
      for (const m of [...medias.values()]) if (m.mediaId === mediaId) void removeMedia(m.key);
      await Promise.all([...leaving].filter(x => x.mediaId === mediaId).map(x => x.done)); // 前から外している途中のものも待つ
      return cache ? cache.forget(mediaId) : true;
    },
    /** 片付ける。終わると、解読器・手元の絵・開いた動画はすべて 0。2 回呼んでも、同じ片付けの終わりを待つ。 */
    dispose: () => disposing || (disposing = finish()),
    /** 今の資源と、これまでの数。 */
    stats: () => ({
      decoders: sessions, held: held.size, wanted: wanted.length, pending: pendingThumbs().length, sources: [...medias.values()].filter(m => m.source).length,
      saving: [...medias.values()].reduce((s, m) => s + m.saves.size, 0), paused: pauses.size > 0, capacity: capacity(), ...count, cache: cache ? cache.stats() : null
    })
  };
}
