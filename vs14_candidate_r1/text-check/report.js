// 記録（JSON、形式名 vs16-text-check/1）を作る。純粋な関数（DOM に触らない）。
// 許可リスト方式: ここに書いた項目だけを写す。入れた文は、文字数・行数だけにする（文そのもの・入っていない字そのものは入れない）。
export const REPORT_FORMAT = 'vs16-text-check/1';
export const DEVICES = Object.freeze(['ipad-10', 'ipad-a16', 'windows', 'other']);
export const JUDGMENTS = Object.freeze(['ok', 'bad', 'unknown']);
export const PRIVACY_NOTE = '入力した文は記録していない（文字数と行数だけ）。端末名は利用者が選んだ値。';

/** @param {unknown} v */
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** @param {unknown} v */
const int = v => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null);
/** @param {unknown} v @param {readonly string[]} allowed */
const oneOf = (v, allowed) => (typeof v === 'string' && allowed.includes(v) ? v : null);
/** 短い記号だけ（版・種類の名前）。日本語の文は通らない。 @param {unknown} v */
const token = v => (typeof v === 'string' && /^[A-Za-z0-9._:+\-/#]{1,64}$/.test(v) ? v : null);
/** @param {any} s */
const size = s => (s ? { width: int(s.width), height: int(s.height) } : null);

/** @param {any} i @param {readonly string[]} sampleIds */
export function buildTextReport(i, sampleIds) {
  const s = i.style || {}, f = i.font || {}, j = i.judgments || {};
  return {
    format: REPORT_FORMAT,
    page: { name: 'text-check', version: token(i.pageVersion) },
    device: oneOf(i.device, DEVICES),
    browser: { userAgent: typeof i.userAgent === 'string' ? i.userAgent.slice(0, 300) : null },
    createdAt: typeof i.createdAt === 'string' && /^[0-9TZ:.\-]{10,30}$/.test(i.createdAt) ? i.createdAt : null,
    font: { fontId: token(f.fontId), ready: f.ready === true, errorCode: token(f.errorCode), loadMs: num(f.loadMs), online: typeof f.online === 'boolean' ? f.online : null },
    current: {
      sample: oneOf(i.sample, [...sampleIds, 'custom']), textLength: int(i.textLength), lineCount: int(i.lineCount), missingGlyphCount: int(i.missingGlyphCount),
      edit: size(i.edit), target: size(i.target), problemCode: token(i.problemCode),
      style: { fontSizePx: num(s.fontSizePx), color: token(s.color), strokeColor: token(s.strokeColor), strokeWidthPx: num(s.strokeWidthPx), align: token(s.align), lineHeight: num(s.lineHeight) },
      position: { x: num(i.position && i.position.x), y: num(i.position && i.position.y) }
    },
    measurements: (Array.isArray(i.measurements) ? i.measurements : []).slice(0, 100).map((/** @type {any} */ m) => ({
      sample: oneOf(m.sample, [...sampleIds, 'custom']), textLength: int(m.textLength), target: size(m.target),
      fontSizePx: num(m.fontSizePx), strokeWidthPx: num(m.strokeWidthPx), lineHeight: num(m.lineHeight), position: { x: num(m.position && m.position.x), y: num(m.position && m.position.y) },
      firstDrawMs: num(m.firstDrawMs), firstRuns: int(m.firstRuns), reuseDrawMs: num(m.reuseDrawMs), reuseRuns: int(m.reuseRuns)
    })),
    judgments: { shape: oneOf(j.shape, JUDGMENTS), outline: oneOf(j.outline, JUDGMENTS), position: oneOf(j.position, JUDGMENTS) },
    privacy: PRIVACY_NOTE
  };
}
