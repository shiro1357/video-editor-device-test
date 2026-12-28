// 編集内容の保存（VS-02d）部品の入口。呼び出し側はここから import する。DOM に触らず、外部へ接続しない。
export { CURRENT, DB_NAME, EDIT_FILE_FORMAT, EDIT_FORMAT, MAX_FILE_BYTES, PREVIOUS, SAVE_DELAY_MS, VIEW_DELAY_MS, VIEW_FORMAT } from './constants.js';
export { createAutosave } from './autosave.js';
export { editFileName, editFileText, readEditFile } from './edit-file.js';
export { createIdbBackend } from './idb-backend.js';
export { matchMedia, sameMedia, usedAssets } from './match-media.js';
export { createEditStore } from './store.js';
export { cleanName, createEditLibrary } from './library.js';
