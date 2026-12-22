// 元に戻す／やり直しの履歴。
// 履歴は「命令を適用する前の編集データ」を丸ごと積む（編集データは小さい JSON なので差分は使わない）。
// 元に戻す・やり直しも、確定した変更の 1 つとして revision を 1 つ進める（revision は単調に増える。内容は前の状態に戻る）。
// 新しい命令を適用したら、やり直しの列は捨てる。件数の上限は既定 200（実験的な値）。上限を超えたら一番古いものから捨てる。
// 画面の位置・拡大率・選択中のクリップなど端末ごとの状態は入れない。時刻・乱数には触れない。

import { validateProject, deepFreeze } from '../project/index.js';
import { EditError } from './errors.js';
import { COMMANDS } from './commands.js';

/** 履歴の件数の上限（実験的な初期値。ユーザーの承認済みの値ではない）。 */
export const DEFAULT_HISTORY_LIMIT = 200;

/**
 * @typedef {{
 *   readonly project: any, readonly revision: number, readonly limit: number,
 *   readonly undoCount: number, readonly redoCount: number,
 *   canUndo: () => boolean, canRedo: () => boolean,
 *   apply: (command: string | ((project: any) => any), args?: any) => any,
 *   undo: () => any, redo: () => any
 * }} EditHistory
 */

/**
 * 履歴つきの編集データを作る。
 * @param {any} initialProject 検査に通った編集データ
 * @param {{limit?: number}} [options]
 * @returns {EditHistory}
 */
export function createHistory(initialProject, options = {}) {
  const limit = options.limit === undefined ? DEFAULT_HISTORY_LIMIT : options.limit;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new EditError('INPUT_INVALID', 'limit は 1 以上の整数');
  const v = validateProject(initialProject);
  if (!v.valid) throw new EditError('PROJECT_INVALID', '編集データが検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });

  let present = deepFreeze(JSON.parse(JSON.stringify(initialProject)));
  /** @type {any[]} 古い → 新しい */
  let past = [];
  /** @type {any[]} 新しい → 古い（末尾が次にやり直すもの） */
  let future = [];

  /** 内容は state のまま、revision だけ present の次にする。 @param {any} state */
  function restore(state) {
    const next = JSON.parse(JSON.stringify(state));
    next.revision = present.revision + 1;
    const r = validateProject(next, { previousRevision: present.revision });
    if (!r.valid) throw new EditError('PROJECT_INVALID', '履歴の編集データが検査に通らない: ' + r.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: r.errors.slice(0, 20) });
    return deepFreeze(next);
  }

  return {
    get project() { return present; },
    get revision() { return present.revision; },
    get limit() { return limit; },
    get undoCount() { return past.length; },
    get redoCount() { return future.length; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    /**
     * 命令を適用する。command は命令の名前（COMMANDS のキー）か、(project) => 命令の戻り値（{project, ...}）の関数。
     * 失敗（例外）のときは履歴も今の編集データも変わらない。成功したら、命令の戻り値をそのまま返す。
     */
    apply(command, args) {
      const fn = typeof command === 'function' ? command : /** @type {Record<string, any>} */ (COMMANDS)[command];
      if (typeof fn !== 'function') throw new EditError('INPUT_INVALID', '知らない命令: ' + String(command));
      const result = typeof command === 'function' ? fn(present) : fn(present, args);
      if (!result || typeof result !== 'object' || !result.project) throw new EditError('INPUT_INVALID', '命令の戻り値に project が無い');
      const next = result.project;
      const chk = validateProject(next, { previousRevision: present.revision });
      if (!chk.valid) throw new EditError('PROJECT_INVALID', '命令の結果が検査に通らない（revision を進めていないものを含む）: ' + chk.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: chk.errors.slice(0, 20) });
      past.push(present);
      if (past.length > limit) past.splice(0, past.length - limit);
      future = [];
      present = deepFreeze(next);
      return result;
    },
    undo() {
      if (!past.length) throw new EditError('NOTHING_TO_UNDO', '元に戻すものが無い');
      const prev = past[past.length - 1];
      const next = restore(prev);
      past.pop();
      future.push(present);
      present = next;
      return present;
    },
    redo() {
      if (!future.length) throw new EditError('NOTHING_TO_REDO', 'やり直すものが無い');
      const nxt = future[future.length - 1];
      const next = restore(nxt);
      future.pop();
      past.push(present);
      present = next;
      return present;
    }
  };
}
