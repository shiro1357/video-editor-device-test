// 測るページの記録（JSON、形式名 vs12-clip-visuals/1）。純粋な関数。決めた項目だけを写す（ファイル名・SHA-256・保存庫の id は入れない）。
export const CHECK_FORMAT = 'vs12-clip-visuals/1';

const num = (/** @type {any} */ v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
/** 決まった形の code だけを通す（ほかの文字は入れない）。 @param {any} v */
const code = v => (typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(v) ? v : null);
/** @param {any} o @param {readonly string[]} keys */
const nums = (o, keys) => Object.fromEntries(keys.map(k => [k, num(o && o[k])]));

const STATS = ['decoders', 'held', 'wanted', 'pending', 'sources', 'saving', 'capacity', 'made', 'fromCache', 'discarded', 'failed', 'sessions', 'maxSessions', 'maxHeld'];
/** @param {any} s 部品の stats() */
export const statsReport = s => (s ? {
  ...nums(s, STATS),
  cache: s.cache ? { reading: s.cache.reading === true, writing: s.cache.writing === true, offReason: code(s.cache.offReason), ...nums(s.cache, ['hits', 'misses', 'saved', 'broken']) } : null
} : null);

/**
 * @param {{pageVersion: string, partsVersion: string, userAgent: string, createdAt: string, screen: {width: number, height: number, scale: number}, runs: readonly any[]}} i
 *   runs: {emptyCache, sizeBytes, info: {width, height, durationUs}, firstThumbMs, screenMs, screenTiles, waveMs, waveState, error, scrolls, zooms, pauses: ms[], stats, after}
 */
export function buildCheckReport(i) {
  return {
    format: CHECK_FORMAT, page: { name: 'clip-visuals-check', version: i.pageVersion, partsVersion: i.partsVersion },
    browser: { userAgent: i.userAgent.slice(0, 512) }, createdAt: i.createdAt, screen: nums(i.screen, ['width', 'height', 'scale']),
    runs: i.runs.map(r => ({
      emptyCache: r.emptyCache === true, media: { ...nums(r, ['sizeBytes', 'durationUs', 'width', 'height']) },
      ...nums(r, ['firstThumbMs', 'screenMs', 'screenTiles', 'waveMs', 'scrolls', 'zooms']), waveState: code(r.waveState), error: code(r.error),
      pauseMs: (r.pauses || []).slice(0, 50).map(num), stats: statsReport(r.stats), afterClose: statsReport(r.after)
    })),
    note: '時間はミリ秒。数字だけの記録で、合否は決めていない。動画のファイル名・SHA-256・保存庫の id・絵・音は入れていない。'
  };
}
