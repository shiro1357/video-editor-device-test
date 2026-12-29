// 自分で作った進み方の曲線（VS-95）の置き場。純粋な関数と、localStorage への読み書き（置き場は外から渡す。保存したクリップ = clip-store.js と同じ作り方）。
export const CURVES_KEY = 'ui2.savedCurves.v1';
/** 名前の長さと、数の上限（実験的な初期値） */
export const CURVE_NAME_LIMIT = 60, CURVE_LIMIT = 50;
/** @typedef {{id: string, name: string, ease: [number, number, number, number]}} SavedCurve */

/** 編集データに入れられる曲線か（4 つの数。横は 0〜1）。 @param {any} e */
export const isCurve = e => Array.isArray(e) && e.length === 4 && e.every(v => typeof v === 'number' && Number.isFinite(v)) && [e[0], e[2]].every(v => v >= 0 && v <= 1) && [e[1], e[3]].every(v => v >= -10 && v <= 10);

/** 壊れたものは、とばす。 @param {{getItem: (k: string) => string|null}} storage @returns {SavedCurve[]} */
export function readCurves(storage) {
  try {
    const list = JSON.parse(storage.getItem(CURVES_KEY) || '[]');
    return Array.isArray(list) ? list.filter(x => x && typeof x.id === 'string' && typeof x.name === 'string' && isCurve(x.ease)) : [];
  } catch (_) { return []; }
}
/** 書けなければ false。 @param {{setItem: (k: string, v: string) => void}} storage @param {SavedCurve[]} list */
export function writeCurves(storage, list) {
  try { storage.setItem(CURVES_KEY, JSON.stringify(list)); return true; } catch (_) { return false; }
}
