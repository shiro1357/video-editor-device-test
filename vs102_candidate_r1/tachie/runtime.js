// 再生と書き出しで同じものを使う、立ち絵を描く係。素材（ZIP・PSD）と声の音を読んで覚えておく。
// 読み終わっていないものは描かない（読み終わったら知らせる）。素材が無い・読めないときは、理由を持つ（黙って立ち絵なしにしない）。
import { mouthTrack, volumeEnvelope } from './calc.js';
import { closeImages, createTachieRenderer, loadImages, originsOf } from './draw.js';
import { readTachiePack } from './pack.js';
import { layerZ, placeOf, stateOf } from './scene.js';
import { createTachieStore } from './store.js';

/** 読んだ声の音から口の開きを作る（ブラウザー）。 @param {Blob} file */
async function decodeTrack(file) {
  const Ctx = /** @type {any} */ (globalThis).OfflineAudioContext || /** @type {any} */ (globalThis).webkitOfflineAudioContext;
  const audio = await new Ctx(1, 1, 48000).decodeAudioData(await file.arrayBuffer());
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  return mouthTrack(volumeEnvelope(channels, audio.sampleRate));
}

/**
 * @param {{store?: ReturnType<typeof createTachieStore>, decodeTrack?: (file: Blob) => Promise<any>, createImageBitmap?: (b: any) => Promise<any>, createCanvas?: () => any}} [o]
 */
