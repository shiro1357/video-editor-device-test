// 編集の核（edit-core）の入口。呼び出し側はここから import する。画面なし・端末の状態なしの純粋な部品。
export { EditError, EDIT_ERROR_CODES } from './errors.js';
export { appendClip, splitClip, deleteClips, trimClipEdge, moveClip, reorderClips, COMMANDS } from './commands.js';
export { createHistory, DEFAULT_HISTORY_LIMIT } from './history.js';
import { snapToFrame, frameToUs, usToFrame } from './frame-grid.js';
export { snapToFrame, frameToUs, usToFrame };
// 番号 2（v1.1）の編集。中身は app/project/edit-v2.js・edit-history-v2.js（ここでは EditError と今の命令を渡してつなぐだけ）。
import { EditError } from './errors.js';
import { COMMANDS } from './commands.js';
import { DEFAULT_HISTORY_LIMIT } from './history.js';
import { createEditV2, createHistoryFactory } from '../project/index.js';
export { DEFAULT_TEXT_STYLE, EDIT_ERROR_CODES_V2, EDIT_ERROR_CODES_V5, SILENCE_RANGE_LIMIT } from '../project/index.js';
const edit = createEditV2({ EditError, commands: COMMANDS, grid: { frameToUs, usToFrame } });
/** 番号 2 の命令の表。名前と入力は docs/design/project-model-v1.1.md §7。 */
export const COMMANDS_V2 = edit.commands;
/** 番号 2 の命令に、新しい画面の命令（VS-57）を足した表。名前と入力は docs/design/project-model-v1.4-commands.md。 */
export const COMMANDS_V5 = edit.all;
/** コピー（編集データは変えない）。戻り値を pasteClips に渡す。 */
export const copyClips = edit.copyClips;
/** 番号 1 と 2 の両方を扱う履歴。使い方は createHistory と同じ。 */
export const createProjectHistory = createHistoryFactory({ EditError, defaultLimit: DEFAULT_HISTORY_LIMIT, commands: COMMANDS, commandsV2: COMMANDS_V5 });
