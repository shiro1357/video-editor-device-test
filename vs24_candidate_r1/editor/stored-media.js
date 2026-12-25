// 保存庫の動画を消す前の確かめと、同じ動画を 2 本入れないための片付け。編集画面と、保存庫の試験ページの両方で使う。DOM に触らない。
// 決まり: 動画は SHA-256 と大きさで見分ける。枠が読めないときは「使っていない」とみなさない。
import { CURRENT, PREVIOUS, sameMedia, usedAssets } from '../edit-store/index.js';
import { EXPORT_LOCK } from '../export/store.js';
import { OPFS_LOCK_NAME } from '../media-store/opfs-backend.js';

/** 1 回目に押したときに出す文。editing のときは消せない。 @type {Readonly<Record<'editing'|'slot'|'unknown'|'free', string>>} */
export const DELETE_TEXT = Object.freeze({
  editing: '今開いている編集で使っているため、消せません（元に戻す・やり直すで戻る分も含みます）。',
  slot: 'この動画を使っている編集は、同じ動画を選び直すまで開けなくなります。よければ、もう一度押してください。',
  unknown: '保存した編集を読めないため、この動画を使っているか確かめられません。消してよければ、もう一度押してください。',
  free: '消すと元に戻せません。よければ、もう一度押してください。'
});

/** 編集データのクリップが、この動画を使っているか。 @param {any} project @param {{size: number, sha256: string}} entry */
export const projectUses = (project, entry) => usedAssets(project).some(a => !!a && sameMedia(a.fingerprint, entry));

/**
 * この動画を消してよいかを調べる。
 * stamp は、調べたときの様子（答え・一覧・2 つの枠の saveToken）。2 回目に押したとき、違っていたら 1 回目からやり直す。
 * @param {{entry: {id: string, size: number, sha256: string}, mediaStore: any, editStore: any, isEditing?: (entry: any) => boolean, kept?: any}} o kept: 閉じる直前の編集の控え（あれば、その編集データ）
 * @returns {Promise<{kind: 'editing'|'slot'|'unknown'|'free', stamp: string}>}
 */
export async function inspectUse(o) {
  const ids = (await o.mediaStore.list()).map((/** @type {any} */ e) => e.id);
  const kept = o.kept || null; // 閉じる直前の編集の控え（まだ枠に戻していないもの）
  const slots = await Promise.all([CURRENT, PREVIOUS].map(s => o.editStore.load(s)));
  /** @type {'editing'|'slot'|'unknown'|'free'} */ let kind = 'free';
  if (o.isEditing && o.isEditing(o.entry)) kind = 'editing';
  else if (slots.some(s => s.status === 'ok' && projectUses(s.doc.project, o.entry)) || (kept && projectUses(kept, o.entry))) kind = 'slot';
  else if (slots.some(s => s.status !== 'ok' && s.status !== 'empty')) kind = 'unknown';
  return { kind, stamp: JSON.stringify([kind, o.entry.id, ids, slots.map(s => [s.status, s.token ?? null])]) };
}

/** ほかの画面が取り込み中・書き出し中なら、その code（消すと、途中の動画を壊すか、長く待たされるため）。分からなければ null。 @param {any} locks navigator.locks */
export async function busyElsewhere(locks) {
  if (!locks || typeof locks.query !== 'function') return null;
  try {
    const names = ((await locks.query()).held || []).map((/** @type {any} */ l) => l.name);
    return names.includes(OPFS_LOCK_NAME) ? 'OTHER_IMPORTING' : names.includes(EXPORT_LOCK) ? 'OTHER_EXPORTING' : null;
  } catch (_) { return null; }
}

/** 編集を開いている（開こうとしている）画面が持つ鍵の名前。後ろに、画面の印が付く。 */
export const EDITING_LOCK = 'editor-editing-v1:';
/** 鍵を待つ長さの上限（読み直した直後は、前のページの鍵がまだ外れていないことがある。実験的な初期値）。 */
const LOCK_WAIT_MS = 500;

/**
 * 編集を開いている間、持ち続ける鍵（Web Locks の shared）。ページが閉じれば、ブラウザーが外す。鍵が使えないブラウザーでは何もしない。
 * @param {any} locks navigator.locks @param {string} id この画面の印
 */
export function createEditingLock(locks, id) {
  /** @type {(() => void)|null} */ let release = null;
  /** @type {Promise<void>} */ let held = Promise.resolve();
  return {
    /** 持つ（もう持っていれば、そのまま）。持てたら（または、使えない・待ちきれないとき）に終わる。 @returns {Promise<void>} */
    hold() {
      if (release || !locks || typeof locks.request !== 'function') return held;
      const done = new Promise(r => { release = () => r(undefined); });
      held = new Promise(ready => {
        setTimeout(ready, LOCK_WAIT_MS);
        try { locks.request(EDITING_LOCK + id, { mode: 'shared' }, () => { ready(undefined); return done; }).catch(() => ready(undefined)); } catch (_) { ready(undefined); }
      });
      return held;
    },
    drop() { if (release) release(); release = null; held = Promise.resolve(); }
  };
}
/** この画面のほかに、編集を開いている画面があるか。分からなければ false。 @param {any} locks @param {string} id この画面の印 */
export async function editingElsewhere(locks, id) {
  if (!locks || typeof locks.query !== 'function') return false;
  try { return ((await locks.query()).held || []).some((/** @type {any} */ l) => l.name.startsWith(EDITING_LOCK) && l.name !== EDITING_LOCK + id); } catch (_) { return false; }
}
/** その画面が、もう編集を開いていないか。閉じた直後で鍵が残っていれば、少し待つ。鍵が使えなければ true。 @param {any} locks @param {string} id @returns {Promise<boolean>} */
export async function editingGone(locks, id) {
  if (!locks || typeof locks.request !== 'function') return true;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), LOCK_WAIT_MS);
  try { return await locks.request(EDITING_LOCK + id, { mode: 'exclusive', signal: ctl.signal }, () => true); } catch (e) { return !(e && /** @type {any} */ (e).name === 'AbortError'); } finally { clearTimeout(timer); }
}

/**
 * 取り込んだばかりの動画と同じ中身のものが前からあれば、取り込んだ方だけを消して、前からある方を返す。
 * 「前からある」は取り込んだ時刻（同じなら id）で決める。2 つの画面で同時に取り込んでも、両方が消えることはない。
 * @param {any} store @param {any} added 取り込んだばかりのもの @returns {Promise<{entry: any, duplicate: boolean, left: boolean}>} left: 取り込んだ方を消せなかった
 */
export async function dropDuplicate(store, added) {
  const keep = { entry: added, duplicate: false, left: false };
  /** @type {any[]} */ let list;
  try { list = await store.list(); } catch (_) { return keep; }
  const older = list.filter(e => e.id !== added.id && e.sha256 === added.sha256 && e.size === added.size
    && (e.importedAt < added.importedAt || (e.importedAt === added.importedAt && e.id < added.id)));
  for (const entry of older) {
    try { await store.open(entry.id); } catch (_) { continue; } // 前からある方が開けないなら、取り込んだ方を残す
    try { await store.remove(added.id); } catch (_) { return { entry, duplicate: true, left: true }; }
    return { entry, duplicate: true, left: false };
  }
  return keep;
}
