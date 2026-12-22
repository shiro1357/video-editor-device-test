// 編集の核（edit-core）の入口。呼び出し側はここから import する。画面なし・端末の状態なしの純粋な部品。
export { EditError, EDIT_ERROR_CODES } from './errors.js';
export { appendClip, splitClip, deleteClips, trimClipEdge, moveClip, reorderClips, COMMANDS } from './commands.js';
export { createHistory, DEFAULT_HISTORY_LIMIT } from './history.js';
export { snapToFrame, frameToUs, usToFrame } from './frame-grid.js';
