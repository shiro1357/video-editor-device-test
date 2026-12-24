// VS-18-color-range-probe: 決めごとと記録の部分（DOM・WebCodecs に触らない純粋な関数）。
export const FORMAT = 'vs18-color-range-probe/1';
export const TOOL = Object.freeze({ name: 'color_range_probe', version: '0.1.0' });
export const WIDTH = 1920, HEIGHT = 1080, FPS = 30, FRAMES = 240, KEY_EVERY = 60, BITRATE = 8000000;

const bt709 = { primaries: 'bt709', matrix: 'bt709' };
/** 3 通りの作り方。colorSpace が null なら canvas をそのまま渡す（今の製品と同じ）。 */
export const VARIANTS = Object.freeze([
  { id: 'A', label: 'A 今のまま（canvas から直接）', file: 'color-A-as-is.mp4', colorSpace: null },
  { id: 'B', label: 'B 限定レンジ＋sRGB の印', file: 'color-B-limited-srgb.mp4', colorSpace: { ...bt709, transfer: 'iec61966-2-1', fullRange: false } },
  { id: 'C', label: 'C 限定レンジ＋BT.709 の印', file: 'color-C-limited-bt709.mp4', colorSpace: { ...bt709, transfer: 'bt709', fullRange: false } }
].map(Object.freeze));

/**
 * エンコーダーの設定の候補。app/export/encoder-config.js が 1920×1080・30fps・8 Mbps で試すものと、順番も同じ。
 * @returns {any[]}
 */
export const encoderConfigs = () => ['prefer-hardware', 'no-preference'].flatMap(hardwareAcceleration => ['6400', '4d00', '42e0'].map(p => ({
  codec: 'avc1.' + p + '28', width: WIDTH, height: HEIGHT, bitrate: BITRATE, framerate: FPS, hardwareAcceleration, latencyMode: 'quality', bitrateMode: 'variable', avc: { format: 'avc' }
})));

/**
 * OS の見分け。Windows のしるしが 1 つでもあれば windows（iPad のふりをする設定でも通さない）。分からなければ unknown。
 * iPad の Safari は Mac と名乗るので、タッチの点数で見分ける。
 * @param {{userAgent?: string, platform?: string, uaDataPlatform?: string|null, hasUaData?: boolean, maxTouchPoints?: number}} n
 */
export function detectOs(n) {
  const ua = String((n && n.userAgent) || ''), p = String((n && n.platform) || ''), d = String((n && n.uaDataPlatform) || ''), chromium = d !== '' || !!(n && n.hasUaData);
  if (/Windows|Win64|WOW64/i.test(ua) || /^Win/i.test(p) || /^Win/i.test(d)) return 'windows';
  // iPad のブラウザーに userAgentData は無い。あるのに iPad と名乗っていれば、ふりをしている
  if (chromium && (/\biPad\b/.test(ua) || p === 'iPad')) return 'unknown';
  if (/\biPad\b/.test(ua) || p === 'iPad') return 'ipados';
  if (/\biPhone\b|\biPod\b/.test(ua)) return 'ios';
  if (/Macintosh/.test(ua) && p === 'MacIntel') return !chromium && Number(n.maxTouchPoints) > 1 ? 'ipados' : 'macos';
  if (/Android/.test(ua)) return 'android';
  if (/Linux|CrOS/.test(ua)) return 'linux';
  return 'unknown';
}
/** 動画を作ってよいのは、iPad と分かったときだけ。 @param {string} os */
export const canMake = os => os === 'ipados';

