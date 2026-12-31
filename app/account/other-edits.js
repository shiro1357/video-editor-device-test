// ほかのプロフィール（別のアカウント）の編集を読む。素材のファイルは共通なので、消す前に全部のプロフィールを確かめる。読むだけ。
import { BROKEN_PREFIX, CURRENT, DB_NAME, EDIT_PREFIX, PREVIOUS } from '../edit-store/constants.js';
import { createIdbBackend } from '../edit-store/idb-backend.js';
import { slotOk } from '../edit-store/record.js';
import { accountScope, appProfiles } from './app-profiles.js';

/** 読めなければ例外（呼ぶ側は「消せない」側にする）。
 * @returns {Promise<({status: 'ok', doc: any} | {status: 'unreadable'})[]>} */
export async function otherProfileEdits() {
  if (!accountScope || !appProfiles || !accountScope.openRaw) return [];
  /** @type {any[]} */ const out = [];
  for (const { ns } of appProfiles.list()) {
    if (ns === accountScope.ns) continue;
    const name = ns ? DB_NAME + '@' + ns : DB_NAME;
    const backend = createIdbBackend({ indexedDB: { open: (/** @type {string} */ _, /** @type {number} */ version) => accountScope.openRaw(name, version) } });
    const r = await backend.scan({ keys: [CURRENT, PREVIOUS], values: [EDIT_PREFIX, BROKEN_PREFIX] });
    for (const raw of [...Object.values(r.get), ...Object.values(r.values)]) {
      if (raw === undefined || raw === null) continue;
      out.push(slotOk(raw) ? { status: 'ok', doc: /** @type {any} */ (raw).doc } : { status: 'unreadable' });
    }
  }
  return out;
}
