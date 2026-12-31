// 保存庫の動画を消す前の確かめと、同じ動画を 2 本入れないための片付け。編集画面と、保存庫の試験ページの両方で使う。DOM に触らない。
// 決まり: 動画は SHA-256 と大きさで見分ける。枠が読めないときは「使っていない」とみなさない。
import { otherProfileEdits } from '../account/other-edits.js';
import { CURRENT, PREVIOUS, sameMedia, usedAssets } from '../edit-store/index.js';
import { EXPORT_LOCK } from '../export/store.js';
import { OPFS_LOCK_NAME } from '../media-store/opfs-backend.js';

/** 1 回目に押したときに出す文。editing・library・library-unknown のときは消せない。 @type {Readonly<Record<'editing'|'library'|'library-unknown'|'slot'|'unknown'|'free', string>>} */
export const DELETE_TEXT = Object.freeze({
  editing: '今開いている編集で使っているため、消せません（元に戻す・やり直すで戻る分も含みます）。',
  library: '編集の一覧にある編集（別のアカウントの分も含みます）が使っているため、消せません。使っている編集を一覧から消すと、消せるようになります。',
  'library-unknown': '編集の一覧に読めない編集があり、この動画を使っているか確かめられないため、消せません。',
  slot: 'この動画を使っている編集は、同じ動画を選び直すまで開けなくなります。よければ、もう一度押してください。',
  unknown: '保存した編集を読めないため、この動画を使っているか確かめられません。消してよければ、もう一度押してください。',
  free: '消すと元に戻せません。よければ、もう一度押してください。'
});

let blockedCount = 0;

/** 編集データのクリップが、この動画を使っているか。 @param {any} project @param {{size: number, sha256: string}} entry */
export const projectUses = (project, entry) => usedAssets(project).some(a => !!a && sameMedia(a.fingerprint, entry));

/**
 * この動画を消してよいかを調べる。
 * stamp は、調べたときの様子（答え・一覧・2 つの枠の saveToken）。2 回目に押したとき、違っていたら 1 回目からやり直す。
 * 消せない答え（library・library-unknown）の stamp は毎回違う値にする: 「1 回目と同じ様子なら消す」呼ぶ側が、そのままでも消さないように。
 * editStore.loadListed（編集の一覧）があれば、一覧の全部の編集も見る。
 * @param {{entry: {id: string, size: number, sha256: string}, mediaStore: any, editStore: any, isEditing?: (entry: any) => boolean, kept?: any, otherEdits?: () => Promise<any[]>}} o kept: 閉じる直前の編集の控え（あれば、その編集データ）
 * @returns {Promise<{kind: 'editing'|'library'|'library-unknown'|'slot'|'unknown'|'free', stamp: string}>}
 */
export async function inspectUse(o) {
  const ids = (await o.mediaStore.list()).map((/** @type {any} */ e) => e.id);
  const kept = o.kept || null; // 閉じる直前の編集の控え（まだ枠に戻していないもの）
  const slots = await Promise.all([CURRENT, PREVIOUS].map(s => o.editStore.load(s)));
  // 枠のあとに一覧を読む: 切り替えは「枠の中身を一覧へ写して、枠を入れ替える」を一度に行うので、この順なら見落とさない
  /** @type {any[]|null} */ let listed = [];
  if (typeof o.editStore.loadListed === 'function') try { listed = await o.editStore.loadListed(); } catch (_) { listed = null; }
  /** @type {'editing'|'library'|'library-unknown'|'slot'|'unknown'|'free'} */ let kind = 'free';
  // 別のアカウントの編集も、同じ素材を使うことがある
  if (listed) try { listed = [...listed, .../** @type {any[]} */ (await (o.otherEdits || otherProfileEdits)())]; } catch (_) { listed = null; }
  if (o.isEditing && o.isEditing(o.entry)) kind = 'editing';
  else if (listed && listed.some(s => s.status === 'ok' && projectUses(s.doc.project, o.entry))) kind = 'library';
  else if (!listed || listed.some(s => s.status !== 'ok')) kind = 'library-unknown';
  else if (slots.some(s => s.status === 'ok' && projectUses(s.doc.project, o.entry)) || (kept && projectUses(kept, o.entry))) kind = 'slot';
  else if (slots.some(s => s.status !== 'ok' && s.status !== 'empty')) kind = 'unknown';
  const once = kind === 'library' || kind === 'library-unknown' ? [++blockedCount] : [];
  return { kind, stamp: JSON.stringify([kind, o.entry.id, ids, slots.map(s => [s.status, s.token ?? null]), ...once]) };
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
