// 文字の形（font.js）と描く関数（renderer.js）をひとまとめにしたもの。再生（playback）・書き出し（export）・編集画面が、同じこれを使う。
// 形を読むのは load() を呼んだときだけ（文字の無い編集では読まない）。読み終わるまで isReady は false で、描く側は文字を出さない。
// 取り込んだフォント（fontId が user-font:<sha256>。VS-72）は app/fonts で描く。必要になった分だけ読み、読んでいる間はその文字を出さない。
// 端末に無い・そのフォントに無い字があるときは、その文字を出さずに OverlayError を投げる（別の字体で代わりにしない）。
import { createTextFont } from './font.js';
import { createTextRenderer } from './renderer.js';
import { textBox } from './layout.js';
import { composeKana } from './glyphs.js';
import { validateTextClip } from './validate-text.js';
import { OverlayError } from './errors.js';
import { createUserTextRenderer, drawStyle } from '../fonts/draw.js';
import { sharedFontLibrary } from '../fonts/shared.js';
import { userFontOf } from '../project/v5.js';

/** 再生リストの文字 → 取り込みフォントの描く部品の形。 @param {any} c */
const itemOf = c => ({ text: composeKana(c.text), style: drawStyle(c.style), positionX: c.transform.positionX, positionY: c.transform.positionY });

/**
 * @typedef {{draw: ReturnType<typeof createTextRenderer>['draw'], isReady: () => boolean,
 *   box?: (clip: any, edit: {width: number, height: number}) => ({width: number, height: number}|null),
 *   check?: (textTracks: readonly any[]) => Promise<{ok: true} | {ok: false, code: 'FONT_MISSING'|'GLYPH_MISSING', chars?: string[]}>}} TextPainter 再生・書き出しが使う部分だけ
 * @param {{FontFace: any, fonts: any, createCanvas: (width: number, height: number) => any, url?: string, library?: any}} o
 *   library: 取り込みフォントの置き場（省くと、画面で 1 つのもの。無い環境では null）
 */
export function createTextLayer(o) {
  const font = createTextFont(o), renderer = createTextRenderer({ font, createCanvas: o.createCanvas });
  const library = o.library !== undefined ? o.library : sharedFontLibrary();
  const user = library ? createUserTextRenderer({ library, createCanvas: o.createCanvas }) : null;
  /** 読んでいる・読めなかったフォント @type {Map<string, 'loading'|'missing'>} */
  const state = new Map();

  /** @param {string} sha256 */
  function request(sha256) {
    state.set(sha256, 'loading');
    void library.load(sha256).then((/** @type {any} */ r) => { if (r.ok) state.delete(sha256); else state.set(sha256, 'missing'); });
  }

  /** @param {any} g @param {{width: number, height: number}} target @param {{width: number, height: number}} edit @param {readonly any[]} texts 奥 → 手前 */
  function draw(g, target, edit, texts) {
    if (!Array.isArray(texts) || !texts.some(c => c && userFontOf(c.style) !== null)) return renderer.draw(g, target, edit, texts);
    /** @type {OverlayError|null} */ let failure = null;
    for (const clip of texts) {
      const sha = userFontOf(clip.style);
      if (sha === null) { renderer.draw(g, target, edit, [clip]); continue; }
      const v = validateTextClip(clip);
      if (!v.valid) throw new OverlayError('TEXT_INVALID', '描けない文字がある: ' + v.errors[0].message, { issues: v.errors });
      if (!user) { failure = new OverlayError('FONT_NOT_READY', '取り込んだフォントを使えない'); continue; }
      if (!library.family(sha)) {
        if (state.get(sha) === 'missing') { failure = new OverlayError('FONT_NOT_READY', '取り込んだフォントが端末に無い'); state.delete(sha); } // 次に描くときに、もう一度だけ探す
        else if (!state.has(sha)) request(sha);
        continue;
      }
      const r = user.draw(g, target, edit, sha, itemOf(clip));
      if (!r.ok) failure = new OverlayError(r.code === 'GLYPH_MISSING' ? 'GLYPH_MISSING' : 'TEXT_INVALID', '取り込んだフォントで描けない');
    }
    if (failure) throw failure;
  }

  return {
    isReady: font.isReady, load: font.load, draw, getStats: renderer.getStats,
    /** 取り込んだフォントの文字の枠の大きさ。同梱の字体・まだ読んでいないときは null。 @param {any} clip @param {{width: number, height: number}} edit */
    box(clip, edit) {
      const sha = userFontOf(clip.style);
      if (sha === null || !user) return null;
      return user.measure(sha, itemOf(clip)) || textBox(clip, edit);
    },
    /** 取り込んだフォントの文字が全部描けるか（書き出しの前）。使うフォントは読み込む。 @param {readonly any[]} textTracks */
    async check(textTracks) {
      for (const c of textTracks.flatMap(t => t.clips)) {
        const sha = userFontOf(c.style);
        if (sha === null) continue;
        const r = library ? await library.load(sha) : { ok: false };
        if (!r.ok || !user) return /** @type {const} */ ({ ok: false, code: 'FONT_MISSING' });
        const chars = user.missing(sha, composeKana(c.text));
        if (!chars || chars.length) return /** @type {const} */ ({ ok: false, code: 'GLYPH_MISSING', chars: chars || [] });
      }
      return /** @type {const} */ ({ ok: true });
    },
    dispose() { renderer.dispose(); font.dispose(); user?.dispose(); state.clear(); }
  };
}
