// VS-08-hevc-probe: 計算と記録の部分（DOM・WebCodecs・ファイルに触らない純粋な関数）。
export const FORMAT = 'vs08-hevc-probe/1';
export const TOOL = Object.freeze({ name: 'hevc_probe', version: '0.1.0' });
/** 端末の選択肢。[値, 表示, 測ってよいか] */
export const DEVICES = Object.freeze([['ipad-a16', 'iPad A16', true], ['ipad-10', 'iPad 第10世代', true], ['ipad-other', 'その他の iPad', true], ['windows', 'Windows PC', false], ['other', 'その他', false]]);
export const PICKED_FROM = Object.freeze(['photos', 'files']);
export const MAX_VIDEOS = 3;
/** 続けて解読・書き出しで使う長さ（秒）。 */
export const SPAN_SEC = 10;
export const OUT_FPS = 30;
/** コマの時刻が同じとみなす差（秒）。 */
export const TIME_TOLERANCE_SEC = 0.0005;
export const PRIVACY_NOTE = 'ファイル名・パス・SHA-256・動画と音の中身は記録していない。ただし HDR の動画だけ、canvas に描いた色の値を 5 か所記録する。端末の機種と「写真／ファイル」は利用者が選んだ値。';

/**
 * OS の見分け。Windows のしるしが 1 つでもあれば windows（iPad のふりをする設定でも通さない）。分からなければ unknown。
 * iPad の Safari は Mac と名乗るので、タッチの点数で見分ける。
 * @param {{userAgent?: string, platform?: string, uaDataPlatform?: string|null, maxTouchPoints?: number}} n
 */
export function detectOs(n) {
  const ua = String((n && n.userAgent) || ''), p = String((n && n.platform) || ''), d = String((n && n.uaDataPlatform) || '');
  if (/Windows|Win64|WOW64/i.test(ua) || /^Win/i.test(p) || /^Win/i.test(d)) return 'windows';
  // iPad のブラウザーに userAgentData は無い。あるのに iPad と名乗っていれば、ふりをしている
  if (d && (/\biPad\b/.test(ua) || p === 'iPad')) return 'unknown';
  if (/\biPad\b/.test(ua) || p === 'iPad') return 'ipados';
  if (/\biPhone\b|\biPod\b/.test(ua)) return 'ios';
  if (/Macintosh/.test(ua) && p === 'MacIntel') return !d && Number(n.maxTouchPoints) > 1 ? 'ipados' : 'macos';
  if (/Android/.test(ua)) return 'android';
  if (/Linux|CrOS/.test(ua)) return 'linux';
  return 'unknown';
}

/** 解読・シーク・書き出しをしてよいか。iPad と分かり、iPad の機種を選んだときだけ。 @param {string} os @param {string|null} device */
export function canMeasure(os, device) {
  if (os === 'windows') return { ok: false, reason: 'windows-blocked' };
  if (os !== 'ipados') return { ok: false, reason: 'os-not-ipad' };
  if (device === 'windows') return { ok: false, reason: 'windows-blocked' };
  const d = DEVICES.find(x => x[0] === device);
  if (!d) return { ok: false, reason: 'device-not-selected' };
  return d[2] ? { ok: true, reason: null } : { ok: false, reason: 'device-not-ipad' };
}

const finite = x => typeof x === 'number' && Number.isFinite(x);
/** 小数を丸める（記録用）。 */
export const round = (x, digits = 3) => (finite(x) ? Number(x.toFixed(digits)) : null);

/** 中央値・95 %（最近順位法）・最大。 @param {number[]} values */
export function summarize(values) {
  const v = values.filter(finite).sort((a, b) => a - b), n = v.length;
  if (!n) return { count: 0, median: null, p95: null, max: null };
  const median = n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  return { count: n, median: round(median), p95: round(v[Math.ceil(n * 0.95) - 1]), max: round(v[n - 1]) };
}

/** 時刻の並び（昇順）で、時刻 t に見えているはずのコマの番号。無ければ -1。 @param {number[]} times @param {number} t */
export function indexAt(times, t) {
  let lo = 0, hi = times.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] <= t + 1e-6) lo = m + 1; else hi = m; }
  return lo - 1;
}
export const sameTime = (a, b) => finite(a) && finite(b) && Math.abs(a - b) <= TIME_TOLERANCE_SEC;

