// 出ている文字の選び方。純粋な関数。再生（video-engine.js）と書き出し（app/export/run-export.js）が同じこれを使う。
// 決まり: 編集の「コマの始まりの時刻」で決める（始まり ≤ 時刻 < 終わり）。再生の時計はコマの途中を指すので、先にそのコマの始まりへ直す。
import { frameToUs, usToFrame } from '../edit-core/frame-grid.js';
import { visibleTexts } from '../overlay/visible-texts.js';

/** @typedef {readonly {zOrder: number, enabled: boolean, clips: readonly import('../overlay/validate-text.js').TextClip[]}[]} TextTracks */
/** @type {readonly import('../overlay/validate-text.js').TextClip[]} */
export const NO_TEXTS = Object.freeze([]);

/** 編集のコマ k に出ている文字（奥 → 手前）。 @param {TextTracks|undefined} tracks @param {number} k @param {{num: number, den: number}} frameRate */
export const textsAtFrame = (tracks, k, frameRate) => (tracks && tracks.length ? visibleTexts(tracks, frameToUs(k, frameRate)) : NO_TEXTS);

/** 時刻 tUs を含むコマに出ている文字。 @param {TextTracks|undefined} tracks @param {number} tUs @param {{num: number, den: number}} frameRate */
export const textsAtTime = (tracks, tUs, frameRate) => (tracks && tracks.length ? textsAtFrame(tracks, usToFrame(tUs, frameRate), frameRate) : NO_TEXTS);

/** 同じ文字の並びか（同じなら描き直さない。編集データは書き換えないので、入れ物が同じなら中身も同じ）。 @param {readonly any[]} a @param {readonly any[]} b */
export const sameTexts = (a, b) => a.length === b.length && a.every((c, i) => c === b[i]);
