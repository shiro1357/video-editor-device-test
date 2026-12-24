// 編集内容の置き場の窓口（今は端末内だけ。あとで別の置き場に差し替えられる形）。枠は「今の編集」と「1 つ前の編集」。
// 決まり: 読めない枠を勝手に消さない。書くときは「最後に読んだ・書いた saveToken」を受け取り、枠の中の値と違えば書かずに conflict を返す。
//   失敗は例外にせず status で返す（古い枠は変わらない）: conflict / quota-exceeded / write-failed / invalid-input / unsupported
// backend の形（本物は idb-backend.js、テストではメモリー上の偽物）:
//   readSlots(keys): Promise<{[key]: any}>
//   updateSlots(keys, decide): Promise<any>   読む → decide(values) → {puts, result} を書く、を 1 つのトランザクションで行う
//   getView(key) / putView(key, value)
import { CURRENT, PREVIOUS } from './constants.js';
import { buildDoc, buildView, slotOk, tokenOf, viewOk } from './record.js';

/** @typedef {{status: 'saved', token: string, savedAt: string}} Saved */
/** @typedef {{status: 'conflict'|'quota-exceeded'|'write-failed'|'invalid-input'|'unsupported'}} NotSaved */

/** 書き込みの失敗 → 種類。 @param {any} e @returns {NotSaved} */
function failure(e) {
  if (e && (e.name === 'QuotaExceededError' || e.code === 22)) return { status: 'quota-exceeded' };
  return { status: e && e.name === 'IdbUnsupported' ? 'unsupported' : 'write-failed' };
}

/** @param {{backend: any, now?: () => number, newToken: () => string}} o */
export function createEditStore(o) {
  const now = o.now || (() => Date.now());
  const conflict = { result: { status: 'conflict' } };

  /**
   * 枠を読む。token は、次に書くときに渡す値（読み込み自体に失敗したときは undefined）。
   * @param {string} [slot]
   * @returns {Promise<{status: 'empty', token: null} | {status: 'ok', token: string, doc: any} | {status: 'unreadable', reason: 'read-failed'|'invalid', token: string|undefined}>}
   */
  async function load(slot = CURRENT) {
    let raw;
    try { raw = (await o.backend.readSlots([slot]))[slot]; } catch (_) { return { status: 'unreadable', reason: 'read-failed', token: undefined }; }
    if (raw === undefined || raw === null) return { status: 'empty', token: null };
    if (!slotOk(raw)) return { status: 'unreadable', reason: 'invalid', token: /** @type {string} */ (tokenOf(raw)) };
    return { status: 'ok', token: raw.saveToken, doc: raw.doc };
  }

  /** @param {{project: any, expectedToken: string|null|undefined}} i @param {boolean} movePrevious @returns {Promise<Saved|NotSaved>} */
  async function write(i, movePrevious) {
    const doc = buildDoc(i.project, now());
    if (!doc) return { status: 'invalid-input' };
    const token = o.newToken();
    try {
      return await o.backend.updateSlots([CURRENT], (/** @type {any} */ v) => {
        if (tokenOf(v[CURRENT]) !== i.expectedToken) return conflict;
        /** @type {Record<string, any>} */ const puts = { [CURRENT]: { saveToken: token, doc } };
        // 読めない中身でも、そのまま 1 つ前へ移す。今の枠が空なら、1 つ前には触らない
        if (movePrevious && tokenOf(v[CURRENT]) !== null) puts[PREVIOUS] = v[CURRENT];
        return { puts, result: { status: 'saved', token, savedAt: doc.savedAt } };
      });
    } catch (e) { return failure(e); }
  }

  return {
    load,
    /** 今の編集を上書きする。 @param {{project: any, expectedToken: string|null|undefined}} i */
    save: i => write(i, false),
    /** 新しい編集を始める: 今の編集を 1 つ前へ移し、新しいものを今の編集にする。 @param {{project: any, expectedToken: string|null|undefined}} i */
    replace: i => write(i, true),
    /** 今の編集と 1 つ前の編集を入れ替える（中身と saveToken はそのまま動かす）。
     * @param {{expectedToken: string|null|undefined, expectedPreviousToken: string}} i @returns {Promise<{status: 'saved'}|NotSaved>} */
    async swap(i) {
      try {
        return await o.backend.updateSlots([CURRENT, PREVIOUS], (/** @type {any} */ v) => {
          if (tokenOf(v[CURRENT]) !== i.expectedToken || tokenOf(v[PREVIOUS]) !== i.expectedPreviousToken || tokenOf(v[PREVIOUS]) === null) return conflict;
          return { puts: { [CURRENT]: v[PREVIOUS], [PREVIOUS]: tokenOf(v[CURRENT]) === null ? undefined : v[CURRENT] }, result: { status: 'saved' } };
        });
      } catch (e) { return failure(e); }
    },
    /** 画面の位置を書く。 @param {{projectId: string, frame: number, pxPerFrame: number}} v @returns {Promise<boolean>} */
    async saveView(v) {
      const r = buildView(v);
      if (!r) return false;
      try { await o.backend.putView(CURRENT, r); return true; } catch (_) { return false; }
    },
    /** この編集の画面の位置。無い・壊れている・別の編集のものなら null（先頭から開く）。 @param {string} projectId */
    async loadView(projectId) {
      let v;
      try { v = await o.backend.getView(CURRENT); } catch (_) { return null; }
      return viewOk(v, projectId) ? { frame: v.frame, pxPerFrame: v.pxPerFrame } : null;
    }
  };
}
