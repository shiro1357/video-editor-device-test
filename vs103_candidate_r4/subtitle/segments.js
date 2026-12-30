// 聞き取った区切り（秒）→ 字幕の文字の場所と長さ（編集の時刻）。純粋な関数。
/** 1 つの字幕の文字数の上限と、いちばん短い長さ（実験的な初期値）。 */
export const MAX_CHARS = { wide: 24, narrow: 42 };
export const MIN_US = 500000;

const clean = (/** @type {string} */ t) => t.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\s]+/g, ' ').trim();
/** 半角だけか（日本語などは、字が広いので短く区切る）。 @param {string} t */
const narrow = t => /^[\x20-\u024f]*$/.test(t);

/** 長い文を、読点や空白の所で分ける。 @param {string} text @returns {string[]} */
export function splitText(text, limit = MAX_CHARS) {
  const max = narrow(text) ? limit.narrow : limit.wide, out = [];
  let rest = [...text];
  while (rest.length > max) {
    let cut = max;
    for (let i = max - 1; i >= max / 2; i--) if (/[ 、。，．,.!?！？]/.test(rest[i])) { cut = i + 1; break; }
    out.push(rest.slice(0, cut).join('').trim());
    rest = rest.slice(cut);
  }
  out.push(rest.join('').trim());
  return out.filter(Boolean);
}

/** 画面の幅と字の大きさから、1 行に入る文字数を決める。 @param {number} width @param {number} fontSizePx */
export function charsThatFit(width, fontSizePx) {
  const wide = Math.max(6, Math.floor(width * 0.9 / fontSizePx));
  return { wide: Math.min(MAX_CHARS.wide, wide), narrow: Math.min(MAX_CHARS.narrow, Math.floor(wide * 1.8)) };
}

/**
 * @param {{timestamp: [number, number|null], text: string}[]} chunks 聞き取りの結果（聞き取った範囲の始まりを 0 とする秒）
 * @param {{startUs: number, endUs: number}} range その範囲が、編集のどこからどこまでか
 * @param {{wide: number, narrow: number}} [limit] 1 つの字幕の文字数
 * @returns {{startUs: number, durationUs: number, text: string}[]} 時刻の順で、重ならない
 */
export function toSubtitles(chunks, range, limit) {
  /** @type {{startUs: number, durationUs: number, text: string}[]} */
  const out = [];
  let free = range.startUs;
  for (let i = 0; i < chunks.length; i++) {
    const { timestamp: [a, b], text } = chunks[i], words = clean(text || '');
    if (!words) continue;
    const next = chunks.slice(i + 1).find(c => clean(c.text || ''));
    const from = Math.max(free, range.startUs + Math.round(a * 1e6));
    const to = Math.min(range.endUs, range.startUs + Math.round((b ?? next?.timestamp[0] ?? (range.endUs - range.startUs) / 1e6) * 1e6));
    if (to - from < MIN_US) continue;
    const parts = splitText(words, limit), total = parts.reduce((n, p) => n + [...p].length, 0);
    let at = from, done = 0;
    for (const part of parts) {
      done += [...part].length;
      const end = from + Math.round((to - from) * done / total);
      out.push({ startUs: at, durationUs: end - at, text: part });
      at = end;
    }
    free = to;
  }
  return out.filter(s => s.durationUs > 0);
}
