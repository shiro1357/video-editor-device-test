// 作った絵と波形を覚えておく係。置き場（backend）は外から渡す: 本物は idb-backend.js、テストではメモリー上の偽物。
// 消えても作り直せるものだけを入れる。読めない・書けない・壊れている・返事が無いときは、覚えずに動く（例外を外へ出さない）。
import { CACHE_FORMAT, CACHE_LIMIT_BYTES, CACHE_TIMEOUT_MS, FREE_MARGIN_BYTES } from './constants.js';

/** 動画の見分け（SHA-256 と大きさ）。 @param {{sha256: string, size: number}} f */
export const mediaIdOf = f => f.sha256 + ':' + f.size;
/** @param {string} mediaId @param {number} height @param {number} timeUs */
export const thumbKey = (mediaId, height, timeUs) => mediaId + '|t|' + height + '|' + timeUs;
/** @param {string} mediaId */
export const waveKey = mediaId => mediaId + '|w';

/** 返事を待つ上限。過ぎたら Timeout の例外。 @template T @param {Promise<T>} p @param {number} ms @returns {Promise<T>} */
export function withLimit(p, ms) {
  /** @type {any} */ let timer;
  return Promise.race([p, /** @type {Promise<T>} */ (new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('timeout'), { name: 'Timeout' })), ms); }))]).finally(() => clearTimeout(timer));
}

/** 中身の確かめの数（FNV-1a を 4 バイトずつ）。 @param {ArrayBuffer} bytes */
export function checksum(bytes) {
  const n = bytes.byteLength >> 2, words = new Uint32Array(bytes, 0, n), tail = new Uint8Array(bytes, n * 4);
  let h = 0x811c9dc5 ^ bytes.byteLength;
  for (let i = 0; i < n; i++) h = Math.imul(h ^ words[i], 0x01000193);
  for (const b of tail) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
}

/**
 * 上限を超えたときに消すもの: 使っていない順に、上限の 9 割になるまで。
 * @param {readonly {key: string, size: number, usedAt: number}[]} rows @param {number} limit @param {string} keep 今書いたもの（最後まで残す）
 */
export function planEviction(rows, limit, keep) {
  let total = rows.reduce((s, r) => s + r.size, 0);
  /** @type {string[]} */ const remove = [];
  if (total > limit) for (const r of [...rows].sort((a, b) => Number(a.key === keep) - Number(b.key === keep) || a.usedAt - b.usedAt)) {
    if (total <= limit * 0.9) break;
    remove.push(r.key); total -= r.size;
  }
  return { remove, total };
}

/**
 * @param {{
 *   backend: {getMany: (keys: string[]) => Promise<any[]>, put: (row: any, usedAt: number, limit: number) => Promise<void>, touch: (keys: string[], usedAt: number) => Promise<void>,
 *     remove: (keys: string[]) => Promise<void>, removeMedia: (mediaId: string) => Promise<void>, close: () => void},
 *   now: () => number, estimate?: () => Promise<{usage?: number, quota?: number}>, limitBytes?: number, marginBytes?: number, timeoutMs?: number
 * }} o
 */
export function createVisualCache(o) {
  const limit = o.limitBytes ?? CACHE_LIMIT_BYTES, margin = o.marginBytes ?? FREE_MARGIN_BYTES, timeoutMs = o.timeoutMs ?? CACHE_TIMEOUT_MS;
  let canRead = true, canWrite = true;
  /** @type {string|null} */ let offReason = null;
  let hits = 0, misses = 0, saved = 0, broken = 0;
  /** 空きを最後に調べた時刻と答え @type {{at: number, ok: boolean}|null} */ let room = null;
  /** @type {Set<string>} */ let touched = new Set();

  /** @template T @param {Promise<T>} p @returns {Promise<T>} */
  const timed = p => withLimit(p, timeoutMs);
  /** @param {any} e @param {boolean} read */
  const off = (e, read) => { canWrite = false; if (read) canRead = false; offReason = offReason || (e && e.name) || 'Error'; };

  async function hasRoom() {
    if (!o.estimate) return true;
    const t = o.now();
    if (!room || t - room.at > 30000) {
      let ok = true;
      try { const e = await timed(o.estimate()); if (typeof e.quota === 'number' && typeof e.usage === 'number') ok = e.quota - e.usage >= margin; } catch (e) { ok = /** @type {any} */ (e).name !== 'Timeout'; /* 分からないときは書いてみる。返事が無いときは書かない */ }
      room = { at: t, ok };
    }
    return room.ok;
  }
  async function flushTouched() {
    const keys = [...touched];
    touched = new Set();
    if (keys.length && canWrite) try { await timed(o.backend.touch(keys, o.now())); } catch (e) { off(e, false); }
  }

  return {
    /** 覚えたもの（{meta, bytes}）。無い・版が違う・壊れているものは null（あとの 2 つは消す）。 @param {string[]} keys @returns {Promise<({meta: any, bytes: ArrayBuffer}|null)[]>} */
    async getMany(keys) {
      if (!canRead) return keys.map(() => null);
      /** @type {any[]} */ let rows;
      try { rows = await timed(o.backend.getMany(keys)); } catch (e) { off(e, true); return keys.map(() => null); }
      /** @type {string[]} */ const bad = [];
      const out = rows.map((r, i) => {
        if (r === undefined || r === null) { misses++; return null; }
        if (r.format !== CACHE_FORMAT || !(r.bytes instanceof ArrayBuffer) || r.sum !== checksum(r.bytes)) { bad.push(keys[i]); misses++; return null; }
        hits++; touched.add(keys[i]);
        return { meta: r.meta, bytes: r.bytes };
      });
      if (bad.length) await this.drop(bad);
      if (touched.size >= 64) await flushTouched();
      return out;
    },
    /** 覚える。書けなくても例外にしない。 @param {string} key @param {string} mediaId @param {any} meta @param {ArrayBuffer} bytes */
    async put(key, mediaId, meta, bytes) {
      if (!canWrite || !(await hasRoom())) return false;
      const row = { key, media: mediaId, format: CACHE_FORMAT, meta, bytes, sum: checksum(bytes), size: bytes.byteLength + 256 };
      try { await timed(o.backend.put(row, o.now(), limit)); saved++; return true; } catch (e) { off(e, false); return false; }
    },
    /** 壊れていたものを消す。 @param {string[]} keys */
    async drop(keys) {
      broken += keys.length;
      for (const k of keys) touched.delete(k);
      try { await timed(o.backend.remove(keys)); } catch (e) { off(e, false); }
    },
    /** その動画の分を全部消す。消せたら true（書けない状態でも、消すことは試す）。 @param {string} mediaId */
    async forget(mediaId) {
      for (const k of touched) if (k.startsWith(mediaId + '|')) touched.delete(k);
      try { await timed(o.backend.removeMedia(mediaId)); return true; } catch (e) { off(e, false); return false; }
    },
    async close() { await flushTouched(); try { o.backend.close(); } catch (_) { /* 片付け */ } canRead = false; canWrite = false; },
    stats: () => ({ reading: canRead, writing: canWrite && (!room || room.ok), offReason, hits, misses, saved, broken })
  };
}