/** 結果を入れる欄。[キー, 端末, アプリ] */
export const APPS = Object.freeze([
  ['ipad-files', 'iPad', '「ファイル」'], ['ipad-photos', 'iPad', '「写真」'], ['ipad-youtube', 'iPad', 'YouTube'], ['ipad-other', 'iPad', 'そのほか'],
  ['win-media-player', 'Windows', 'メディア プレーヤー'], ['win-movies-tv', 'Windows', '映画＆テレビ'], ['win-chrome', 'Windows', 'Chrome（ファイルを開く）'], ['win-youtube', 'Windows', 'YouTube'], ['win-other', 'Windows', 'そのほか']
]);
/** どれがいちばんページの見本と同じか。 */
export const BEST = Object.freeze([['A', 'A'], ['B', 'B'], ['C', 'C'], ['BC', 'B と C が同じくらい'], ['all', 'どれも同じ'], ['none', 'どれも違う'], ['unsure', '分からない']]);
export const DEVICES = Object.freeze([['ipad-a16', 'iPad A16'], ['ipad-10', 'iPad 第10世代'], ['ipad-other', 'その他の iPad'], ['windows', 'Windows PC'], ['other', 'その他']]);
/** 見分けの四角の数（黒の帯 4 ＋ 白の帯 4）。 */
export const SQUARES = 8;

/** 欄の名前（'device'・'sample.iPad'・'ipad-files.A'・'ipad-files.best' など）→ 選べる値。 @type {Map<string, readonly string[]>} */
export const FIELDS = new Map();
{
  const counts = Array.from({ length: SQUARES + 1 }, (_, i) => String(i));
  FIELDS.set('device', DEVICES.map(d => d[0]));
  for (const d of ['iPad', 'Windows']) FIELDS.set('sample.' + d, counts);
  for (const [k] of APPS) { for (const v of VARIANTS) FIELDS.set(k + '.' + v.id, counts); FIELDS.set(k + '.best', BEST.map(b => b[0])); }
}
/** 決めた欄の、決めた値だけを残す。 @param {any} a @returns {Record<string, string>} */
export const cleanAnswers = a => Object.fromEntries([...FIELDS].filter(([k, values]) => a && typeof a === 'object' && Object.hasOwn(a, k) && values.includes(a[k])).map(([k]) => [k, a[k]]));

const num = (/** @type {string|undefined} */ v) => (v === undefined ? null : Number(v));
/** 渡されたものから、記録の JSON を作る。未記入は null。 @param {any} o */
export function buildReport(o) {
  const a = cleanAnswers(o.answers);
  return {
    format: FORMAT, tool: TOOL, exportedAt: o.exportedAt, os: o.os, device: a.device ?? null, env: o.env,
    videos: VARIANTS.map(v => o.runs[v.id]).filter(Boolean),
    squaresInPicture: SQUARES,
    sampleSeen: { iPad: num(a['sample.iPad']), Windows: num(a['sample.Windows']) },
    answers: APPS.filter(([k]) => Object.keys(a).some(x => x.startsWith(k + '.'))).map(([k, device, app]) => ({ key: k, device, app, squaresSeen: Object.fromEntries(VARIANTS.map(v => [v.id, num(a[k + '.' + v.id])])), closestToSample: a[k + '.best'] ?? null })),
    notes: [
      '合格・不合格は記録しない。見えた数と「いちばん同じ」は、利用者が目で見て選んだ値。未記入は null。',
      'decoded は、この端末の解読器が返した値。解読器が範囲を変えて返すことがありうるので、ファイルの本当の中身は ffmpeg で確かめる。',
      '絵はページが作った図だけ。個人の動画・ファイル名・場所は入っていない。'
    ]
  };
}

/** 平均・中央値・95 %（最近順位法）・最大（ミリ秒）。Safari の時計は 1 ミリ秒きざみのことがあるので、平均がいちばん確か。 @param {number[]} values */
export function summarize(values) {
  const v = [...values].sort((a, b) => a - b), n = v.length, r = (/** @type {number} */ x) => Math.round(x * 100) / 100;
  if (!n) return null;
  return { count: n, mean: r(v.reduce((s, x) => s + x, 0) / n), median: r((v[(n - 1) >> 1] + v[n >> 1]) / 2), p95: r(v[Math.ceil(n * 0.95) - 1]), max: r(v[n - 1]) };
}
/** エラーの名前と文。 @param {any} e */
export const errorInfo = e => ({ code: String((e && e.code) || 'FAILED'), name: String((e && e.name) || 'Error'), message: String((e && e.message) || e).slice(0, 200) });
