// 一覧の画面の、長さと日付の書き方（見本: 「0:24　今日」）。
/** @param {number} us */
export function lengthText(us) {
  const s = Math.round(us / 1e6), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return (h ? h + ':' + two(m) : String(m)) + ':' + two(s % 60);
}
/** この端末の日付で、今日・昨日・月日（年が違えば年も）。 @param {string} iso @param {Date} now */
export function homeDateText(iso, now) {
  const d = new Date(iso), day = (/** @type {Date} */ x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86400000);
  if (ago === 0) return '今日';
  if (ago === 1) return '昨日';
  return (d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年') + (d.getMonth() + 1) + '月' + d.getDate() + '日';
}
