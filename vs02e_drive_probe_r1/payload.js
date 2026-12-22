// 送る中身: ダミーの作成、選んだ編集ファイルの検査、検査用の値を付けた包み、読んだ中身の検査。DOM を使わない。
import { DUMMY_BYTES, EDIT_FORMAT, FILE_FORMAT, MAX_BYTES } from './constants.js';

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const byteLength = (/** @type {string} */ s) => new TextEncoder().encode(s).length;

/** @param {string|Uint8Array} v @returns {Promise<string>} SHA-256（16 進） */
export async function sha256(v) {
  const bytes = typeof v === 'string' ? new TextEncoder().encode(v) : v;
  const d = await crypto.subtle.digest('SHA-256', /** @type {any} */ (bytes));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** 編集データに似た、およそ 20 KB のダミー（日本語・絵文字・記号・改行を含む）。本物の編集データの形ではない。 @param {number} seed */
export function dummyText(seed) {
  const clips = [], doc = { format: 'drive-probe-dummy/1', name: '実験用のダミー編集 "春の旅行" \\ 〜その' + seed + '〜 🎬\n２行目', clips };
  for (let i = 0; byteLength(JSON.stringify(doc)) < DUMMY_BYTES; i++) {
    clips.push({ id: 'clip-' + seed + '-' + i, label: 'クリップ' + (i + 1) + '：海辺の朝・髙﨑さん', timelineStartUs: i * 2002000, sourceStartUs: (i * 7919 + seed) * 1000, durationUs: 2002000, transform: { scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 0.75 } });
  }
  return JSON.stringify(doc);
}

/**
 * 選んだファイルを確かめる。名前 edit-*.json・5 MB まで・形式 edit-project/1 だけ。
 * @param {{name: string, size: number, text: () => Promise<string>}} file
 * @returns {Promise<{ok: true, text: string} | {ok: false, code: 'name'|'too-large'|'unreadable'|'format'}>}
 */
export async function readEditFile(file) {
  if (!/^edit-.*\.json$/i.test(file.name)) return { ok: false, code: 'name' };
  if (file.size > MAX_BYTES) return { ok: false, code: 'too-large' };
  let text, doc;
  try { text = await file.text(); doc = JSON.parse(text); } catch (_) { return { ok: false, code: 'unreadable' }; }
  const ok = isObj(doc) && doc.format === EDIT_FORMAT && Object.keys(doc).sort().join() === 'format,project,savedAt' && typeof doc.savedAt === 'string' && isObj(doc.project);
  return ok ? { ok: true, text } : { ok: false, code: 'format' };
}
export const FILE_PROBLEM_TEXT = {
  name: '編集画面が書き出したファイル（edit-*.json）だけを選べます。動画やほかのファイルは送れません。',
  'too-large': '5 MB を超えるファイルは送れません。',
  unreadable: 'ファイルを読めませんでした（JSON ではありません）。',
  format: '編集データの形式（edit-project/1）ではないので、送れません。'
};

/**
 * 送る文字列を作る。中身の文字列（text）を、その SHA-256 と一緒に包む。nonce で、同じ中身でも毎回違うファイルになる。
 * @param {{text: string, kind: 'dummy'|'edit', nonce: string}} i
 * @returns {Promise<{ok: true, content: string, sha: string, bytes: number} | {ok: false}>}
 */
export async function wrap({ text, kind, nonce }) {
  const content = JSON.stringify({ format: FILE_FORMAT, kind, nonce, check: { algorithm: 'SHA-256', value: await sha256(text) }, text });
  const bytes = byteLength(content);
  return bytes > MAX_BYTES ? { ok: false } : { ok: true, content, sha: await sha256(content), bytes };
}

/**
 * 読んだ中身を確かめる。inner: 包みの中の検査用の値と合うか。sent: このページが最後に送ったものと同じか（送っていなければ null）。
 * @param {Uint8Array} bytes @param {string|undefined} sentSha
 * @returns {Promise<{inner: boolean, sent: boolean|null, kind: 'dummy'|'edit'|null}>}
 */
export async function inspect(bytes, sentSha) {
  const sent = sentSha === undefined ? null : (await sha256(bytes)) === sentSha;
  try {
    const d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!isObj(d) || d.format !== FILE_FORMAT || typeof d.text !== 'string' || !isObj(d.check)) return { inner: false, sent, kind: null };
    return { inner: (await sha256(d.text)) === d.check.value, sent, kind: d.kind === 'edit' ? 'edit' : 'dummy' };
  } catch (_) { return { inner: false, sent, kind: null }; }
}
