// 保存データ（形式名 project-store/1）の組み立てと検査。DOM を使わない。
// 中身: savedAt・project（編集データ。指紋を含む）・mediaRef（保存庫の id と SHA-256 の指紋と大きさ）・view（コマ番号と拡大率）。
// 入れないもの: 時刻表・ファイル名・パス・動画の中身。

import { validateProject } from '../project/index.js';
import { STORE_FORMAT, PX_MIN, PX_MAX } from './constants.js';

const SHA_RE = /^sha256:([0-9a-f]{64})$/;
const ID_RE = /^[0-9A-Za-z-]{1,128}$/;
const KEYS = ['format', 'savedAt', 'project', 'mediaRef', 'view'];
const MEDIA_KEYS = ['storeId', 'sha256', 'sizeBytes'];
const VIEW_KEYS = ['frame', 'pxPerFrame'];

const isObj = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);
const sameKeys = (/** @type {any} */ o, /** @type {string[]} */ k) => Object.keys(o).sort().join(',') === [...k].sort().join(',');

/**
 * 保存データの問題点を返す（無ければ null）。保存の前と、読み込みの後の両方で使う。
 * @param {any} r
 * @returns {string|null}
 */
export function recordProblem(r) {
  if (!isObj(r)) return 'データがオブジェクトでない';
  if (r.format !== STORE_FORMAT) return '形式名が ' + STORE_FORMAT + ' でない';
  if (!sameKeys(r, KEYS)) return '項目が決まったものと違う';
  if (typeof r.savedAt !== 'string' || Number.isNaN(Date.parse(r.savedAt))) return 'savedAt が日時でない';
  const m = r.mediaRef;
  if (!isObj(m) || !sameKeys(m, MEDIA_KEYS)) return 'mediaRef の項目が違う';
  if (typeof m.storeId !== 'string' || !ID_RE.test(m.storeId)) return 'mediaRef.storeId が保存庫の id の形でない';
  if (typeof m.sha256 !== 'string' || !SHA_RE.test(m.sha256)) return 'mediaRef.sha256 が sha256:<64桁> でない';
  if (!Number.isSafeInteger(m.sizeBytes) || m.sizeBytes < 0) return 'mediaRef.sizeBytes が不正';
  const v = r.view;
  if (!isObj(v) || !sameKeys(v, VIEW_KEYS)) return 'view の項目が違う';
  if (!Number.isSafeInteger(v.frame) || v.frame < 0) return 'view.frame が 0 以上の整数でない';
  if (typeof v.pxPerFrame !== 'number' || !Number.isFinite(v.pxPerFrame) || v.pxPerFrame < PX_MIN || v.pxPerFrame > PX_MAX) return 'view.pxPerFrame が範囲外';
  let pv;
  try { pv = validateProject(r.project); } catch (_) { return '編集データを検査できない'; }
  if (!pv || pv.valid !== true) return '編集データが正しくない';
  const assets = r.project.assets;
  if (!Array.isArray(assets) || assets.length !== 1 || !isObj(assets[0]) || !isObj(assets[0].fingerprint)) return '編集データに動画の指紋が無い';
  const fp = assets[0].fingerprint;
  if (fp.sha256 !== SHA_RE.exec(m.sha256)?.[1] || fp.sizeBytes !== m.sizeBytes) return 'mediaRef と編集データの指紋が一致しない';
  return null;
}

/**
 * 保存データを組み立てる（検査つき）。plain な JSON の値にして返す。
 * @param {{project: any, mediaRef: {storeId: string, sha256: string, sizeBytes: number}, view: {frame: number, pxPerFrame: number}, savedAt: string}} input
 */
export function buildRecord(input) {
  const rec = JSON.parse(JSON.stringify({
    format: STORE_FORMAT,
    savedAt: input.savedAt,
    project: input.project,
    mediaRef: { storeId: input.mediaRef?.storeId, sha256: input.mediaRef?.sha256, sizeBytes: input.mediaRef?.sizeBytes },
    view: { frame: input.view?.frame, pxPerFrame: input.view?.pxPerFrame }
  }));
  return { record: rec, problem: recordProblem(rec) };
}

/** 編集データの動画の指紋（sizeBytes と sha256 の 16 進）。無ければ null。 */
export function projectFingerprint(/** @type {any} */ project) {
  const fp = project && Array.isArray(project.assets) && project.assets[0] && project.assets[0].fingerprint;
  return fp && typeof fp.sha256 === 'string' && Number.isSafeInteger(fp.sizeBytes) ? { sizeBytes: fp.sizeBytes, sha256: fp.sha256 } : null;
}
