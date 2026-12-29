// 逆再生の場面の読み手（VS-84）。video-engine.js の createClipReader と同じ形で、後ろの時刻から順に頼まれる。
// 解読器は前向きにしか読めないので、「後ろの少し」を前向きに読み、コマを写して持ち、逆の順に使う。
// - 解読器のコマは持ち続けない（数に限りがあり、持つと解読が止まる）。写した絵（ImageBitmap）を持つ。
// - 持つ量は、1 まとまりが CHUNK_BYTES までで、今のまとまりと、次のまとまりの 2 つまで。場面の長さでは増えない。
// - プレビューは、写す絵の長い辺を PREVIEW_SIDE まで縮める。書き出しは縮めない。
// 数値は、どれも実験的な初期値。
/** 1 まとまりの絵に使うメモリーの目安（バイト） */
export const CHUNK_BYTES = 96e6;
export const CHUNK_FRAMES_MIN = 3, CHUNK_FRAMES_MAX = 30;
export const PREVIEW_SIDE = 960;

/** @typedef {{timestampUs: number, durationUs: number, sample: any, close: () => void}} Frame */

/**
 * 解読したコマを、解読器と切り離した絵に写す。向き（回転）はここで当てる。
 * @param {any} s @param {number} maxSide
 */
export function copySample(s, maxSide) {
  const w = s.displayWidth, h = s.displayHeight, k = Math.min(1, maxSide / Math.max(w, h));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  s.draw(/** @type {any} */ (canvas.getContext('2d', { alpha: false })), 0, 0, canvas.width, canvas.height);
  const bitmap = canvas.transferToImageBitmap();
  return {
    displayWidth: w, displayHeight: h, bytes: bitmap.width * bitmap.height * 4,
    /** @param {any} g @param {number} x @param {number} y @param {number} dw @param {number} dh */
    draw(g, x, y, dw, dh) { g.drawImage(bitmap, x, y, dw, dh); },
    close() { bitmap.close(); }
  };
}

/**
 * @param {{sink: {samples: (start: number, end: number) => AsyncIterable<any>}, originUs: number}} source
 * @param {any} clip @param {number} fromSourceUs 最初に見せる元の時刻
 * @param {{maxSide?: number, copy?: (sample: any, maxSide: number) => any}} [o]
 */
