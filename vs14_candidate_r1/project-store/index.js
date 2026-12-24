// 編集データの保存庫（VS-01e-2b）部品の入口。呼び出し側はここから import する。
export { PROJECT_STORE_VERSION } from './version.js';
export { STORE_FORMAT, DB_NAME, OBJECT_STORE_NAME, SLOT_KEY, PX_MIN, PX_MAX } from './constants.js';
export { ProjectStoreError, describeStoreFailure } from './errors.js';
export { recordProblem, buildRecord, projectFingerprint } from './record.js';
export { createProjectStore, UNREADABLE_MESSAGE } from './store.js';
export { createIdbBackend, indexedDbSupport } from './idb-backend.js';