export function createTachieRuntime(o = {}) {
  /** @type {ReturnType<typeof createTachieStore>|null} */ let store = o.store || null;
  const storeOf = () => store || (store = createTachieStore());
  const decode = o.decodeTrack || decodeTrack;
  /** 声の場所 → ファイル @type {((key: string) => any)|null} */ let fileOf = null;
  /** @type {() => void} */ let onReady = () => {};
  /** @type {Map<string, Promise<any>>} */ const packs = new Map();
  /** @typedef {{promise: Promise<void>, renderer?: any, images?: Map<string, any>, track?: any, error?: 'missing'|'failed'}} Slot */
  /** @type {Map<string, Slot>} */ const looks = new Map();
  /** @type {Map<string, Slot>} */ const tracks = new Map();
  const lookKey = (/** @type {any} */ e) => e.packSha256 + JSON.stringify(e.mapping);

  /** @param {string} sha */
  function packOf(sha) {
    let p = packs.get(sha);
    if (!p) {
      p = storeOf().blob(sha).then(b => (b ? readTachiePack(b) : null));
      packs.set(sha, p);
      p.then(x => { if (!x) packs.delete(sha); }, () => packs.delete(sha)); // 無い・失敗は覚えない（取り込み直せる）
    }
    return p;
  }
  /** @param {Map<string, Slot>} map @param {string} key @param {(slot: Slot) => Promise<void>} run */
  function slotOf(map, key, run) {
    let s = map.get(key);
    if (!s) {
      const made = /** @type {Slot} */ ({ promise: Promise.resolve() });
      map.set(key, s = made);
      made.promise = run(made).catch(() => { made.error = 'failed'; }).then(() => { onReady(); });
    }
    return s;
  }
  const lookOf = (/** @type {any} */ entry) => slotOf(looks, lookKey(entry), async slot => {
    const pack = await packOf(entry.packSha256);
    if (!pack) { slot.error = 'missing'; return; }
    slot.images = await loadImages(pack, entry.mapping, { createImageBitmap: o.createImageBitmap });
    slot.renderer = createTachieRenderer({ mapping: entry.mapping, images: slot.images, origins: originsOf(pack, entry.mapping), ...(o.createCanvas ? { createCanvas: o.createCanvas } : {}) });
  });
  const trackSlot = (/** @type {string} */ key) => slotOf(tracks, key, async slot => {
    if (!fileOf) throw new Error('声のファイルの場所が無い');
    slot.track = await decode(await fileOf(key));
  });
  const release = (/** @type {Slot} */ s) => { s.renderer?.close(); if (s.images) closeImages(s.images); };
  /** 今の並びに無い絵は手放す。 @param {readonly any[]} list */
  function prune(list) {
    const keep = new Set(list.map(lookKey));
    for (const [k, s] of looks) if (!keep.has(k)) { looks.delete(k); void s.promise.then(() => release(s)); }
  }
  const trackOf = (/** @type {string} */ key) => trackSlot(key).track || null;

  return {
    /** 声のファイルの取り出し方（開いている編集の保存庫）。 @param {(key: string) => any} fn */
    use(fn) { fileOf = fn; tracks.clear(); },
    /** 読み終わるたびに呼ぶ（今の絵を描き直す）。 @param {() => void} fn */
    onReady(fn) { onReady = fn; },
    /** 素材を取り込み直したときに、覚えた失敗を捨てる。 */
    retry() { for (const map of [looks, tracks]) for (const [k, s] of map) if (s.error) map.delete(k); },
    /**
     * 全部を読み終える（書き出しの前）。
     * @param {readonly any[]} list @returns {Promise<{ok: true}|{ok: false, reason: 'missing'|'failed'}>}
     */
    async load(list) {
      this.retry(); prune(list);
      const slots = list.flatMap(e => [lookOf(e), ...(e.lipSync ? e.voices.filter((/** @type {any} */ v) => v.sourceKey).map((/** @type {any} */ v) => trackSlot(v.sourceKey)) : [])]);
      await Promise.all(slots.map(s => s.promise));
      const bad = slots.find(s => s.error);
      return bad ? { ok: false, reason: /** @type {'missing'|'failed'} */ (bad.error) } : { ok: true };
    },
    /** 絵が変わったかを比べる文字列。 @param {readonly any[]|undefined} list @param {number} atUs */
    signature(list, atUs) {
      if (!list) return '';
      return list.map(e => {
        const s = stateOf(e, atUs, trackOf);
        return s ? s.expressionId + ',' + s.mouth + ',' + s.eyes + (looks.get(lookKey(e))?.renderer ? '+' : '-') : '';
      }).join(';');
    },
    /**
     * 立ち絵を描く（文字の前）。
     * @param {any} g @param {{width: number, height: number}} target @param {{width: number, height: number, tachie?: readonly any[]}} playlist @param {number} atUs
     */
    paint(g, target, playlist, atUs) {
      const list = playlist.tachie;
      if (!list) return;
      prune(list);
      const m = Math.min(target.width / playlist.width, target.height / playlist.height), ox = (target.width - playlist.width * m) / 2, oy = (target.height - playlist.height * m) / 2;
      for (const entry of list) {
        const state = stateOf(entry, atUs, trackOf), renderer = lookOf(entry).renderer;
        if (!state || !renderer) continue;
        const at = placeOf(entry, playlist);
        g.save();
        g.beginPath(); g.rect(ox, oy, playlist.width * m, playlist.height * m); g.clip();
        renderer.draw(g, state, { x: ox + at.x * m, y: oy + at.y * m, scale: at.height * m / entry.mapping.canvas.height, flipHorizontal: entry.flip });
        g.restore();
      }
    },
    /**
     * 絵と文字の間に立ち絵を重ねるときの 1 枚（GPU の部品で、文字の段と一緒に番号の順に重ねる）。要らない編集では空。
     * @param {any[]} pool 使い回す canvas の入れ物 @param {{width: number, height: number}} target @param {any} playlist @param {number} atUs @param {() => any} createCanvas
     */
    layers(pool, target, playlist, atUs, createCanvas) {
      const zOrder = layerZ(playlist);
      if (zOrder === null) return [];
      const canvas = pool[0] || (pool[0] = createCanvas());
      if (canvas.width !== target.width) canvas.width = target.width;
      if (canvas.height !== target.height) canvas.height = target.height;
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, canvas.width, canvas.height);
      this.paint(g, target, playlist, atUs);
      return [{ zOrder, canvas }];
    },
    /** 絵を全部重ねたあとに描く（layers で重ねた編集では、何もしない）。 @param {any} g @param {{width: number, height: number}} target @param {any} playlist @param {number} atUs */
    paintOver(g, target, playlist, atUs) { if (layerZ(playlist) === null) this.paint(g, target, playlist, atUs); },
    /** 編集を閉じるとき。覚えた絵・声・ファイルの取り出し方を全部手放す（閉じた編集をつかんだままにしない）。次の編集は use・onReady からやり直す。 */
    close() { prune([]); tracks.clear(); packs.clear(); fileOf = null; onReady = () => {}; }
  };
}