/** コマ i を求めるときの時刻。コマの始まりちょうどを避け、少しだけ後ろにする（編集画面と同じ考え方）。 */
export function targetInside(times, i) {
  const gap = i + 1 < times.length ? times[i + 1] - times[i] : 1 / 60;
  return times[i] + Math.min(0.002, gap / 4);
}

/**
 * 編集リストで見える範囲の終わり。Mediabunny は編集リストの始まりだけを使い、長さと 2 つ目以降を使わないので、ここで補う。
 * @param {any} list boxes.js の editList
 * @returns {{kind: 'none'|'applied'|'first-only', endSec: number|null}} first-only: 等速の 1 区間ではない。先頭の区間のずれだけを使う
 */
export function visibleRange(list) {
  if (!list || !list.count) return { kind: 'none', endSec: null };
  const empty = list.entries.findIndex(e => e.mediaTime >= 0), rest = empty < 0 ? [] : list.entries.slice(empty);
  if (list.count !== list.entries.length || rest.length !== 1 || rest[0].rate !== 1) return { kind: 'first-only', endSec: null };
  if (!(rest[0].durationSec > 0)) return { kind: 'applied', endSec: null }; // 0 は「最後まで」
  return { kind: 'applied', endSec: list.entries.reduce((s, e) => s + e.durationSec, 0) };
}

/** シークの並び（20 か所・いつも同じ）。at は動画の中の割合、step はそこからのコマ数、key は何番目のキーフレームか・前後。 */
export const SEEK_PLAN = Object.freeze([
  ...[0.5, 0.1, 0.9, 0.3, 0.7, 0.05, 0.95, 0.2].map(at => ({ kind: 'jump', at })),
  ...[0, 1, 2, 3, 2, 1].map(step => ({ kind: 'step', at: 0.4, step })),
  ...[0, 1].flatMap(key => [-1, 0, 1].map(offset => ({ kind: 'keyframe', at: 0.6, key, offset })))
].map(Object.freeze));

/** 10 秒分の範囲。前から 1/4 の所から（足りなければ前へ寄せる）。 @param {number} startSec @param {number} endSec */
export function pickSpan(startSec, endSec) {
  const total = Math.max(0, endSec - startSec), len = Math.min(SPAN_SEC, total);
  const from = startSec + Math.min(total * 0.25, total - len);
  return { from, to: from + len, length: len };
}

/** 出るはずのコマと、出たコマを比べる。 @param {number[]} expected 昇順 @param {number[]} got 出た順 */
export function compareFrames(expected, got) {
  let missing = 0, unexpected = 0, outOfOrder = 0;
  const sorted = [...got].sort((a, b) => a - b), used = new Set();
  let j = 0;
  for (const e of expected) {
    while (j < sorted.length && sorted[j] < e - TIME_TOLERANCE_SEC) j++;
    if (j < sorted.length && sameTime(sorted[j], e)) { used.add(j); j++; } else missing++;
  }
  unexpected = sorted.length - used.size;
  for (let i = 1; i < got.length; i++) if (got[i] <= got[i - 1]) outOfOrder++;
  return { expected: expected.length, got: got.length, missing, unexpected, outOfOrder };
}

/** 速さ。 @param {number} frames @param {number} elapsedMs @param {number} mediaSec */
export function speed(frames, elapsedMs, mediaSec) {
  const ok = finite(elapsedMs) && elapsedMs > 0;
  return { elapsedMs: round(elapsedMs, 1), framesPerSec: ok ? round(frames / (elapsedMs / 1000)) : null, realtimeRatio: ok ? round(mediaSec / (elapsedMs / 1000)) : null };
}

/** 書き出しの大きさ: 縦横比を保って 1920×1080（縦長なら 1080×1920）に収める。拡大しない。偶数にする。 */
export function outputSize(w, h) {
  const [bw, bh] = w >= h ? [1920, 1080] : [1080, 1920], k = Math.min(1, bw / w, bh / h);
  const even = x => Math.max(2, Math.round(x * k / 2) * 2);
  return { width: even(w), height: even(h) };
}
/** 映像のビットレート（1920×1080 で 8 Mbps。小さければ画素の数に合わせて下げる）。 */
export const outputBitrate = s => Math.max(1000000, Math.round(8000000 * s.width * s.height / (1920 * 1080)));

