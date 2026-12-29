// 同梱のフォントを読む。読み終わるまで isReady は false で、描く関数（renderer.js）はそれを見て断る。
// 読めなければ理由を返す。端末の文字で代わりをしない。FontFace と document.fonts は渡してもらう（Node で試験できるように）。
import { FONT_FAMILY, FONT_ID, FONT_WEIGHT } from './constants.js';

export const FONT_URL = new URL('../vendor/fonts/noto-sans-jp-bold-1.woff2', import.meta.url).href;

/**
 * @typedef {{ok: true} | {ok: false, code: 'FONT_UNSUPPORTED'|'FONT_LOAD_FAILED'|'DISPOSED', reason: string}} FontLoadResult
 * @typedef {{fontId: string, family: string, isReady: () => boolean, load: () => Promise<FontLoadResult>, dispose: () => void}} TextFont
 */

/**
 * @param {{FontFace: any, fonts: any, url?: string}} o FontFace: window.FontFace、fonts: document.fonts
 * @returns {TextFont}
 */
export function createTextFont(o) {
  /** @type {any} */ let face = null;
  /** @type {Promise<FontLoadResult>|null} */ let loading = null;
  let disposed = false;
  const isReady = () => !disposed && face !== null && face.status === 'loaded' && o.fonts.has(face);

  /** @returns {Promise<FontLoadResult>} */
  async function start() {
    if (typeof o.FontFace !== 'function' || !o.fonts) return { ok: false, code: 'FONT_UNSUPPORTED', reason: 'このブラウザーは、同梱の文字を読む仕組み（FontFace）を使えない' };
    try {
      const f = new o.FontFace(FONT_FAMILY, 'url("' + (o.url || FONT_URL) + '") format("woff2")', { weight: FONT_WEIGHT, style: 'normal' });
      await f.load();
      if (disposed) return { ok: false, code: 'DISPOSED', reason: '読んでいる間に片付けた' };
      o.fonts.add(f);
      face = f;
      if (!isReady()) { o.fonts.delete(f); face = null; throw new Error('状態が loaded にならない'); }
      return { ok: true };
    } catch (e) {
      const name = e && typeof e === 'object' && 'name' in e ? String(e.name) : 'Error';
      return { ok: false, code: 'FONT_LOAD_FAILED', reason: '同梱の文字を読めなかった（' + name + '）' };
    }
  }

  return {
    fontId: FONT_ID,
    family: FONT_FAMILY,
    isReady,
    /** 何度呼んでも読むのは 1 回。失敗したときは、次に呼ぶともう一度読む。 */
    load() {
      if (disposed) return Promise.resolve(/** @type {FontLoadResult} */ ({ ok: false, code: 'DISPOSED', reason: '片付けたあと' }));
      if (isReady()) return Promise.resolve(/** @type {FontLoadResult} */ ({ ok: true }));
      if (!loading) loading = start().finally(() => { loading = null; });
      return loading;
    },
    dispose() {
      disposed = true;
      if (face) o.fonts.delete(face);
      face = null;
    }
  };
}
