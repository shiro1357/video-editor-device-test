// プリセットの端末内の保存・一覧・削除・ファイルの読み込み。入れ物は next/fonts/kv.js。実機では未確認。
import { createIdbKv } from '../fonts/kv.js';
import { presetFileText, presetProblem, readPresetFile } from './preset.js';

export const DB_NAME = 'next-presets-v1';
export const STORE = 'presets';

/** @param {{kv?: import('../fonts/kv.js').Kv, newId?: () => string}} [o] */
export function createPresetStore(o = {}) {
  const kv = o.kv || createIdbKv({ dbName: DB_NAME, stores: [STORE] });
  const newId = o.newId || (() => globalThis.crypto.randomUUID());
  const failed = (/** @type {any} */ e) => ({ ok: /** @type {false} */ (false), code: 'STORE_FAILED', reason: String((e && e.name) || 'Error') });
  /** 作った順の一覧。読めない形のものは出さない。 */
  const list = async () => (await kv.getAll(STORE)).filter(p => !presetProblem(p)).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));

  return {
    list,
    /** 同じ id は上書き。 @param {any} preset */
    async save(preset) {
      if (presetProblem(preset)) return { ok: /** @type {false} */ (false), code: 'PRESET_INVALID' };
      try { await kv.write([{ store: STORE, key: preset.id, value: preset }]); } catch (e) { return failed(e); }
      return { ok: /** @type {true} */ (true) };
    },
    /** @param {string} id */
    async remove(id) {
      try { await kv.write([{ store: STORE, key: id, value: undefined }]); } catch (e) { return failed(e); }
      return { ok: /** @type {true} */ (true) };
    },
    /** ファイルに書き出す中身。ids を省くと全部。 @param {readonly string[]} [ids] */
    async exportText(ids) {
      return presetFileText((await list()).filter(p => !ids || ids.includes(p.id)));
    },
    /**
     * ファイルを読んで足す。今あるものは上書きしない: 中身が同じなら飛ばし、同じ id で違う中身は別の id にする。1 回の書き込みでまとめて足す。
     * @param {string} text
     */
    async importText(text) {
      const read = readPresetFile(text);
      if (!read.ok) return read;
      try {
        const have = new Map((await kv.getAll(STORE)).map(p => [p.id, JSON.stringify(p)]));
        /** @type {{store: string, key: string, value: any}[]} */
        const ops = [];
        let skipped = 0;
        for (const p of read.presets) {
          const same = JSON.stringify(p);
          if (have.get(p.id) === same) { skipped++; continue; }
          const value = have.has(p.id) ? { ...p, id: newId() } : p;
          have.set(value.id, JSON.stringify(value));
          ops.push({ store: STORE, key: value.id, value });
        }
        if (ops.length) await kv.write(ops);
        return { ok: /** @type {true} */ (true), added: ops.length, skipped };
      } catch (e) { return failed(e); }
    }
  };
}