export function createReverseReader(source, clip, fromSourceUs, o = {}) {
  const maxSide = o.maxSide ?? PREVIEW_SIDE, copy = o.copy || copySample;
  let frameUs = 33333, chunkFrames = 8;
  /** 今のまとまり（時刻の順） @type {Frame[]} */ let held = [];
  /** 次（もっと手前）のまとまり @type {{until: number, promise: Promise<Frame[]>}|null} */ let next = null;
  /** 今見せているコマと、その前に見せていたコマ（描き直しに使われうるので、すぐには閉じない） @type {Frame|null} */ let current = null;
  /** @type {Frame|null} */ let retired = null;
  /** @type {Promise<void>|null} */ let loading = null;
  /** 手前に、もうコマが無いと分かった最初のコマの時刻 @type {number|null} */ let firstUs = null;
  let wanted = 0, stopped = false, pulled = 0;
  /** @type {unknown} */ let error = null;

  /** @param {Frame} f */
  const release = f => { if (f !== current && f !== retired) f.sample.close(); };
  /** 元の時刻 until を含むコマまでの、手前のまとまりを読む。 @param {number} until @returns {Promise<Frame[]>} */
  async function read(until) {
    for (let span = chunkFrames * frameUs; ; span *= 2) {
      const from = Math.max(clip.sourceInUs, until - span);
      const it = source.sink.samples((source.originUs + from) / 1e6, (source.originUs + Math.min(clip.sourceOutUs, until + 1)) / 1e6)[Symbol.asyncIterator]();
      /** @type {Frame[]} */ const out = [];
      try {
        for (;;) {
          const r = await it.next();
          if (r.done) break;
          const s = r.value;
          try {
            if (stopped) break;
            const timestampUs = Math.round(s.timestamp * 1e6) - source.originUs;
            if (timestampUs > until || timestampUs >= clip.sourceOutUs) break;
            let durationUs = Math.round((s.timestamp + s.duration) * 1e6) - source.originUs - timestampUs;
            if (!(durationUs > 0)) durationUs = frameUs; else frameUs = durationUs;
            const picture = copy(s, maxSide);
            if (picture.bytes) chunkFrames = Math.max(CHUNK_FRAMES_MIN, Math.min(CHUNK_FRAMES_MAX, Math.floor(CHUNK_BYTES / picture.bytes)));
            out.push({ timestampUs, durationUs, sample: picture, close: () => picture.close() });
            pulled++;
            while (out.length > chunkFrames) /** @type {Frame} */ (out.shift()).sample.close();
          } finally { s.close(); }
        }
      } catch (e) { for (const f of out) f.sample.close(); throw e; } finally { try { await it.return?.(undefined); } catch (_) { /* 片付け */ } }
      if (stopped) { for (const f of out) f.sample.close(); return []; }
      if (out.length || from <= clip.sourceInUs) return out;
    }
  }
  /** s を含むコマ（コマの間が空いていれば、直前のコマ）。 @param {readonly Frame[]} list @param {number} s */
  function pick(list, s) {
    if (!list.length || s < list[0].timestampUs || s >= list[list.length - 1].timestampUs + list[list.length - 1].durationUs + frameUs) return null;
    let found = list[0];
    for (const f of list) if (f.timestampUs <= s) found = f;
    return found;
  }
  /** @param {Frame} f */
  function show(f) {
    if (f === current) return;
    const old = retired;
    retired = current; current = f;
    if (old && old !== f && !held.includes(old)) old.sample.close();
  }
  /** @param {Frame[]} list */
  function replace(list) {
    for (const f of held) release(f);
    held = list;
  }
  function prefetch() {
    if (next || stopped || error || !held.length || held[0].timestampUs <= clip.sourceInUs || held[0].timestampUs === firstUs) return;
    const until = held[0].timestampUs - 1;
    if (wanted > (held[0].timestampUs + held[held.length - 1].timestampUs) / 2) return;
    const promise = read(until);
    promise.catch(() => {});
    next = { until, promise };
  }
  /** wanted を含むまとまりを持つようにする（同時に 1 つだけ動く）。 */
  function load() {
    if (loading || stopped || error) return loading || Promise.resolve();
    if (pick(held, wanted) || (held.length && held[0].timestampUs === firstUs && wanted < firstUs)) { prefetch(); return Promise.resolve(); }
    loading = (async () => {
      const ready = next;
      next = null;
      let list = ready ? await ready.promise : [];
      if (!pick(list, wanted)) {
        for (const f of list) f.sample.close();
        list = stopped ? [] : await read(wanted);
      }
      if (stopped) { for (const f of list) f.sample.close(); return; }
      if (!list.length && held.length && wanted < held[0].timestampUs && held[0].timestampUs <= clip.sourceInUs + frameUs) { firstUs = held[0].timestampUs; return; } // 場面の始まりに、コマが無い動画
      if (!list.length) throw new Error('逆再生の場面のコマが読めない');
      replace(list);
    })().catch(e => { error = e; }).finally(() => { loading = null; });
    return loading;
  }
  /** @param {number} s */
  const clampSource = s => Math.max(clip.sourceInUs, Math.min(clip.sourceOutUs - 1, s));
  wanted = clampSource(fromSourceUs);
  /** 今のコマ。無ければ null。 @param {number} s */
  function at(s) {
    wanted = clampSource(s);
    const f = pick(held, wanted) || (held.length && wanted < held[0].timestampUs && held[0].timestampUs === firstUs ? held[0] : null);
    if (f) { show(f); prefetch(); } else void load();
    return f;
  }

  return {
    clip,
    queue: { peek: () => current || held[held.length - 1] || null, get length() { return held.length; }, clear() {} },
    kick() { void load(); },
    setLimit() { /* 持つ数は、絵の大きさで決める */ },
    /** 再生中: 読めていなければ null（待たない）。 @param {number} s */
    advance(s) { return { frame: at(s), skipped: 0 }; },
    async firstReady() { await load(); if (error) throw error; return this.queue.peek(); },
    /** @param {number} s */
    async frameAt(s) {
      for (;;) {
        const f = at(s);
        if (f) return f;
        if (error) throw error;
        if (stopped) return null;
        await load();
        if (!error && !stopped && held.length && !pick(held, wanted)) { show(held[0]); return held[0]; } // 範囲の端（コマが無い所）
      }
    },
    get ended() { return false; },
    get error() { return error; },
    get pulled() { return pulled; },
    async dispose() {
      stopped = true;
      const pending = next;
      next = null;
      if (loading) await loading;
      if (pending) { try { for (const f of await pending.promise) f.sample.close(); } catch (_) { /* 片付け */ } }
      const all = new Set([...held, ...(current ? [current] : []), ...(retired ? [retired] : [])]);
      held = []; current = null; retired = null;
      for (const f of all) f.sample.close();
    }
  };
}