/** 文字列から、ファイル名・パスらしいものを消す。names には、実際に選ばれたファイルの名前を渡す。 @param {unknown} s @param {string[]} [names] */
export function scrub(s, names = []) {
  let t = String(s);
  for (const n of names) {
    const stem = n.replace(/\.[^.]*$/, '');
    for (const x of [n, encodeURIComponent(n), stem]) if (x.length >= 3) t = t.split(x).join('[file]');
  }
  t = t.replace(/\b(?:blob|file|https?):[^\s"'<>]*/g, '[url]');
  t = t.replace(/[A-Za-z]:\\[^\s"'<>|]*/g, '[path]');
  t = t.replace(/(?<![\w.:])\/(?:Users|home|private|var|tmp|Volumes|storage|mnt|root)\/[^\s"'<>|]*/g, '[path]');
  t = t.replace(/[^\s\\/"'<>|:*?]+\.(?:mp4|mov|m4v|mkv|webm|aac|m4a|json|wav|heic|jpg|png)\b/gi, '[file]');
  t = t.replace(/\b[0-9a-f]{64}\b/gi, '[hash]');
  return t.length > 300 ? t.slice(0, 300) + '…' : t;
}
/** 例外 → 記録。 @param {any} e @param {string[]} [names] */
export const errorInfo = (e, names) => ({ name: scrub((e && e.name) || 'Error', names), code: e && typeof e.code === 'string' ? scrub(e.code, names) : null, message: scrub((e && e.message) || String(e), names) });

const DENY = new Set(['name', 'filename', 'path', 'file', 'files', 'sha256', 'fingerprint', 'url', 'href', 'lastmodified']);
/** JSON に入れる前の掃除: 禁止した項目を落とす・文字列を掃除する・数でない数を null にする。 */
function clean(v, names, depth = 0, key = '') {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return scrub(v, key === 'message' ? names : []); // 名前との照合は文章だけ（コーデック名などを巻き込まない）
  if (typeof v !== 'object' || depth > 9) return null;
  if (Array.isArray(v)) return v.slice(0, 200).map(x => clean(x, names, depth + 1, key));
  const o = {};
  // エラーの name（Error の種類）だけは残す
  for (const k of Object.keys(v)) if (!DENY.has(k.toLowerCase()) || (k === 'name' && ['errors', 'error', 'opfsError'].includes(key))) o[k] = clean(v[k], names, depth + 1, k);
  return o;
}

/**
 * 保存する JSON。
 * @param {{device: string|null, os: string, createdAt: string, exportedAt: string, env: any, videos: any[], names?: string[]}} s names は掃除にだけ使い、出力しない
 */
export function buildReport(s) {
  const names = (s.names || []).filter(n => typeof n === 'string' && n);
  return {
    format: FORMAT, tool: { ...TOOL }, device: DEVICES.some(d => d[0] === s.device) ? s.device : null, os: s.os, createdAt: s.createdAt, exportedAt: s.exportedAt,
    privacyNote: PRIVACY_NOTE, env: clean(s.env, names),
    videos: s.videos.map((v, i) => ({ number: i + 1, pickedFrom: PICKED_FROM.includes(v.pickedFrom) ? v.pickedFrom : null, sizeBytes: finite(v.sizeBytes) ? v.sizeBytes : null, info: clean(v.info, names), run: v.run ? clean(v.run, names) : null })),
    notes: [
      '合格・不合格は記録しない。判定は別の場で行う。',
      '解読器は同時に 1 つだけ開く。「2 本を交互に」も、読み手は 2 つだが解読器は 1 つずつ開き直している。解読器を 2 つ同時に開いたときの動きは測っていない。',
      'ハードウェアの解読器・エンコーダーが使われたかどうかは API では分からない（要求した値だけを記録）。メモリー使用量は Safari では測れないので記録しない。'
    ]
  };
}
