// 番号 1 と 2 の両方を扱う、元に戻す／やり直しの履歴。使い方・決まりは edit-core の createHistory とまったく同じ。
// 今の createHistory は番号 1 の検査（validateProject）を使うので、番号 2 を受け取れない（それは意図どおり。今の画面が番号 2 を黙って開かないため）。
// 違いは 2 つだけ: 検査が validateAnyProject。命令の名前は、今の編集データの番号に合う表から選ぶ（番号 1 では今の命令そのもの）。
// 番号 1 → 2 に移す命令も 1 回の操作なので、元に戻すと番号 1 に戻る。

import { validateAnyProject } from './validate-project-v16.js';
import { deepFreeze } from './deep-freeze.js';

/**
 * @param {{EditError: new (code: string, message: string, details?: Record<string, unknown>) => Error, defaultLimit: number,
 *   commands: Record<string, (project: any, args: any) => any>, commandsV2: Record<string, (project: any, args: any) => any>}} deps
 */
export function createHistoryFactory({ EditError, defaultLimit, commands, commandsV2 }) {
  /** @param {any} p @param {string} what @param {any} [options] */
  const check = (p, what, options) => {
    const v = validateAnyProject(p, options);
    if (!v.valid) throw new EditError('PROJECT_INVALID', what + 'が検査に通らない: ' + v.errors.slice(0, 5).map(e => e.code + ' ' + e.path).join(', '), { errors: v.errors.slice(0, 20) });
  };
  /** @param {any} initialProject @param {{limit?: number}} [options] */
  return function createProjectHistory(initialProject, options = {}) {
    const limit = options.limit === undefined ? defaultLimit : options.limit;
    if (!Number.isSafeInteger(limit) || limit < 1) throw new EditError('INPUT_INVALID', 'limit は 1 以上の整数');
    check(initialProject, '編集データ');
    let present = deepFreeze(JSON.parse(JSON.stringify(initialProject)));
    /** @type {any[]} 古い → 新しい */
    let past = [];
    /** @type {any[]} 末尾が次にやり直すもの */
    let future = [];
    /** 内容は state のまま、revision だけ present の次にする。 @param {any} state */
    const restore = state => {
      const next = { ...JSON.parse(JSON.stringify(state)), revision: present.revision + 1 };
      check(next, '履歴の編集データ', { previousRevision: present.revision });
      return deepFreeze(next);
    };
    return {
      get project() { return present; },
      get revision() { return present.revision; },
      get limit() { return limit; },
      get undoCount() { return past.length; },
      get redoCount() { return future.length; },
      canUndo: () => past.length > 0,
      canRedo: () => future.length > 0,
      /** @param {string | ((project: any) => any)} command @param {any} [args] @returns {any} */
      apply(command, args) {
        const table = present.schemaVersion === 1 && Object.prototype.hasOwnProperty.call(commands, String(command)) ? commands : commandsV2;
        const fn = typeof command === 'function' ? command : Object.prototype.hasOwnProperty.call(table, command) ? table[command] : undefined;
        if (typeof fn !== 'function') throw new EditError('INPUT_INVALID', '知らない命令: ' + String(command));
        const result = fn(present, args);
        if (!result || typeof result !== 'object' || !result.project) throw new EditError('INPUT_INVALID', '命令の戻り値に project が無い');
        check(result.project, '命令の結果（revision を進めていないものを含む）', { previousRevision: present.revision });
        past.push(present);
        if (past.length > limit) past.splice(0, past.length - limit);
        future = [];
        present = deepFreeze(result.project);
        return result;
      },
      undo() {
        if (!past.length) throw new EditError('NOTHING_TO_UNDO', '元に戻すものが無い');
        const next = restore(past[past.length - 1]);
        past.pop();
        future.push(present);
        present = next;
        return present;
      },
      redo() {
        if (!future.length) throw new EditError('NOTHING_TO_REDO', 'やり直すものが無い');
        const next = restore(future[future.length - 1]);
        future.pop();
        past.push(present);
        present = next;
        return present;
      }
    };
  };
}
