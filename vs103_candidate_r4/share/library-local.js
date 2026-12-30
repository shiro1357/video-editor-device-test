// library-sync.js に渡す、この端末の置き場。カーブ・クリップは localStorage、プリセット・フォント・立ち絵の素材は IndexedDB（それぞれの部品を使う）。
import { presetFileText } from '../presets/preset.js';
import { CURVE_LIMIT, isCurve, readCurves, writeCurves } from '../ui2/curve-store.js';
import { readSaved, writeSaved } from '../ui2/clip-store.js';

export const SEEN_KEY = 'ui2.librarySync.seen.v1';
const SEEN_MAX = 4000;
const validSaved = (/** @type {any} */ x) => !!x && typeof x.id === 'string' && typeof x.name === 'string';

/** 「そろえたことがある」控え。 @param {any} storage */
export function createSeen(storage) {
  const read = () => { try { const v = JSON.parse(storage.getItem(SEEN_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
  const set = new Set(read());
  return {
    has: (/** @type {string} */ k) => set.has(k),
    add(/** @type {string} */ k) { if (set.has(k)) return; set.add(k); try { storage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-SEEN_MAX))); } catch (_) { /* 覚えられなければ、開いている間だけ */ } }
  };
}

/**
 * fonts・tachie は、使えない環境では null。
 * @param {{storage: any, presets: any, fonts: any, tachie: any, newId: () => string}} o
 * @returns {import('./library-sync.js').Local}
 */
export function createLocalLibrary(o) {
  /** 同じ id があれば、新しい id にして足す（今あるものは上書きしない）。 */
  const append = (/** @type {any[]} */ list, /** @type {any} */ item) => [...list, list.some(x => x.id === item.id) ? { ...item, id: item.id.split('-')[0] + '-' + o.newId() } : item];
  return {
    async list() {
      /** @type {any[]} */ const out = [];
      for (const item of readCurves(o.storage)) out.push({ kind: 'item', type: 'curve', item });
      for (const item of readSaved(o.storage)) out.push({ kind: 'item', type: 'clip', item });
      for (const item of await o.presets.list()) out.push({ kind: 'item', type: 'preset', item });
      if (o.fonts) for (const f of await o.fonts.list()) out.push({ kind: 'font', sha256: f.sha256, name: f.displayName + '.' + f.format, blob: () => o.fonts.blob(f.sha256) });
      if (o.tachie) for (const t of await o.tachie.list()) out.push({ kind: 'tachie', sha256: t.sha256, name: t.name + '.zip', blob: () => o.tachie.blob(t.sha256) });
      return out;
    },
    async addItem(type, item) {
      if (!validSaved(item) && type !== 'preset') return 'invalid';
      if (type === 'curve') {
        const list = readCurves(o.storage);
        if (!isCurve(item.ease)) return 'invalid';
        if (list.length >= CURVE_LIMIT) return 'full';
        return writeCurves(o.storage, append(list, item)) ? 'added' : 'full';
      }
      if (type === 'clip') {
        if (!item.board || !Array.isArray(item.board.items) || !Array.isArray(item.board.assets)) return 'invalid';
        return writeSaved(o.storage, append(readSaved(o.storage), item)) ? 'added' : 'full';
      }
      if (type === 'preset') {
        const r = await o.presets.importText(presetFileText([item]));
        return r.ok ? 'added' : r.code === 'STORE_FAILED' ? 'full' : 'invalid';
      }
      return 'invalid';
    },
    async addFile(kind, blob, name) {
      const file = Object.assign(blob, { name });
      if (kind === 'font') { if (!o.fonts) return 'invalid'; const r = await o.fonts.add(file); return r.ok ? 'added' : r.code === 'STORE_FAILED' ? 'full' : 'invalid'; }
      if (!o.tachie) return 'invalid';
      try { await o.tachie.add(file); return 'added'; } catch (e) { return /** @type {any} */ (e)?.name === 'QuotaExceededError' ? 'full' : 'invalid'; }
    }
  };
}
