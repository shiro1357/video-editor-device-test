// 利用者が取り込んだフォントの保存・一覧・削除と、canvas で使うための読み込み。仕様の呼び名は docs/design/project-model-v1.4.md に合わせる
// （中身の SHA-256 と表示名。文字の fontId は 'user-font:' + SHA-256）。フォント本体は端末内に置く。送るのは、利用者が「そろえる」を使ったときの、自分のドライブへだけ（app/share/library-sync.js）。
// 無いフォントは「無い」と返し、別の字体で代わりにしない。実機では未確認。
import { USER_FONT_PREFIX } from '../project/v5.js';
import { createIdbKv } from './kv.js';
import { readFontName, sniffFont } from './sniff.js';

export const DB_NAME = 'next-fonts-v1';
/** 一覧（META）と本体（DATA）を分けて、一覧を出すときに本体を読まない。 */
export const META = 'meta';
export const DATA = 'data';
/** 取り込むファイルの大きさ・表示名の長さの上限（実験的な初期値）。 */
export const MAX_FONT_BYTES = 40 * 1024 * 1024;
export const NAME_LIMIT = 200;

/** canvas で使う名前。端末のフォントと取り違えないように、中身の SHA-256 を入れる。 @param {string} sha256 */
export const familyOf = sha256 => 'next-user-' + sha256;

/** @param {ArrayBuffer} buffer @param {any} subtle */
async function sha256Hex(buffer, subtle) {
  return [...new Uint8Array(await subtle.digest('SHA-256', buffer))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const cleanName = (/** @type {string} */ s) => [...s.replace(/[\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, '').trim()].slice(0, NAME_LIMIT).join('');

/**
 * @typedef {{sha256: string, displayName: string, format: string, byteLength: number, addedAt: number}} FontInfo
 * @param {{FontFace: any, fonts: any, kv?: import('./kv.js').Kv, subtle?: any, now?: () => number}} o FontFace: window.FontFace、fonts: document.fonts
 */
export function createFontLibrary(o) {
  const kv = o.kv || createIdbKv({ dbName: DB_NAME, stores: [META, DATA] });
  const subtle = o.subtle || globalThis.crypto.subtle;
  const now = o.now || Date.now;
  /** @type {Map<string, any>} 読み込んで document.fonts に足した FontFace */
  const faces = new Map();
  /** @type {Map<string, Promise<any>>} */
  const loading = new Map();

  const fail = (/** @type {string} */ code, /** @type {string} */ reason) => ({ ok: /** @type {false} */ (false), code, reason });
  const errorName = (/** @type {any} */ e) => String((e && e.name) || 'Error');

  /** @param {string} sha256 @param {ArrayBuffer} buffer */
  async function makeFace(sha256, buffer) {
    const face = new o.FontFace(familyOf(sha256), buffer);
    await face.load();
    return face;
  }

  /**
   * ファイルを取り込む。ブラウザーが読めたものだけを保存する。同じ中身は 1 つ（名前は初めのまま）。
   * @param {Blob & {name?: string}} file
   */
  async function add(file) {
    if (typeof o.FontFace !== 'function' || !o.fonts) return fail('FONT_UNSUPPORTED', 'このブラウザーはフォントを読む仕組み（FontFace）を使えない');
    if (!file || typeof file.arrayBuffer !== 'function') return fail('FILE_INVALID', 'ファイルがない');
    if (file.size > MAX_FONT_BYTES) return fail('FILE_TOO_LARGE', 'ファイルが大きすぎる');
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const format = sniffFont(bytes);
      if (!format) return fail('FORMAT_UNKNOWN', 'TTF・OTF・WOFF・WOFF2 のどれでもない');
      const sha256 = await sha256Hex(buffer, subtle);
      const old = await kv.get(META, sha256);
      if (old && await kv.get(DATA, sha256)) return { ok: /** @type {true} */ (true), font: /** @type {FontInfo} */ (old), already: true };
      try { await makeFace(sha256, buffer.slice(0)); } catch (e) { return fail('FONT_LOAD_FAILED', 'ブラウザーがこのフォントを読めない（' + errorName(e) + '）'); }
      const fileName = cleanName(String(file.name || '').replace(/\.(ttf|otf|woff2?)$/i, ''));
      const displayName = cleanName(await readFontName(bytes) || '') || fileName || 'font-' + sha256.slice(0, 8);
      /** @type {FontInfo} */
      const info = { sha256, displayName, format, byteLength: bytes.length, addedAt: now() };
      await kv.write([{ store: DATA, key: sha256, value: buffer }, { store: META, key: sha256, value: info }]);
      return { ok: /** @type {true} */ (true), font: info, already: false };
    } catch (e) {
      return fail('STORE_FAILED', '保存できなかった（' + errorName(e) + '）');
    }
  }

  /** 取り込んだ順の一覧。 @returns {Promise<FontInfo[]>} */
  const list = async () => (await kv.getAll(META)).sort((a, b) => a.addedAt - b.addedAt || (a.sha256 < b.sha256 ? -1 : 1));

  /** canvas で使えるようにする。 @param {string} sha256 @returns {Promise<{ok: true, family: string} | {ok: false, code: string, reason: string}>} */
  function load(sha256) {
    if (faces.has(sha256)) return Promise.resolve({ ok: true, family: familyOf(sha256) });
    let p = loading.get(sha256);
    if (!p) {
      p = (async () => {
        try {
          const buffer = await kv.get(DATA, sha256);
          if (!buffer) return fail('FONT_MISSING', 'このフォントは端末に無い');
          if (await sha256Hex(buffer, subtle) !== sha256) return fail('FONT_BROKEN', '保存した中身が変わっている');
          const face = await makeFace(sha256, buffer);
          if (loading.get(sha256) !== p) return fail('FONT_MISSING', '読んでいる間に消された');
          o.fonts.add(face);
          faces.set(sha256, face);
          return { ok: /** @type {true} */ (true), family: familyOf(sha256) };
        } catch (e) {
          return fail('FONT_LOAD_FAILED', 'フォントを読めなかった（' + errorName(e) + '）');
        }
      })().finally(() => { if (loading.get(sha256) === p) loading.delete(sha256); });
      loading.set(sha256, p);
    }
    return p;
  }

  /** 読み込み済みなら canvas で使う名前、まだ・無いなら null。 @param {string} sha256 */
  const family = sha256 => (faces.has(sha256) ? familyOf(sha256) : null);

  /** @param {string} sha256 */
  function unload(sha256) {
    loading.delete(sha256);
    const face = faces.get(sha256);
    if (face) o.fonts.delete(face);
    faces.delete(sha256);
  }

  /** 端末から消す。 @param {string} sha256 */
  async function remove(sha256) {
    try {
      await kv.write([{ store: META, key: sha256, value: undefined }, { store: DATA, key: sha256, value: undefined }]);
    } catch (e) {
      return fail('STORE_FAILED', '消せなかった（' + errorName(e) + '）');
    }
    unload(sha256);
    return { ok: /** @type {true} */ (true) };
  }

  return {
    add, list, load, remove, family,
    /** 本体（ドライブへ送るため）。無ければ null。 @param {string} sha256 */
    async blob(sha256) { const b = await kv.get(DATA, sha256); return b ? new Blob([b]) : null; },
    /** 編集データの文字の fontId。 @param {string} sha256 */
    fontId: sha256 => USER_FONT_PREFIX + sha256,
    dispose() { loading.clear(); for (const sha256 of [...faces.keys()]) unload(sha256); }
  };
}
